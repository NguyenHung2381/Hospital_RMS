/**
 * enrollmentImportService.js — nhập DANH SÁCH HỌC VIÊN vào 1 khóa học từ Excel.
 *
 * Đọc cột học viên như mục Học viên → Nhập Excel (traineeImportService), thêm 2 cột:
 * "Mã NV" (nhân viên nội viện) và "Chương trình" (khóa nhiều chương trình — nhận cả "Khóa đào
 * tạo đăng ký học" của form Google). Ô chương trình ghi NHIỀU nội dung (cách nhau dấu ; hoặc ,)
 * ⇒ ghi danh đủ từng nội dung, mỗi nội dung 1 lượt ghi danh của cùng 1 học viên. Mỗi dòng:
 *   1. tìm học viên: Mã NV → CCCD → họ tên + ngày sinh → họ tên + SĐT (khớp đúng 1 người);
 *      không thấy thì TẠO hồ sơ học viên từ dòng đó (nhân viên: tạo từ tài khoản nội viện).
 *      Nhân viên (khớp Mã NV, hoặc dòng nội viện khớp đúng 1 nhân viên cùng họ tên + ngày sinh)
 *      chưa có hồ sơ gắn tài khoản mà đã có hồ sơ học viên của chính người đó (CCCD / họ tên +
 *      ngày sinh / SĐT) ⇒ GẮN hồ sơ đó với tài khoản nhân viên, không tạo thêm hồ sơ trùng;
 *   2. ghi danh vào khóa / chương trình như "Thêm học viên" (registerTrainee: bỏ qua cửa sổ
 *      đăng ký, chặn khóa hủy / giảng viên của khóa / lớp đầy…), người có quyền duyệt thì
 *      duyệt luôn.
 * Học viên đã có giữ nguyên hồ sơ (không ghi đè bằng dữ liệu trong file) — chỉ BỔ SUNG ô còn
 * trống (CCCD, ngày sinh, SĐT, địa chỉ, đối tượng, trình độ…) từ file; riêng cờ nội / ngoại
 * viện được sửa theo file khi file ghi rõ (cột "Chọn đối tượng phù hợp"…). Đã ghi danh
 * chương trình đó rồi thì bỏ qua ⇒ nhập lại cùng file nhiều lần vẫn an toàn.
 * dry_run trả bản xem trước, không ghi gì.
 */
const db = require('../../../config/db');
const { getPool, sql, withActorTransaction, nowSql } = db;
const { isUniqueViolation } = require('../../../utils/dbErrors');
const { lazyRequire } = require('../../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const { norm } = require('../../../utils/vietnameseText');
const { parseStaffNumber } = require('../../../utils/excelImport');
const { httpError } = require('../../../utils/httpError');
const { dateKey } = require('../../../utils/vnDate');
const { broadcast } = require('../../events/eventService');

const EXTRA_MATCHERS = [
	[
		'staff_number',
		(h) =>
			h === 'ma nv' ||
			h === 'mnv' ||
			h === 'ma nhan vien' ||
			h === 'ma so nhan vien' ||
			h === 'so nv',
	],
	[
		'program_raw',
		(h) =>
			h === 'chuong trinh' ||
			h === 'chuong trinh dao tao' ||
			h === 'ma chuong trinh' ||
			h === 'chuong trinh dang ky' ||
			h === 'noi dung dang ky' ||
			// form Google: "Khóa đào tạo đăng ký học"
			h.startsWith('khoa dao tao dang ky') ||
			h === 'khoa hoc dang ky' ||
			h === 'khoa dang ky',
	],
];

const phoneKey = (s) => {
	const d = String(s ?? '').replace(/\D+/g, '');
	if (!d) return null;
	return d.startsWith('84') && d.length === 11 ? `0${d.slice(2)}` : d;
};

// Lazy — traineeImportService kéo theo traineeService (tránh vòng require qua module courses)
const traineeImport = () => require('../trainees/traineeImportService');

const parseWorkbook = (buffer) =>
	traineeImport().parseWorkbook(buffer, { extraMatchers: EXTRA_MATCHERS });

const loadLookups = async (courseId) => {
	const pool = await getPool();
	const q = (s) => pool.request().input('course_id', sql.VarChar(20), courseId).query(s);
	const [course, programs, enrolled, trainees, users, traineeLookups] = await Promise.all([
		q('SELECT id, name, status FROM courses WHERE id = @course_id'),
		q(`SELECT tp.id, tp.code, tp.name FROM course_programs cp
       JOIN training_programs tp ON tp.id = cp.program_id
       WHERE cp.course_id = @course_id AND cp.class_no = 1 ORDER BY tp.code`),
		q(
			'SELECT id, trainee_id, program_id, status FROM course_enrollments WHERE course_id = @course_id',
		),
		q(
			'SELECT id, full_name, dob, phone, national_id, staff_user_id, is_employee, hidden_at FROM trainees ORDER BY created_at',
		),
		q(
			// date_of_birth: dòng nội viện không có / sai Mã NV vẫn khớp được nhân viên theo họ tên + ngày sinh
			"SELECT id, staff_number, full_name, date_of_birth, is_active FROM users WHERE staff_number IS NOT NULL ORDER BY CASE WHEN is_active = 'true' THEN 0 ELSE 1 END",
		),
		traineeImport().loadLookups(),
	]);
	if (!course.recordset[0]) throw httpError(404, 'Khóa học không tồn tại.');

	const byName = new Map(); // tên không dấu → [học viên]
	const byStaffUser = new Map();
	for (const t of trainees.recordset) {
		const k = norm(t.full_name);
		byName.set(k, [...(byName.get(k) ?? []), t]);
		if (t.staff_user_id && !byStaffUser.has(t.staff_user_id)) byStaffUser.set(t.staff_user_id, t);
	}
	const userByStaffNo = new Map();
	const usersByName = new Map(); // tên không dấu → [nhân viên đang hoạt động]
	for (const u of users.recordset) {
		if (!userByStaffNo.has(Number(u.staff_number))) userByStaffNo.set(Number(u.staff_number), u);
		if (String(u.is_active) !== 'true') continue;
		const k = norm(u.full_name);
		usersByName.set(k, [...(usersByName.get(k) ?? []), u]);
	}
	return {
		course: course.recordset[0],
		programs: programs.recordset,
		enrollmentByKey: new Map(
			enrolled.recordset.map((e) => [`${e.trainee_id}|${e.program_id ?? ''}`, e]),
		),
		traineesByName: byName,
		traineeByStaffUser: byStaffUser,
		userByStaffNo,
		usersByName,
		traineeLookups,
	};
};

/** "DTLT_01", "DTLT_01 — Tên…", hoặc đúng tên chương trình → chương trình của khóa. */
const matchProgram = (raw, programs, { allowLoose = true } = {}) => {
	const v = norm(raw);
	if (!v) return null;
	const exact =
		programs.find((p) => p.code && norm(p.code) === v) ??
		programs.find((p) => norm(p.name) === v) ??
		programs.find((p) => p.code && v.startsWith(`${norm(p.code)} `));
	if (exact || !allowLoose) return exact ?? null;
	// Tên ghi tắt / thêm chữ ("Siêu âm cơ bản" ↔ "Siêu âm cơ bản (BS)"): chỉ nhận khi khớp đúng 1
	const loose = programs.filter((p) => {
		const n = norm(p.name);
		return n && (n.startsWith(`${v} `) || v.startsWith(`${n} `));
	});
	return loose.length === 1 ? loose[0] : null;
};

/**
 * Ô chương trình → danh sách chương trình học viên đăng ký (hàm thuần). Ô có dấu tách: khớp ĐÚNG
 * cả ô trước (tên chương trình có dấu phẩy), không thì tách theo ; , xuống dòng (form Google ô
 * chọn nhiều ghi "A, B") — không khớp lỏng cả ô, vì "A, B" bắt đầu bằng tên A sẽ bị nhận là
 * chỉ A. → { programs: [chương trình…], unknown: [chữ không khớp…] }
 */
const matchPrograms = (raw, programs) => {
	const text = String(raw ?? '');
	const hasSeparator = /[;,\n]/.test(text);
	const whole = matchProgram(text, programs, { allowLoose: !hasSeparator });
	if (whole) return { programs: [whole], unknown: [] };
	const out = [];
	const unknown = [];
	for (const part of String(raw ?? '').split(/[;,\n]+/)) {
		if (!norm(part)) continue;
		const p = matchProgram(part, programs);
		if (!p) unknown.push(part.trim());
		else if (!out.includes(p)) out.push(p);
	}
	return { programs: out, unknown };
};

/**
 * Cột của hồ sơ học viên được BỔ SUNG từ file khi đang trống: [cột, kiểu SQL, độ dài chữ, là chữ].
 * Không có họ tên / ghi chú / mã cũ (không ghi đè, không trộn ghi chú của file vào hồ sơ).
 */
const FILL_FIELDS = [
	['national_id', sql.VarChar(20), 20, true],
	['dob', sql.Date, null, false],
	['gender', sql.VarChar(10), 10, true],
	['phone', sql.VarChar(20), 20, true],
	['email', sql.VarChar(100), 100, true],
	['address', sql.NVarChar(255), 255, true],
	['permanent_address', sql.NVarChar(255), 255, true],
	['national_id_issued_date', sql.Date, null, false],
	['national_id_issued_place', sql.NVarChar(200), 200, true],
	['birth_province', sql.NVarChar(100), 100, true],
	['trainee_type_id', sql.VarChar(20), 20, true],
	['department_id', sql.VarChar(20), 20, true],
	['workplace', sql.NVarChar(200), 200, true],
	['qualification', sql.NVarChar(150), 150, true],
	['graduated_school', sql.NVarChar(200), 200, true],
	['graduated_year', sql.SmallInt, null, false],
	['graduated_date', sql.Date, null, false],
	['degree_issued_date', sql.Date, null, false],
];

/**
 * Dữ liệu trong file chỉ ĐIỀN vào ô đang trống của hồ sơ học viên, không ghi đè. Hồ sơ có sẵn
 * (khớp CCCD / họ tên) và hồ sơ tạo từ tài khoản nhân viên (registerStaff chỉ có họ tên, email,
 * khoa) trước đây không lấy gì từ file ⇒ nhân viên nội viện thiếu CCCD (không cấp được tài khoản
 * học viên theo CCCD), ngày sinh, SĐT, đối tượng…
 * linkStaffUserId: gắn hồ sơ với tài khoản nhân viên (cùng giao dịch, khoá theo nhân viên như
 * registerStaff — nhân viên đã có hồ sơ gắn khác thì không gắn, báo lại).
 * @param {string} traineeId
 * @param {Record<string, any>} profile dòng đã ánh xạ (traineeImportService.buildPreview)
 * @param {string} actorId
 * @param {{ linkStaffUserId?: string | null, skipNationalId?: boolean }} [opts]
 * @returns {Promise<{ filled: string[], linked: boolean, linkNote?: string, cccdNote?: string }>}
 */
const fillMissingProfile = async (traineeId, profile, actorId, opts = {}) => {
	const { linkStaffUserId = null } = opts;
	const run = (skipNationalId) => {
		const fields = FILL_FIELDS.filter(([f]) => !(skipNationalId && f === 'national_id'))
			.map(([f, type, len, isText]) => {
				let v = profile?.[f];
				if (isText)
					v =
						String(v ?? '')
							.trim()
							.slice(0, len) || null;
				return v == null || v === '' ? null : [f, type, v, isText];
			})
			.filter(Boolean);
		if (!fields.length && !linkStaffUserId) return { filled: [], linked: false };
		return withActorTransaction(actorId, async (tx) => {
			let linked = false;
			let linkNote;
			if (linkStaffUserId) {
				if (!(await db.lockResource(tx, `staff_trainee:${linkStaffUserId}`, 15000)))
					throw httpError(503, 'Hệ thống đang bận, vui lòng thử lại.');
				const other = await tx
					.request()
					.input('uid', sql.VarChar(20), linkStaffUserId)
					.input('tid', sql.VarChar(20), traineeId)
					.query(
						'SELECT id FROM trainees WHERE staff_user_id = @uid AND hidden_at IS NULL AND id <> @tid',
					);
				if (other.recordset[0])
					linkNote = `Nhân viên đã có hồ sơ học viên ${other.recordset[0].id} — chưa gắn hồ sơ ${traineeId}, gộp 2 hồ sơ ở Duyệt trùng danh tính.`;
				else {
					const upd = await tx
						.request()
						.input('uid', sql.VarChar(20), linkStaffUserId)
						.input('tid', sql.VarChar(20), traineeId)
						.input('actor_id', sql.VarChar(20), actorId).query(`
              UPDATE trainees SET staff_user_id = @uid, is_employee = 'true',
                     updated_at = ${nowSql}, updated_by = @actor_id
              WHERE id = @tid AND (staff_user_id IS NULL OR staff_user_id = @uid)`);
					linked = !!upd.rowsAffected?.[0];
					if (!linked) linkNote = `Hồ sơ ${traineeId} đã gắn với nhân viên khác — chưa gắn.`;
				}
			}
			if (!fields.length) return { filled: [], linked, linkNote };
			const req = tx
				.request()
				.input('tid', sql.VarChar(20), traineeId)
				.input('actor_id', sql.VarChar(20), actorId);
			// Cột chữ: '' cũng là trống. Ngày / số: chỉ NULL (NULLIF(cột ngày, '') lỗi kiểu trên PG).
			const empty = (f, isText) => (isText ? `COALESCE(${f}, '') = ''` : `${f} IS NULL`);
			const sets = fields.map(([f, type, v, isText]) => {
				req.input(f, type, v);
				return `${f} = CASE WHEN ${empty(f, isText)} THEN @${f} ELSE ${f} END`;
			});
			// Đọc trước ô nào đang trống để báo đúng những gì đã bổ sung
			const cur = await tx
				.request()
				.input('tid', sql.VarChar(20), traineeId)
				.query(
					`SELECT ${fields.map(([f, , , isText]) => `(${empty(f, isText)}) AS ${f}`).join(', ')} FROM trainees WHERE id = @tid`,
				);
			const blank = cur.recordset[0] ?? {};
			const filled = fields.map(([f]) => f).filter((f) => blank[f] === true || blank[f] === 'true');
			if (!filled.length) return { filled, linked, linkNote };
			await req.query(
				`UPDATE trainees SET ${sets.join(', ')}, updated_at = ${nowSql}, updated_by = @actor_id WHERE id = @tid`,
			);
			return { filled, linked, linkNote };
		});
	};
	let result;
	let cccdNote;
	try {
		result = await run(!!opts.skipNationalId);
	} catch (err) {
		// CCCD vừa bị hồ sơ khác dùng (giữa lúc xem trước và lúc ghi) ⇒ bổ sung phần còn lại
		if (!isUniqueViolation(err) || opts.skipNationalId) throw err;
		cccdNote = 'CCCD trong file đã thuộc hồ sơ học viên khác — không bổ sung CCCD.';
		result = await run(true);
	}
	// CCCD / ngày sinh / họ tên vừa đổi ⇒ cập nhật hồ sơ người (như traineeService.update)
	if (result.filled.length || result.linked)
		await require('../../persons/personService').syncPerson('trainees', traineeId, { actorId });
	return { ...result, cccdNote };
};

/** Mã học viên của 1 lượt ghi danh (registerStaff chỉ trả mã ghi danh). */
const traineeIdOfEnrollment = async (enrollmentId) =>
	(
		await (
			await getPool()
		)
			.request()
			.input('eid', sql.VarChar(20), enrollmentId)
			.query('SELECT trainee_id FROM course_enrollments WHERE id = @eid')
	).recordset[0]?.trainee_id ?? null;

const FIELD_LABEL = {
	national_id: 'CCCD',
	dob: 'ngày sinh',
	gender: 'giới tính',
	phone: 'SĐT',
	email: 'email',
	address: 'địa chỉ',
	permanent_address: 'địa chỉ thường trú',
	national_id_issued_date: 'ngày cấp CCCD',
	national_id_issued_place: 'nơi cấp CCCD',
	birth_province: 'nơi sinh',
	trainee_type_id: 'đối tượng',
	department_id: 'khoa/phòng',
	workplace: 'đơn vị công tác',
	qualification: 'trình độ',
	graduated_school: 'trường tốt nghiệp',
	graduated_year: 'năm tốt nghiệp',
	graduated_date: 'ngày tốt nghiệp',
	degree_issued_date: 'ngày cấp bằng',
};

/** Mỗi dòng file × mỗi chương trình đã đăng ký ⇒ 1 dòng xem trước (cùng số dòng Excel). */
const expandPrograms = (rows, programs) =>
	rows.flatMap((r) => {
		if (!r.program_raw) return [r];
		const { programs: hits, unknown } = matchPrograms(r.program_raw, programs);
		if (hits.length <= 1 && !unknown.length) return [r];
		if (!hits.length) return [r]; // buildPreview báo "Khóa không có chương trình …"
		return hits.map((p, k) => ({
			...r,
			program_raw: p.code || p.name,
			program_note: unknown.length && k === 0 ? unknown : null,
		}));
	});

const MATCH_LABEL = { cccd: 'CCCD', name_dob: 'họ tên + ngày sinh', name_phone: 'họ tên + SĐT' };

/**
 * Nhân viên của dòng: Mã NV (phải cùng họ tên). Không có / sai Mã NV mà dòng không ghi rõ ngoại
 * viện ⇒ thử nhân viên đang hoạt động cùng họ tên + ngày sinh (đúng 1 người) — file form Google
 * hay để trống / gõ nhầm Mã NV nên trước đây nhân viên trong viện bị tạo thành học viên rời.
 */
const findStaffUser = (r, lookups, warnings) => {
	if (r.staff_number) {
		const staffNo = parseStaffNumber(r.staff_number);
		const user = staffNo != null ? lookups.userByStaffNo.get(staffNo) : null;
		if (!user) warnings.push(`Không có nhân viên mã ${r.staff_number} — tìm theo thông tin khác.`);
		else if (norm(user.full_name) !== norm(r.full_name))
			warnings.push(
				`Mã NV ${staffNo} là "${user.full_name}", không khớp tên trong file — tìm theo thông tin khác.`,
			);
		else return user;
	}
	if (r.is_employee === false || !dateKey(r.dob)) return null;
	const hits = (lookups.usersByName?.get(norm(r.full_name)) ?? []).filter(
		(u) => dateKey(u.date_of_birth) === dateKey(r.dob),
	);
	if (hits.length !== 1) return null;
	warnings.push(
		`Khớp nhân viên theo họ tên + ngày sinh${hits[0].staff_number != null ? ` (mã NV ${hits[0].staff_number})` : ''}.`,
	);
	return hits[0];
};

/**
 * Hồ sơ học viên có sẵn của dòng: CCCD → họ tên + ngày sinh → họ tên + SĐT (đúng 1 hồ sơ).
 * staffUser: dòng là nhân viên chưa có hồ sơ gắn tài khoản — hồ sơ đã gắn nhân viên KHÁC là người
 * khác; không xác định được thì chỉ cảnh báo (ghi danh bằng hồ sơ tạo từ tài khoản như trước),
 * còn dòng thường thì bỏ qua để không tạo hồ sơ trùng.
 * @returns {{ trainee?: any, match?: string, skip?: string, warning?: string }}
 */
const findTrainee = (r, lookups, staffUser = null) => {
	const free = (t) => !staffUser || !t.staff_user_id || t.staff_user_id === staffUser.id;
	if (r.national_id) {
		const t = lookups.traineeLookups.traineeByNationalId.get(r.national_id);
		if (t && !free(t))
			return {
				skip: `CCCD trong file thuộc hồ sơ học viên ${t.id} đã gắn với nhân viên khác — kiểm tra lại Mã NV / CCCD.`,
			};
		if (t) return { trainee: t, match: 'cccd' };
	}
	// File có CCCD mà hệ thống chưa có ⇒ chỉ xét hồ sơ CHƯA ghi CCCD (CCCD khác là người khác)
	const sameName = (lookups.traineesByName.get(norm(r.full_name)) ?? []).filter(
		(t) => (!r.national_id || !t.national_id) && free(t),
	);
	const unsure = (note) =>
		staffUser
			? { warning: `${note} Chưa gắn hồ sơ nào — ghi danh bằng hồ sơ tạo từ tài khoản nhân viên.` }
			: { skip: note };
	// Xét CẢ ngày sinh và SĐT rồi mới chọn: ngày sinh khớp hồ sơ A mà SĐT khớp hồ sơ B
	// (khác người) là mâu thuẫn ⇒ không đoán (trước đây chọn A ngay khi khớp ngày sinh).
	const hitsOf = (val, pick) => (val ? sameName.filter((t) => pick(t) === val) : []);
	const byDob = hitsOf(dateKey(r.dob), (t) => dateKey(t.dob));
	const byPhone = hitsOf(phoneKey(r.phone), (t) => phoneKey(t.phone));
	if (byDob.length === 1 && byPhone.length === 1 && byDob[0].id !== byPhone[0].id)
		return unsure(
			`Ngày sinh khớp hồ sơ ${byDob[0].id} nhưng SĐT khớp hồ sơ ${byPhone[0].id} — kiểm tra lại dòng này (thêm CCCD) hoặc gộp học viên trùng trước.`,
		);
	if (byDob.length === 1) return { trainee: byDob[0], match: 'name_dob' };
	if (byPhone.length === 1) return { trainee: byPhone[0], match: 'name_phone' };
	// Trùng nhiều hồ sơ mà không có gì để phân biệt ⇒ không đoán, không tạo thêm bản trùng
	if (byDob.length > 1 || byPhone.length > 1)
		return unsure(
			'Có nhiều hồ sơ học viên trùng họ tên (và ngày sinh / SĐT) — thêm CCCD hoặc gộp học viên trùng trước.',
		);
	// Dòng CHỈ có họ tên (không mã NV khớp, CCCD, ngày sinh, SĐT) mà đã có hồ sơ cùng tên:
	// không đủ để biết là người đó hay người khác. Tạo mới thì mỗi lần nhập lại cùng file
	// sinh thêm 1 hồ sơ + 1 lượt ghi danh ⇒ bỏ qua, yêu cầu thêm thông tin nhận diện.
	// (Nhân viên khớp Mã NV thì đã rõ người — chỉ không gắn hồ sơ cùng tên.)
	const nameOnly = !r.national_id && !dateKey(r.dob) && !phoneKey(r.phone);
	if (nameOnly && sameName.length && !staffUser)
		return {
			skip:
				sameName.length === 1
					? `Đã có hồ sơ cùng họ tên (${sameName[0].id}) — thêm ngày sinh / SĐT / CCCD để xác định đúng người.`
					: 'Có nhiều hồ sơ cùng họ tên — thêm ngày sinh / SĐT / CCCD để xác định đúng người.',
		};
	return {};
};

/**
 * Xem trước từng dòng: { row, full_name, dob, program_id, program_label, status, match,
 * trainee_id, user_id, note, warnings }. status: 'enroll' (học viên có sẵn) | 'new' (tạo hồ
 * sơ rồi ghi danh) | 'approve' (đã ghi danh, còn chờ duyệt, người nhập có quyền duyệt ⇒ duyệt
 * — nhập lại sau lần duyệt tự động bị lỗi) | 'exists' (đã ghi danh — bỏ qua) | 'skipped'
 * (dữ liệu chưa đủ / mâu thuẫn).
 */
const buildPreview = (fileRows, lookups, { programId = null, approve = false } = {}) => {
	const { programs } = lookups;
	const rows = expandPrograms(fileRows, programs);
	const fallbackProgram =
		(programId && programs.find((p) => p.id === programId)) ||
		(programs.length === 1 ? programs[0] : null);
	if (programId && !programs.some((p) => p.id === programId))
		throw httpError(400, 'Chương trình không thuộc khóa học này.');
	const seen = new Map(); // khóa người + chương trình → dòng đầu
	const tl = lookups.traineeLookups;

	return rows.map((r) => {
		const warnings = [];
		const out = {
			row: r.row,
			full_name: r.full_name,
			dob: r.dob,
			program_id: null,
			program_label: null,
			status: 'skipped',
			match: null,
			trainee_id: null,
			user_id: null,
			enrollment_id: null,
			note: null,
			warnings,
			source: r,
		};
		const skip = (note) => Object.assign(out, { status: 'skipped', note });
		if (r.program_note)
			warnings.push(
				`Khóa không có chương trình "${r.program_note.join('", "')}" — bỏ qua nội dung đó.`,
			);

		// ─ Chương trình
		const program = r.program_raw ? matchProgram(r.program_raw, programs) : fallbackProgram;
		if (r.program_raw && !program) return skip(`Khóa không có chương trình "${r.program_raw}".`);
		if (!program && programs.length)
			return skip('Chưa rõ chương trình — ghi cột "Chương trình" hoặc chọn chương trình khi nhập.');
		out.program_id = program?.id ?? null;
		out.program_label = program ? program.code || program.name : null;

		// ─ Học viên
		let trainee = null;
		const staffUser = findStaffUser(r, lookups, warnings);
		if (staffUser) {
			out.user_id = staffUser.id;
			out.match = 'staff';
			trainee = lookups.traineeByStaffUser.get(staffUser.id) ?? null;
		}
		if (!trainee) {
			// Nhân viên chưa có hồ sơ gắn tài khoản: vẫn tìm hồ sơ học viên có sẵn của chính người đó
			// (CCCD / họ tên + ngày sinh / SĐT) để GẮN vào — trước đây khớp Mã NV là bỏ qua bước này,
			// registerStaff tạo thêm 1 hồ sơ trống (không CCCD, ngày sinh…) bên cạnh hồ sơ có sẵn.
			const found = findTrainee(r, lookups, staffUser);
			if (found.skip) return skip(found.skip);
			if (found.warning) warnings.push(found.warning);
			if (found.trainee) {
				trainee = found.trainee;
				if (staffUser) {
					out.link_staff_user_id = staffUser.id;
					warnings.push(
						`Gắn hồ sơ học viên có sẵn ${trainee.id} (khớp ${MATCH_LABEL[found.match]}) với tài khoản nhân viên.`,
					);
				} else out.match = found.match;
			}
		}
		// CCCD trong file đã thuộc hồ sơ học viên KHÁC ⇒ không bổ sung CCCD vào hồ sơ này (trùng UNIQUE)
		const cccdOwner = r.national_id ? tl.traineeByNationalId.get(r.national_id) : null;
		if (cccdOwner && cccdOwner.id !== trainee?.id) {
			out.skip_national_id = true;
			warnings.push(
				`CCCD trong file đã thuộc hồ sơ học viên ${cccdOwner.id} — không bổ sung CCCD; nếu là cùng 1 người, gộp ở Duyệt trùng danh tính.`,
			);
		}
		if (trainee) {
			out.trainee_id = trainee.id;
			if (trainee.hidden_at) warnings.push('Học viên này đang bị ẩn khỏi danh sách.');
			// File ghi rõ nội / ngoại viện khác hồ sơ ⇒ sửa cờ (vd lần nhập trước đọc sai cột đối
			// tượng). Hồ sơ đã gắn tài khoản nhân viên thì luôn là nội viện — không hạ xuống.
			if (
				r.is_employee != null &&
				!!trainee.is_employee !== r.is_employee &&
				(r.is_employee || !trainee.staff_user_id)
			) {
				out.set_employee = r.is_employee;
				warnings.push(
					`Cập nhật đối tượng thành ${r.is_employee ? 'Nội viện' : 'Ngoại viện'} theo file.`,
				);
			}
		}

		// ─ Trùng trong file / đã ghi danh
		const who = out.trainee_id
			? `t:${out.trainee_id}`
			: out.user_id
				? `u:${out.user_id}`
				: r.national_id
					? `c:${r.national_id}`
					: `n:${norm(r.full_name)}|${r.dob ?? ''}|${phoneKey(r.phone) ?? ''}`;
		out.person_key = who;
		const key = `${who}|${out.program_id ?? ''}`;
		if (seen.has(key)) return skip(`Trùng dòng ${seen.get(key)}.`);
		seen.set(key, r.row);
		const existing = out.trainee_id
			? lookups.enrollmentByKey.get(`${out.trainee_id}|${out.program_id ?? ''}`)
			: null;
		if (existing) {
			// Lần nhập trước ghi danh được nhưng duyệt tự động lỗi ⇒ lần này duyệt nốt
			if (approve && existing.status === 'pending') {
				out.status = 'approve';
				out.enrollment_id = existing.id;
				out.note = 'Đã ghi danh, đang chờ duyệt — sẽ duyệt.';
				return out;
			}
			out.status = 'exists';
			out.note = program ? 'Đã ghi danh chương trình này trong khóa.' : 'Đã ghi danh khóa này.';
			return out;
		}
		out.status = out.trainee_id || out.user_id ? 'enroll' : 'new';
		return out;
	});
};

// Bản ghi trả cho giao diện — không kèm CCCD / dữ liệu gốc của dòng
const publicRow = ({
	source: _source,
	person_key: _key,
	set_employee: _emp,
	link_staff_user_id: _link,
	skip_national_id: _skipCccd,
	filled_note: filled,
	...r
}) => (filled ? { ...r, note: r.note ? `${r.note} · ${filled}` : filled } : r);

const summarize = (items) => ({
	total: items.length,
	enroll: items.filter((i) => i.status === 'enroll' || i.status === 'new').length,
	approve: items.filter((i) => i.status === 'approve').length,
	// 1 người đăng ký nhiều nội dung chỉ tạo 1 hồ sơ
	new_trainees: new Set(
		items
			.filter((i) => i.status === 'new' || (i.status === 'enroll' && !i.trainee_id))
			.map((i) => i.person_key ?? i.row),
	).size,
	exists: items.filter((i) => i.status === 'exists').length,
	skipped: items.filter((i) => i.status === 'skipped').length,
	// Hồ sơ học viên có sẵn sẽ được gắn với tài khoản nhân viên (thay vì tạo hồ sơ trùng)
	link_staff: new Set(items.filter((i) => i.link_staff_user_id).map((i) => i.link_staff_user_id))
		.size,
});

const warningsOf = (items) =>
	items.flatMap((i) => [
		...(i.status === 'skipped' ? [`Dòng ${i.row} (${i.full_name}): ${i.note}`] : []),
		...i.warnings.map((w) => `Dòng ${i.row} (${i.full_name}): ${w}`),
	]);

/**
 * @param {string} courseId
 * @param {{ buffer: Buffer, dry_run: boolean, program_id?: string|null, approve?: boolean, sensitive?: boolean }} opts
 *   approve: người nhập có quyền duyệt ⇒ ghi danh xong duyệt luôn (như "Thêm học viên")
 *   sensitive: người nhập có trainees:read_sensitive — không có thì file không được có CCCD
 */
const importExcel = async (
	courseId,
	{ buffer, dry_run, program_id = null, approve = false, sensitive = false },
	actorId,
) => {
	const { rows } = await parseWorkbook(buffer);
	// Dòng có CCCD được khớp với hồ sơ có sẵn theo CCCD: kết quả (xem trước "khớp CCCD" + mã học
	// viên, hay nhập thật ghi danh vào hồ sơ có sẵn thay vì tạo mới) cho biết CCCD nào có hồ sơ /
	// thuộc ai — dò được CCCD đầy đủ từ 4 số cuối + ngày sinh ở danh sách học viên. Người không được
	// xem CCCD chỉ nhập được file không có CCCD (khớp theo mã NV / họ tên + ngày sinh / SĐT).
	// Chặn trước khi đọc hồ sơ học viên nào.
	if (!sensitive && rows.some((r) => r.national_id))
		throw httpError(
			403,
			'File có cột CCCD — cần quyền xem dữ liệu nhạy cảm của học viên. Xóa CCCD khỏi file để nhập theo mã NV / họ tên + ngày sinh.',
		);
	const lookups = await loadLookups(courseId);
	if (lookups.course.status === 'cancelled')
		throw httpError(409, 'Khóa học đã hủy — không ghi danh thêm học viên.');
	const items = buildPreview(rows, lookups, { programId: program_id, approve });

	// Ánh xạ đối tượng / khoa phòng / đơn vị như mục Học viên → Nhập Excel: dòng tạo hồ sơ mới
	// dùng để tạo, hồ sơ có sẵn / tạo từ tài khoản nhân viên dùng để bổ sung ô còn trống.
	const sources = [...new Map(items.map((i) => [i.row, i.source])).values()];
	const mapped = traineeImport().buildPreview(sources, {
		...lookups.traineeLookups,
		traineeByNationalId: new Map(),
	});
	const mappedByRow = new Map(mapped.map((m) => [m.row, m]));
	const newItems = items.filter((i) => i.status === 'new');
	// 1 dòng đăng ký nhiều nội dung ⇒ nhiều mục cùng số dòng: cảnh báo ánh xạ chỉ gắn 1 lần
	const warned = new Set();
	for (const i of newItems) {
		if (warned.has(i.row)) continue;
		warned.add(i.row);
		i.warnings.push(...(mappedByRow.get(i.row)?.warnings ?? []));
	}

	const summary = summarize(items);
	if (dry_run)
		return { dry_run: true, summary, rows: items.map(publicRow), warnings: warningsOf(items) };

	const enrollmentService = require('./courseEnrollmentService');
	const traineeImportSvc = traineeImport();
	const result = {
		enrolled: 0,
		approved: 0,
		pending: 0,
		waitlisted: 0,
		trainees_created: 0,
		// hồ sơ học viên có sẵn vừa gắn với tài khoản nhân viên / hồ sơ được bổ sung ô trống từ file
		staff_linked: 0,
		profiles_filled: 0,
	};
	const STATUS_NOTE = { approved: 'Đã duyệt', waitlisted: 'Vào danh sách chờ' };
	// Học viên mới tạo ở mục trước (cùng người, nội dung đăng ký khác) ⇒ dùng lại, không tạo trùng
	const createdByPerson = new Map();
	const flagFixed = new Set();
	const profiled = new Set();
	const traineeService = require('../trainees/traineeService');
	const countStatus = (status) =>
		result[
			status === 'approved' ? 'approved' : status === 'waitlisted' ? 'waitlisted' : 'pending'
		]++;
	// Gắn nhân viên + bổ sung ô trống: 1 lần / người (1 người đăng ký nhiều nội dung ⇒ nhiều mục).
	// Chạy cả với dòng đã ghi danh từ trước ⇒ nhập lại file cũ là gắn / bổ sung được hồ sơ đã nhập.
	// Chỉ là bổ sung — lỗi không làm hỏng lượt ghi danh.
	const fillProfile = async (i, traineeId) => {
		const key = i.person_key ?? `r:${i.row}`;
		if (!traineeId || profiled.has(key)) return;
		profiled.add(key);
		try {
			const r = await fillMissingProfile(traineeId, mappedByRow.get(i.row), actorId, {
				linkStaffUserId: i.link_staff_user_id ?? null,
				skipNationalId: !!i.skip_national_id,
			});
			if (r.linked) result.staff_linked++;
			if (r.filled.length) {
				result.profiles_filled++;
				i.filled_note = `bổ sung ${r.filled.map((f) => FIELD_LABEL[f] ?? f).join(', ')}`;
			}
			if (r.linkNote) i.warnings.push(r.linkNote);
			if (r.cccdNote) i.warnings.push(r.cccdNote);
		} catch (err) {
			i.warnings.push(`Chưa bổ sung được thông tin vào hồ sơ: ${err.message}`);
		}
	};
	for (const i of items) {
		if (i.status === 'exists') {
			await fillProfile(i, i.trainee_id);
			continue;
		}
		if (i.status === 'approve') {
			await fillProfile(i, i.trainee_id);
			// Đã ghi danh từ lần nhập trước, duyệt tự động lỗi ⇒ duyệt nốt
			try {
				const { status } = await enrollmentService.decideEnrollment(
					i.enrollment_id,
					'approved',
					actorId,
					undefined,
					{ grantAccount: true },
				);
				countStatus(status);
				i.status = 'done';
				i.note = STATUS_NOTE[status] ?? 'Chờ duyệt';
			} catch (err) {
				i.status = 'failed';
				i.note = `Đã ghi danh từ trước nhưng chưa duyệt được: ${err.message}`;
			}
			continue;
		}
		if (i.status !== 'enroll' && i.status !== 'new') continue;
		// Hồ sơ vừa tạo ở dòng này: bước ghi danh sau đó lỗi thì hồ sơ vẫn còn — báo rõ
		let createdTraineeId = null;
		try {
			const opts = { bypassWindow: true, programId: i.program_id };
			let item;
			if (!i.trainee_id && createdByPerson.has(i.person_key))
				i.trainee_id = createdByPerson.get(i.person_key);
			if (i.trainee_id && i.set_employee != null && !flagFixed.has(i.trainee_id)) {
				flagFixed.add(i.trainee_id);
				await traineeService.update(i.trainee_id, { is_employee: i.set_employee }, actorId);
			}
			if (i.trainee_id)
				item = await enrollmentService.registerTrainee(courseId, i.trainee_id, actorId, opts);
			else if (i.user_id) {
				// Nhân viên chưa có hồ sơ học viên ⇒ registerStaff tự tạo từ tài khoản nội viện
				item = await enrollmentService.registerStaff(courseId, i.user_id, actorId, opts);
				result.trainees_created++;
			} else {
				const { idByRow, failed } = await traineeImportSvc.writeTrainees(
					[mappedByRow.get(i.row)],
					actorId,
				);
				// writeTrainees không ném lỗi theo dòng nữa — giữ hành vi cũ: dòng này lỗi như trước
				if (failed.length) throw new Error(`Chưa tạo được hồ sơ học viên: ${failed[0].reason}`);
				i.trainee_id = idByRow.get(i.row);
				createdTraineeId = i.trainee_id;
				createdByPerson.set(i.person_key, i.trainee_id);
				// Tạo từ chính dòng này — đã đủ dữ liệu file, không cần bổ sung
				profiled.add(i.person_key ?? `r:${i.row}`);
				result.trainees_created++;
				item = await enrollmentService.registerTrainee(courseId, i.trainee_id, actorId, opts);
			}
			result.enrolled++;
			i.enrollment_id = item.id;
			if (!profiled.has(i.person_key ?? `r:${i.row}`)) {
				// registerStaff chỉ trả mã ghi danh ⇒ đọc mã học viên vừa tạo / dùng lại
				if (!i.trainee_id) i.trainee_id = await traineeIdOfEnrollment(item.id).catch(() => null);
				await fillProfile(i, i.trainee_id);
			}
			let status = 'pending';
			if (approve) {
				try {
					status = (
						await enrollmentService.decideEnrollment(item.id, 'approved', actorId, undefined, {
							grantAccount: true,
						})
					).status;
				} catch (err) {
					i.warnings.push(
						`Đã ghi danh nhưng chưa duyệt được: ${err.message} — nhập lại file này để duyệt nốt.`,
					);
				}
			}
			countStatus(status);
			i.status = 'done';
			i.note = STATUS_NOTE[status] ?? 'Chờ duyệt';
		} catch (err) {
			i.status = 'failed';
			i.note = createdTraineeId
				? `Đã tạo hồ sơ học viên ${createdTraineeId} nhưng chưa ghi danh được: ${err.message} — ghi danh hồ sơ này, đừng tạo hồ sơ mới.`
				: err.message;
		}
	}
	broadcast('update', { entity: 'course_enrollment' });
	return {
		dry_run: false,
		summary,
		...result,
		failed: items.filter((i) => i.status === 'failed').length,
		rows: items.map(publicRow),
		warnings: [
			...items
				.filter((i) => i.status === 'failed')
				.map((i) => `Dòng ${i.row} (${i.full_name}): ${i.note}`),
			...warningsOf(items),
		],
	};
};

// File mẫu trống: cột học viên + Mã NV + Chương trình (khóa nhiều chương trình), sheet
// "Chương trình" liệt kê mã để chọn.
const buildTemplate = async (courseId) => {
	const lookups = await loadLookups(courseId);
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('Danh sách học viên');
	const multi = lookups.programs.length > 1;
	/** @type {Array<[string, number]>} */
	const cols = [
		['STT', 6],
		['Họ và tên', 28],
		['Ngày sinh', 13],
		['Giới tính', 10],
		['CCCD', 16],
		['Mã NV', 10],
		['Số điện thoại', 14],
		['Email', 26],
		['Khoa/phòng', 24],
		['Nội viện / Ngoại viện', 14],
		['Đối tượng học viên', 20],
		['Trình độ chuyên môn', 22],
		.../** @type {Array<[string, number]>} */ (multi ? [['Chương trình', 18]] : []),
		['Ghi chú', 24],
	];
	ws.columns = cols.map(([header, width]) => ({ header, width }));
	ws.getRow(1).font = { bold: true };
	ws.views = [{ state: 'frozen', ySplit: 1 }];
	// CCCD / SĐT / ngày sinh dạng chữ: không mất số 0 đầu, không bị Excel đổi kiểu ngày
	for (const h of ['CCCD', 'Số điện thoại', 'Mã NV', 'Ngày sinh'])
		ws.getColumn(cols.findIndex(([x]) => x === h) + 1).numFmt = '@';

	if (multi) {
		const ps = wb.addWorksheet('Chương trình');
		ps.columns = [
			{ header: 'Mã chương trình', width: 20 },
			{ header: 'Tên chương trình', width: 60 },
		];
		ps.getRow(1).font = { bold: true };
		lookups.programs.forEach((p) => ps.addRow([p.code || p.name, p.name]));
		const col = String.fromCharCode(64 + cols.findIndex(([x]) => x === 'Chương trình') + 1);
		// Kiểu ExcelJS chưa khai báo Worksheet.dataValidations (có ở runtime — xem utils/excelTemplate)
		/** @type {any} */ (ws).dataValidations.add(`${col}2:${col}2000`, {
			type: 'list',
			allowBlank: true,
			formulae: [`'Chương trình'!$A$2:$A$${lookups.programs.length + 1}`],
		});
	}
	const slug = norm(lookups.course.name)
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 60);
	return { workbook: wb, fileName: `mau-nhap-hoc-vien_${slug || courseId}.xlsx` };
};

module.exports = {
	importExcel,
	buildTemplate,
	buildPreview,
	parseWorkbook,
	matchProgram,
	matchPrograms,
	fillMissingProfile,
};
