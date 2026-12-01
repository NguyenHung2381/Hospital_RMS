/**
 * enrollmentImportService.js — nhập DANH SÁCH HỌC VIÊN vào 1 khóa học từ Excel.
 *
 * Đọc cột học viên như mục Học viên → Nhập Excel (traineeImportService), thêm 2 cột:
 * "Mã NV" (nhân viên nội viện) và "Chương trình" (khóa nhiều chương trình). Mỗi dòng:
 *   1. tìm học viên: Mã NV → CCCD → họ tên + ngày sinh → họ tên + SĐT (khớp đúng 1 người);
 *      không thấy thì TẠO hồ sơ học viên từ dòng đó (nhân viên: tạo từ tài khoản nội viện);
 *   2. ghi danh vào khóa / chương trình như "Thêm học viên" (registerTrainee: bỏ qua cửa sổ
 *      đăng ký, chặn khóa hủy / giảng viên của khóa / lớp đầy…), người có quyền duyệt thì
 *      duyệt luôn.
 * Học viên đã có giữ nguyên hồ sơ (không ghi đè bằng dữ liệu trong file). Đã ghi danh
 * chương trình đó rồi thì bỏ qua ⇒ nhập lại cùng file nhiều lần vẫn an toàn.
 * dry_run trả bản xem trước, không ghi gì.
 */
const { getPool, sql } = require('../../../config/db');
const { lazyRequire } = require('../../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const { norm } = require('../../../utils/vietnameseText');
const { parseStaffNumber } = require('../../../utils/excelImport');
const { httpError } = require('../../../utils/httpError');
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
		(h) => h === 'chuong trinh' || h === 'chuong trinh dao tao' || h === 'ma chuong trinh',
	],
];

const dateKey = (v) => {
	if (v == null) return null;
	if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
	return String(v).slice(0, 10) || null;
};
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
			'SELECT id, full_name, dob, phone, national_id, staff_user_id, hidden_at FROM trainees ORDER BY created_at',
		),
		q(
			"SELECT id, staff_number, full_name FROM users WHERE staff_number IS NOT NULL ORDER BY CASE WHEN is_active = 'true' THEN 0 ELSE 1 END",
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
	for (const u of users.recordset)
		if (!userByStaffNo.has(Number(u.staff_number))) userByStaffNo.set(Number(u.staff_number), u);
	return {
		course: course.recordset[0],
		programs: programs.recordset,
		enrollmentByKey: new Map(
			enrolled.recordset.map((e) => [`${e.trainee_id}|${e.program_id ?? ''}`, e]),
		),
		traineesByName: byName,
		traineeByStaffUser: byStaffUser,
		userByStaffNo,
		traineeLookups,
	};
};

/** "DTLT_01", "DTLT_01 — Tên…", hoặc đúng tên chương trình → chương trình của khóa. */
const matchProgram = (raw, programs) => {
	const v = norm(raw);
	if (!v) return null;
	return (
		programs.find((p) => p.code && norm(p.code) === v) ??
		programs.find((p) => norm(p.name) === v) ??
		programs.find((p) => p.code && v.startsWith(`${norm(p.code)} `)) ??
		null
	);
};

const HIDDEN_WARNING = 'Học viên này đang bị ẩn khỏi danh sách.';

/**
 * Xem trước từng dòng: { row, full_name, dob, program_id, program_label, status, match,
 * trainee_id, user_id, note, warnings }. status: 'enroll' (học viên có sẵn) | 'new' (tạo hồ
 * sơ rồi ghi danh) | 'approve' (đã ghi danh, còn chờ duyệt, người nhập có quyền duyệt ⇒ duyệt
 * — nhập lại sau lần duyệt tự động bị lỗi) | 'exists' (đã ghi danh — bỏ qua) | 'skipped'
 * (dữ liệu chưa đủ / mâu thuẫn).
 */
const buildPreview = (rows, lookups, { programId = null, approve = false } = {}) => {
	const { programs } = lookups;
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

		// ─ Chương trình
		const program = r.program_raw ? matchProgram(r.program_raw, programs) : fallbackProgram;
		if (r.program_raw && !program) return skip(`Khóa không có chương trình "${r.program_raw}".`);
		if (!program && programs.length)
			return skip('Chưa rõ chương trình — ghi cột "Chương trình" hoặc chọn chương trình khi nhập.');
		out.program_id = program?.id ?? null;
		out.program_label = program ? program.code || program.name : null;

		// ─ Học viên
		let trainee = null;
		const staffNo = parseStaffNumber(r.staff_number);
		if (r.staff_number) {
			const user = staffNo != null ? lookups.userByStaffNo.get(staffNo) : null;
			if (!user)
				warnings.push(`Không có nhân viên mã ${r.staff_number} — tìm theo thông tin khác.`);
			else if (norm(user.full_name) !== norm(r.full_name))
				warnings.push(
					`Mã NV ${staffNo} là "${user.full_name}", không khớp tên trong file — tìm theo thông tin khác.`,
				);
			else {
				out.user_id = user.id;
				trainee = lookups.traineeByStaffUser.get(user.id) ?? null;
				out.match = 'staff';
			}
		}
		if (!trainee && !out.user_id && r.national_id) {
			const t = tl.traineeByNationalId.get(r.national_id);
			if (t) {
				trainee = t;
				out.match = 'cccd';
			}
		}
		if (!trainee && !out.user_id) {
			// File có CCCD mà hệ thống chưa có ⇒ chỉ xét hồ sơ CHƯA ghi CCCD (CCCD khác là người khác)
			const sameName = (lookups.traineesByName.get(norm(r.full_name)) ?? []).filter(
				(t) => !r.national_id || !t.national_id,
			);
			// Xét CẢ ngày sinh và SĐT rồi mới chọn: ngày sinh khớp hồ sơ A mà SĐT khớp hồ sơ B
			// (khác người) là mâu thuẫn ⇒ không đoán (trước đây chọn A ngay khi khớp ngày sinh).
			const hitsOf = (val, pick) => (val ? sameName.filter((t) => pick(t) === val) : []);
			const byDob = hitsOf(dateKey(r.dob), (t) => dateKey(t.dob));
			const byPhone = hitsOf(phoneKey(r.phone), (t) => phoneKey(t.phone));
			if (byDob.length === 1 && byPhone.length === 1 && byDob[0].id !== byPhone[0].id)
				return skip(
					`Ngày sinh khớp hồ sơ ${byDob[0].id} nhưng SĐT khớp hồ sơ ${byPhone[0].id} — kiểm tra lại dòng này (thêm CCCD) hoặc gộp học viên trùng trước.`,
				);
			if (byDob.length === 1) {
				trainee = byDob[0];
				out.match = 'name_dob';
			} else if (byPhone.length === 1) {
				trainee = byPhone[0];
				out.match = 'name_phone';
			}
			// Trùng nhiều hồ sơ mà không có gì để phân biệt ⇒ không đoán, không tạo thêm bản trùng
			if (!trainee && (byDob.length > 1 || byPhone.length > 1))
				return skip(
					'Có nhiều hồ sơ học viên trùng họ tên (và ngày sinh / SĐT) — thêm CCCD hoặc gộp học viên trùng trước.',
				);
			// Dòng CHỈ có họ tên (không mã NV khớp, CCCD, ngày sinh, SĐT) mà đã có hồ sơ cùng tên:
			// không đủ để biết là người đó hay người khác. Tạo mới thì mỗi lần nhập lại cùng file
			// sinh thêm 1 hồ sơ + 1 lượt ghi danh ⇒ bỏ qua, yêu cầu thêm thông tin nhận diện.
			const nameOnly = !r.national_id && !dateKey(r.dob) && !phoneKey(r.phone);
			if (!trainee && nameOnly && sameName.length)
				return skip(
					sameName.length === 1
						? `Đã có hồ sơ cùng họ tên (${sameName[0].id}) — thêm ngày sinh / SĐT / CCCD để xác định đúng người.`
						: 'Có nhiều hồ sơ cùng họ tên — thêm ngày sinh / SĐT / CCCD để xác định đúng người.',
				);
		}
		if (trainee) {
			out.trainee_id = trainee.id;
			if (trainee.hidden_at) warnings.push(HIDDEN_WARNING);
		}

		// ─ Trùng trong file / đã ghi danh
		const who = out.trainee_id
			? `t:${out.trainee_id}`
			: out.user_id
				? `u:${out.user_id}`
				: r.national_id
					? `c:${r.national_id}`
					: `n:${norm(r.full_name)}|${r.dob ?? ''}|${phoneKey(r.phone) ?? ''}`;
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
const publicRow = ({ source: _source, ...r }) => r;

// Người nhập KHÔNG có trainees:read_sensitive: dòng khớp hồ sơ có sẵn QUA CCCD không được lộ
// kết quả khớp (mã học viên, "khớp CCCD", hồ sơ đang ẩn, đã ghi danh / chờ duyệt) — nếu không,
// xem trước thành công cụ dò CCCD có tồn tại / thuộc ai, trái chính sách che CCCD và chặn tìm
// theo CCCD ở danh sách học viên (traineeListService). Xem trước trình bày dòng đó như dòng
// không khớp (tạo hồ sơ mới); lúc ghi thật vẫn ghi danh đúng hồ sơ có sẵn.
const maskCccdMatch = (i, { preview }) => {
	if (i.match !== 'cccd') return i;
	const out = {
		...i,
		match: null,
		trainee_id: null,
		enrollment_id: preview ? null : i.enrollment_id,
		warnings: i.warnings.filter((w) => w !== HIDDEN_WARNING),
	};
	if (preview && out.status !== 'skipped') Object.assign(out, { status: 'new', note: null });
	return out;
};

const summarize = (items) => ({
	total: items.length,
	enroll: items.filter((i) => i.status === 'enroll' || i.status === 'new').length,
	approve: items.filter((i) => i.status === 'approve').length,
	new_trainees: items.filter((i) => i.status === 'new' || (i.status === 'enroll' && !i.trainee_id))
		.length,
	exists: items.filter((i) => i.status === 'exists').length,
	skipped: items.filter((i) => i.status === 'skipped').length,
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
 *   sensitive: người nhập có trainees:read_sensitive ⇒ thấy kết quả khớp CCCD (maskCccdMatch)
 */
const importExcel = async (
	courseId,
	{ buffer, dry_run, program_id = null, approve = false, sensitive = false },
	actorId,
) => {
	const { rows } = await parseWorkbook(buffer);
	const lookups = await loadLookups(courseId);
	if (lookups.course.status === 'cancelled')
		throw httpError(409, 'Khóa học đã hủy — không ghi danh thêm học viên.');
	const items = buildPreview(rows, lookups, { programId: program_id, approve });

	// Dòng tạo hồ sơ mới: ánh xạ đối tượng / khoa phòng / đơn vị như mục Học viên → Nhập Excel
	const newItems = items.filter((i) => i.status === 'new');
	const mapped = traineeImport().buildPreview(
		newItems.map((i) => i.source),
		{ ...lookups.traineeLookups, traineeByNationalId: new Map() },
	);
	const mappedByRow = new Map(mapped.map((m) => [m.row, m]));
	for (const i of newItems) i.warnings.push(...(mappedByRow.get(i.row)?.warnings ?? []));

	const shown = (preview) => (sensitive ? items : items.map((i) => maskCccdMatch(i, { preview })));
	const summary = summarize(shown(true));
	if (dry_run) {
		const view = shown(true);
		return { dry_run: true, summary, rows: view.map(publicRow), warnings: warningsOf(view) };
	}

	const enrollmentService = require('./courseEnrollmentService');
	const traineeImportSvc = traineeImport();
	const result = { enrolled: 0, approved: 0, pending: 0, waitlisted: 0, trainees_created: 0 };
	const STATUS_NOTE = { approved: 'Đã duyệt', waitlisted: 'Vào danh sách chờ' };
	const countStatus = (status) =>
		result[
			status === 'approved' ? 'approved' : status === 'waitlisted' ? 'waitlisted' : 'pending'
		]++;
	for (const i of items) {
		if (i.status === 'approve') {
			// Đã ghi danh từ lần nhập trước, duyệt tự động lỗi ⇒ duyệt nốt
			try {
				const { status } = await enrollmentService.decideEnrollment(
					i.enrollment_id,
					'approved',
					actorId,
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
				result.trainees_created++;
				item = await enrollmentService.registerTrainee(courseId, i.trainee_id, actorId, opts);
			}
			result.enrolled++;
			i.enrollment_id = item.id;
			let status = 'pending';
			if (approve) {
				try {
					status = (await enrollmentService.decideEnrollment(item.id, 'approved', actorId)).status;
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
		rows: shown(false).map(publicRow),
		warnings: [
			...items
				.filter((i) => i.status === 'failed')
				.map((i) => `Dòng ${i.row} (${i.full_name}): ${i.note}`),
			...warningsOf(shown(false)),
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

module.exports = { importExcel, buildTemplate, buildPreview, parseWorkbook, matchProgram };
