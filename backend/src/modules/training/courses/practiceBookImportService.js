/**
 * practiceBookImportService.js — nhập SỔ THỰC HÀNH GPHN cũ (Excel, mẫu 3.xlsx)
 * vào 1 khóa GPHN: học viên (theo CCCD) → hồ sơ ghi danh (theo MÃ THỰC HÀNH) →
 * các vòng khoa + người hướng dẫn (NHD). Nhập lại nhiều lần an toàn: hồ sơ trùng
 * mã thì cập nhật, vòng của hồ sơ được thay bằng vòng trong file.
 *
 * - Nhóm cột vòng lặp lại "Khoa thực hành n", "Thời gian bắt đầu khoa n"… — đọc
 *   theo VỊ TRÍ (cột sau "Khoa thực hành n" thuộc vòng n) vì sổ có tiêu đề gõ nhầm
 *   số; không cố định 11 vòng.
 * - Chương trình suy từ trình độ / lĩnh vực / hình thức hành nghề (hậu tố mã .DTH
 *   có lẫn KTV xét nghiệm). Chương trình chưa có trong danh mục → để trống, báo lại.
 * - Thông tin NHD giữ đúng như sổ (bản chụp — giấy tờ đã ký); MNV khớp nhân sự
 *   và trùng tên thì gắn thêm tài khoản để tra cứu / cảnh báo quá tải.
 * - Bỏ cột tính ra từ cột khác: Năm sinh, Ngày/Tháng/Năm (Đ/K), TH1–TH11.
 * - Dòng mới chỉ có thông tin học viên (+ ngày bắt đầu), chưa có mã / khoa ⇒ sau khi
 *   nhập hệ thống tự điền mã, vòng, khoa, NHD (practiceAutoService); chương trình
 *   chưa có vòng thì rút mẫu vòng từ chính các hồ sơ trong sổ.
 * - File chỉ có thông tin học viên (không cột mã / khoa) cũng nhận: người đã có 1 hồ sơ trong
 *   đợt thì bổ sung thông tin cho hồ sơ đó, không tạo hồ sơ thứ hai (findOwnEnrollment).
 * - "Mã NV" (học viên nội viện): gắn hồ sơ học viên với tài khoản nhân viên khi trùng họ tên.
 */
const { getPool, sql, withTransaction } = require('../../../config/db');
const { isUniqueViolation } = require('../../../utils/dbErrors');
const { broadcast } = require('../../events/eventService');
const { norm } = require('../../../utils/vietnameseText');
const {
	loadWorkbook,
	findHeader,
	cellText,
	parseDateCell,
	parseStaffNumber,
} = require('../../../utils/excelImport');
const { createDepartmentMatcher } = require('../../../utils/departmentMatch');
const { badRequest, httpError } = require('../../../utils/httpError');
const { parseDuration, toDays } = require('../../../utils/trainingDuration');
const { addToCatalogs, writeRecord } = require('./practiceBookWriter');
const programClassService = require('./programClassService');
const { courseKindOf } = require('./courseKind');
const { matchProgram, fillMissingProfile } = require('./enrollmentImportService');
const { PRACTICE_DURATIONS } = require('../../forms/formRegistry.practiceRegistration');
const { lazyRequire } = require('../../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const xl = require('../../../utils/excelTemplate');

const RECORD_MATCHERS = [
	['practice_code', (h) => h === 'ma thuc hanh'],
	['full_name', (h) => h === 'ho va ten' || h === 'ho ten'],
	['qualification', (h) => h.includes('trinh do chuyen mon')],
	['professional_field', (h) => h === 'linh vuc chuyen mon'],
	['practice_form', (h) => h === 'hinh thuc hanh nghe'],
	['total_duration', (h) => h === 'tong thoi gian thuc hanh'],
	['start_date', (h) => h === 'ngay bat dau'],
	['end_date', (h) => h === 'ngay ket thuc'],
	['practice_location', (h) => h === 'dia diem thuc hanh'],
	['sending_unit', (h) => h === 'don vi cu di'],
	['note', (h) => h === 'ghi chu'],
	['program_raw', (h) => ['chuong trinh', 'ma chuong trinh', 'chuong trinh thuc hanh'].includes(h)],
	// Mã NV của HỌC VIÊN nội viện (sổ 2026: "MNV đối với nội viện") — không nhận "MNV" trơn vì
	// đó là cách sổ gọi mã của người hướng dẫn
	[
		'staff_number',
		(h) =>
			['ma nv', 'ma nhan vien', 'ma so nhan vien'].includes(h) ||
			h.startsWith('mnv doi voi noi vien'),
	],
	['vehicle_plate', (h) => /^bien (so )?xe\b/.test(h)],
	['completed', (h) => h === 'da hoan thanh'],
	['dropped', (h) => h === 'nghi hoc'],
];

// Sổ cũ không có cột "Đơn vị cử đi" mà ghi ở "Ghi chú", bằng tên viết tắt ⇒ đổi về tên chuẩn
// trong danh mục (khớp không dấu, không phân biệt hoa thường); null = không phải đơn vị, bỏ trống.
// Giữ khớp với migration 2027-03-02_chuan_hoa_don_vi_cu_di.sql.
const HNDK = 'Bệnh viện Hữu nghị Đa khoa Nghệ An';
const YHCT = 'Bệnh viện Y học cổ truyền Nghệ An';
const HHTM = 'Trung tâm Huyết học - Truyền máu Nghệ An';
/** @type {Map<string, string | null>} tên đã norm() → tên chuẩn */
const SENDING_UNIT_ALIASES = new Map(
	Object.entries({
		'BV HNĐK NA': HNDK,
		'BV HNĐK Nghệ An': HNDK,
		'Khoa Hồi sức tích cực Ngoại khoa': HNDK,
		'BV YHCT NA': YHCT,
		'BV YHCT Nghệ An': YHCT,
		'BV Nội tiết Nghệ An': 'Bệnh viện Nội tiết Nghệ An',
		'BV Ngoại khoa 115 Nghệ An': 'Bệnh viện Ngoại khoa 115 Nghệ An',
		'TT HHTM NA': HHTM,
		'Trung tâm Huyết học truyền máu tỉnh Nghệ An': HHTM,
		'Bảo lưu': null,
	}).map(([k, v]) => [norm(k), v]),
);
/** @param {string} raw */
const canonicalSendingUnit = (raw) => {
	if (!raw) return null;
	const key = norm(raw);
	return SENDING_UNIT_ALIASES.has(key) ? (SENDING_UNIT_ALIASES.get(key) ?? null) : raw;
};

// Tên cột trong 1 nhóm vòng (bỏ số thứ tự / chữ "chính" ở cuối) → trường
/** @type {Array<[string, (b: string) => boolean]>} */
const ROTATION_COLUMNS = [
	['department', (b) => b === 'khoa thuc hanh'],
	['start_date', (b) => b === 'thoi gian bat dau khoa'],
	['end_date', (b) => b === 'thoi gian ket thuc khoa'],
	['duration_text', (b) => b === 'tong thoi gian khoa'],
	['mentor_name', (b) => b === 'nguoi huong dan' || b.startsWith('nguoi huong dan chinh')],
	['mentor_salutation', (b) => b === 'ong ba'],
	['mentor_staff_no', (b) => b === 'mnv'],
	['mentor_dob', (b) => b === 'ngay sinh ng huong dan'],
	['mentor_qualification', (b) => b === 'tdcm ng huong dan'],
	['mentor_license_no', (b) => b === 'so cchn'],
	['mentor_license_date', (b) => b === 'ngay cap cchn'],
	['mentor_phone', (b) => b === 'dien thoai' || b === 'sdt'],
	[
		'mentor_scope',
		(b) =>
			b === 'pvhdcm cua nhd th' ||
			b === 'pvhd cm nguoi huong dan' ||
			b.startsWith('pham vi hoat dong chuyen mon cua nguoi huong dan'),
	],
];
// Cột sổ tự tính trong nhóm vòng (sổ 2026: "Ngày cảnh báo n", "Trạng thái n") — bỏ qua, không
// coi là hết nhóm (trước đây gặp cột lạ là đóng nhóm ⇒ mất NHD, thời lượng của mọi vòng)
const COMPUTED_IN_GROUP = /^(ngay canh bao|trang thai)$/;
const DATE_FIELDS = new Set(['start_date', 'end_date', 'mentor_dob', 'mentor_license_date']);

/**
 * Dò nhóm cột vòng trên dòng tiêu đề: [{ key: 1..n | 'main', cols: { field: colNo } }].
 * Sau nhóm NHD chính, hoặc gặp lại số vòng đã có, thì không nhận nhóm mới: sổ 2026 có thêm
 * khối cột dựng Giấy giới thiệu ("Khoa thực hành 11/22", "Từ ngày 11"…) ở cuối, không phải vòng.
 */
const findRotationGroups = (headerRow) => {
	const groups = [];
	let current = null;
	let closed = false;
	headerRow.eachCell({ includeEmpty: false }, (cell, col) => {
		if (closed && !current) return;
		const h = norm(cellText(cell));
		const start = h.match(/^khoa thuc hanh (\d+)$/);
		if (start) {
			const key = Number(start[1]);
			if (closed || groups.some((g) => g.key === key)) {
				closed = true;
				current = null;
				return;
			}
			current = { key, cols: { department: col } };
			groups.push(current);
			return;
		}
		if (h.startsWith('nguoi huong dan chinh')) {
			current = { key: 'main', cols: { mentor_name: col } };
			groups.push(current);
			closed = true;
			return;
		}
		if (!current) return;
		const base = h.replace(/\s+(\d+|chinh)$/, '');
		if (COMPUTED_IN_GROUP.test(base)) return;
		const hit = ROTATION_COLUMNS.find(([, test]) => test(base));
		if (hit && current.cols[hit[0]] == null) current.cols[hit[0]] = col;
		else if (!hit && !/^(th\d+|ghi chu|da hoan thanh|nghi hoc)$/.test(h)) current = null; // hết nhóm
	});
	return groups;
};

/**
 * Chương trình GPHN suy từ trình độ + lĩnh vực + hình thức hành nghề (mã trong danh
 * mục 1.xlsx). "… về Hồi sức cấp cứu" là chương trình *_2.
 */
const inferProgramCode = ({
	qualification,
	professional_field,
	practice_form,
	suffix,
	total_duration,
}) => {
	const form = norm(practice_form);
	const text = norm(`${qualification ?? ''} ${professional_field ?? ''}`);
	// Dòng mới không ghi hình thức hành nghề: thực hành ≤ 3 tháng là chương trình "về HSCC"
	const total = parseDuration(total_duration);
	const hscc = form
		? /hoi suc cap cuu/.test(form)
		: !!total && toDays(total.value, total.unit) <= 92;
	const pick = (base) => `${base}_${hscc ? 2 : 1}`;
	if (/dinh duong|sinh duong/.test(text)) return 'GPHN_DD_1';
	if (/xet nghiem/.test(text)) return pick('GPHN_KTVXN');
	if (/hinh anh/.test(text)) return pick('GPHN_KTVXQ');
	if (/khuc xa/.test(text)) return pick('GPHN_KTVNK');
	if (/ky thuat/.test(text) && /phuc hoi chuc nang/.test(text)) return pick('GPHN_KTVPHCN');
	if (/ho sinh|phu san/.test(text)) return pick('GPHN_HS');
	if (/dieu duong/.test(text)) return pick('GPHN_DTH');
	if (/y si/.test(text)) return /y hoc co truyen/.test(text) ? 'GPHN_YS_2' : 'GPHN_YS_1';
	if (/bac si/.test(text) || norm(suffix) === 'bs') {
		if (hscc) return 'GPHN_BS_2';
		if (/rang ham mat/.test(text)) return 'GPHN_BS_5';
		if (/y hoc co truyen/.test(text)) return 'GPHN_BS_4';
		if (/chuyen khoa/.test(`${text} ${form}`)) return 'GPHN_BS_3';
		return 'GPHN_BS_1';
	}
	const bySuffix = { dth: 'GPHN_DTH', hs: 'GPHN_HS' }[norm(suffix)];
	return bySuffix ? pick(bySuffix) : null;
};

const isYes = (v) => !!norm(v) && !['khong', '0', 'k', 'no'].includes(norm(v));

/**
 * Tiến độ từ cột "đã hoàn thành" (+ "nghỉ học" nếu có). Sổ cũ đánh "x"; sổ 2026 ghi chữ tự do:
 *  - "Xong", "Thực hành xong rồi nhưng chưa ký GXN" ⇒ hoàn thành;
 *  - "Nghỉ", "Nghỉ học 25/3", "HĐ BV đã nghỉ việc…", "K làm GXN", "K cấp GXN…", "Không xác nhận…"
 *    ⇒ nghỉ (không cấp giấy xác nhận), lý do = nguyên văn ô;
 *  - còn lại ("Chuyển cổng ngày …", "Bảo lưu đang học tiếp", "Đang đợi làm hồ sơ") ⇒ không đánh
 *    dấu (hồ sơ mới: đang học; hồ sơ cũ: giữ trạng thái).
 * @returns {{ completed: boolean, dropped: boolean, reason: string | null }}
 */
const parseProgress = (completedText, droppedText) => {
	const c = norm(completedText);
	if (isYes(droppedText))
		return { completed: false, dropped: true, reason: c && !isYes(c) ? completedText : null };
	if (!c) return { completed: false, dropped: false, reason: null };
	if (/\bnghi\b/.test(c) || /^(k|khong)\b.*\b(gxn|xac nhan|giay)\b/.test(c))
		return { completed: false, dropped: true, reason: completedText };
	if (['x', 'co', '1', 'yes', 'ok', 'roi'].includes(c) || /\b(xong|hoan thanh)\b/.test(c))
		return { completed: true, dropped: false, reason: null };
	return { completed: false, dropped: false, reason: null };
};

// Cột đủ để nhận ra danh sách học viên thực hành khi file không có cột "Mã thực hành"
const LIST_COLUMNS = [
	'qualification',
	'professional_field',
	'practice_form',
	'total_duration',
	'start_date',
	'program_raw',
];

const parseBook = async (buffer) => {
	const workbook = await loadWorkbook(buffer);
	// Ưu tiên bảng có "Mã thực hành"; không có thì nhận danh sách học viên có ít nhất 1 cột riêng
	// của hồ sơ thực hành (tránh đọc nhầm một bảng tên bất kỳ)
	const header =
		findHeader(workbook, RECORD_MATCHERS, (c) => !!(c.practice_code && c.full_name)) ??
		findHeader(
			workbook,
			RECORD_MATCHERS,
			(c) => !!(c.full_name && LIST_COLUMNS.some((f) => c[f] != null)),
		);
	if (!header)
		throw badRequest(
			'Không thấy dòng tiêu đề (cần cột "Họ và tên" cùng "Mã thực hành" hoặc "Trình độ chuyên môn" / "Ngày bắt đầu").',
		);
	const { ws, headerRow, cols } = header;
	const groups = findRotationGroups(ws.getRow(headerRow));

	const text = (row, col) => (col ? cellText(row.getCell(col)) : '');
	const records = [];
	for (let r = headerRow + 1; r <= (ws.rowCount || headerRow); r++) {
		const row = ws.getRow(r);
		const code = text(row, cols.practice_code).replace(/\s+/g, '');
		if (!text(row, cols.full_name)) continue; // mã trống: hồ sơ mới, mã tự sinh khi xếp vòng
		const readGroup = (g) => {
			const o = {};
			for (const [field, col] of Object.entries(g.cols))
				o[field] = DATE_FIELDS.has(field)
					? parseDateCell(row.getCell(col))
					: text(row, col) || null;
			return o;
		};
		const rotations = groups
			.filter((g) => g.key !== 'main')
			.map(readGroup)
			.filter((x) => x.department || x.start_date || x.mentor_name);
		const main = groups.find((g) => g.key === 'main');
		records.push({
			row: r,
			practice_code: code,
			full_name: text(row, cols.full_name),
			suffix: code.split('.').slice(1).join('.').trim(),
			qualification: text(row, cols.qualification) || null,
			professional_field: text(row, cols.professional_field) || null,
			practice_form: text(row, cols.practice_form) || null,
			total_duration: text(row, cols.total_duration) || null,
			start_date: cols.start_date ? parseDateCell(row.getCell(cols.start_date)) : null,
			end_date: cols.end_date ? parseDateCell(row.getCell(cols.end_date)) : null,
			practice_location: text(row, cols.practice_location) || null,
			sending_unit: canonicalSendingUnit(text(row, cols.sending_unit ?? cols.note)),
			program_raw: text(row, cols.program_raw) || null,
			staff_number: text(row, cols.staff_number) || null,
			vehicle_plate: text(row, cols.vehicle_plate) || null,
			...(({ completed, dropped, reason }) => ({
				completed,
				dropped,
				progress_reason: reason,
			}))(parseProgress(text(row, cols.completed), text(row, cols.dropped))),
			rotations,
			main_mentor: main ? readGroup(main) : null,
		});
	}
	if (!records.length) throw badRequest('File không có hồ sơ nào (cột "Họ và tên" trống).');
	return records;
};

const loadLookups = async (courseId) => {
	const pool = await getPool();
	const q = (s) => pool.request().input('course_id', sql.VarChar(20), courseId).query(s);
	const [
		course,
		depts,
		programs,
		links,
		users,
		enrollments,
		rounds,
		ownEnrollments,
		staffTrainees,
	] = await Promise.all([
		q(
			'SELECT id, name, is_rolling, training_type_id, closed_at FROM courses WHERE id = @course_id',
		),
		q('SELECT id, name FROM departments'),
		q("SELECT id, code, name FROM training_programs WHERE LEFT(code, 5) = 'GPHN_'"),
		q('SELECT program_id FROM course_programs WHERE course_id = @course_id AND class_no = 1'),
		q(
			'SELECT id, staff_number, full_name FROM users WHERE staff_number IS NOT NULL ORDER BY is_active DESC',
		),
		q(
			'SELECT id, course_id, trainee_id, practice_code FROM course_enrollments WHERE practice_code IS NOT NULL',
		),
		q(`SELECT lp.program_id, pl.id AS lesson_id, pl.title, ld.department_id
       FROM lesson_programs lp JOIN program_lessons pl ON pl.id = lp.lesson_id
       LEFT JOIN lesson_departments ld ON ld.lesson_id = pl.id
       WHERE pl.lesson_kind = 'rotation'`),
		q(`SELECT e.id, e.trainee_id, e.program_id, e.practice_code,
              EXISTS (SELECT 1 FROM enrollment_rotations r WHERE r.enrollment_id = e.id) AS has_rotations
       FROM course_enrollments e WHERE e.course_id = @course_id ORDER BY e.id`),
		q(
			'SELECT id, national_id, staff_user_id FROM trainees WHERE staff_user_id IS NOT NULL AND hidden_at IS NULL',
		),
	]);
	if (!course.recordset[0]) throw httpError(404, 'Khóa học không tồn tại.');
	const userByStaffNo = new Map();
	for (const u of users.recordset)
		if (!userByStaffNo.has(u.staff_number)) userByStaffNo.set(u.staff_number, u);
	// (chương trình, khoa) → vòng của chương trình có khoa đó
	const roundByProgramDept = new Map();
	for (const x of rounds.recordset)
		if (x.department_id && !roundByProgramDept.has(`${x.program_id}|${x.department_id}`))
			roundByProgramDept.set(`${x.program_id}|${x.department_id}`, {
				lesson_id: x.lesson_id,
				title: x.title,
			});
	const enrollmentsByTrainee = new Map();
	for (const e of ownEnrollments.recordset)
		enrollmentsByTrainee.set(e.trainee_id, [...(enrollmentsByTrainee.get(e.trainee_id) ?? []), e]);
	return {
		course: course.recordset[0],
		enrollmentsByTrainee,
		traineeByStaffUser: new Map(staffTrainees.recordset.map((t) => [t.staff_user_id, t])),
		matchDept: createDepartmentMatcher(depts.recordset),
		programByCode: new Map(programs.recordset.map((p) => [p.code, p])),
		linkedPrograms: new Set(links.recordset.map((l) => l.program_id)),
		userByStaffNo,
		enrollmentByCode: new Map(enrollments.recordset.map((e) => [e.practice_code, e])),
		roundByProgramDept,
	};
};

// Gom cảnh báo trùng nội dung: "… (dòng 3, 7, 12)"
const collector = () => {
	const map = new Map();
	return {
		add: (msg, row) => map.set(msg, [...(map.get(msg) ?? []), row]),
		list: () =>
			[...map].map(([msg, rows]) =>
				rows.length > 8
					? `${msg} (${rows.length} dòng: ${rows.slice(0, 8).join(', ')}…)`
					: `${msg} (dòng ${rows.join(', ')})`,
			),
	};
};

/**
 * Học viên nội viện: nhân sự theo "Mã NV" (phải cùng họ tên). Hồ sơ học viên đã gắn nhân sự đó mà
 * dòng chưa khớp được theo CCCD ⇒ dùng luôn hồ sơ đó (gán vào t), không tạo hồ sơ trùng.
 * @returns {string | null} id tài khoản nhân viên cần gắn vào hồ sơ học viên sau khi ghi
 */
const resolveStaff = (rec, t, lookups, warn) => {
	if (!rec.staff_number || !t) return null;
	const staffNo = parseStaffNumber(rec.staff_number);
	const user = staffNo == null ? null : lookups.userByStaffNo.get(staffNo);
	// Không in họ tên của mã NV (H091) — xem trước không thành công cụ tra mã → tên
	if (!user || norm(user.full_name) !== norm(rec.full_name)) {
		warn.add(
			user
				? `Mã NV ${staffNo} không khớp họ tên học viên — không gắn tài khoản nhân viên`
				: `Không có nhân viên mã ${rec.staff_number} — không gắn tài khoản nhân viên`,
			rec.row,
		);
		return null;
	}
	const own = lookups.traineeByStaffUser?.get(user.id);
	if (!own) return user.id;
	if (own.id === t.trainee_id) return null; // đã gắn từ trước
	if (t.trainee_id || (t.national_id && own.national_id && t.national_id !== own.national_id)) {
		warn.add(
			`Mã NV ${staffNo} đã gắn với hồ sơ học viên khác (${own.id}) — không gắn, kiểm tra lại CCCD`,
			rec.row,
		);
		return null;
	}
	t.trainee_id = own.id;
	if (t.action === 'new') t.action = 'update';
	return null;
};

/**
 * Hồ sơ sẵn có trong đợt của dòng KHÔNG ghi mã thực hành: cùng chương trình ⇒ hồ sơ đó. Dòng chỉ
 * có thông tin cá nhân (không nói gì về việc thực hành) hoặc không rõ chương trình mà người này
 * đã có hồ sơ ⇒ bổ sung cho hồ sơ duy nhất; nhiều hồ sơ thì không đoán.
 * @returns {{ enrollment?: any, ambiguous?: boolean, other?: boolean }}
 */
const findOwnEnrollment = (rec, t, program, lookups) => {
	const own = (t?.trainee_id && lookups.enrollmentsByTrainee?.get(t.trainee_id)) || [];
	if (rec.practice_code || !own.length) return {};
	const says =
		rec.program_raw ||
		rec.practice_form ||
		rec.professional_field ||
		rec.total_duration ||
		rec.start_date ||
		rec.rotations.length;
	const same = own.find((e) => program && e.program_id === program.id);
	if (same) return { enrollment: same };
	if (says && program) return { other: true };
	return own.length === 1 ? { enrollment: own[0] } : { ambiguous: true };
};

// Học viên MỚI thiếu các ô này thì chưa in được giấy tờ / chưa cấp được tài khoản — báo ở xem trước
const REQUIRED_INFO = {
	national_id: 'CCCD',
	dob: 'ngày sinh',
	gender: 'giới tính',
	phone: 'điện thoại',
	permanent_address: 'hộ khẩu',
	qualification: 'trình độ',
	graduated_school: 'trường đào tạo',
};

const buildPreview = (records, traineePreview, lookups) => {
	const warn = collector();
	const traineeByRow = new Map(traineePreview.map((t) => [t.row, t]));
	const seenCodes = new Set();
	/** @type {Map<string, { row: number, code: string }>} */
	const seenPersonProgram = new Map();
	const items = records.map((rec) => {
		const t = traineeByRow.get(rec.row);
		const linkStaffUserId = resolveStaff(rec, t, lookups, warn);
		const named = rec.program_raw
			? matchProgram(rec.program_raw, [...lookups.programByCode.values()])
			: null;
		if (rec.program_raw && !named)
			warn.add(
				`Không có chương trình GPHN "${rec.program_raw}" — suy theo trình độ chuyên môn`,
				rec.row,
			);
		const inferred = named?.code ?? inferProgramCode(rec);
		const own = findOwnEnrollment(
			rec,
			t,
			inferred ? lookups.programByCode.get(inferred) : null,
			lookups,
		);
		if (own.ambiguous)
			warn.add(
				'Học viên có nhiều hồ sơ trong đợt — bỏ qua, ghi thêm Mã thực hành để biết hồ sơ nào',
				rec.row,
			);
		if (own.other)
			warn.add('Học viên đã có hồ sơ chương trình khác trong đợt — sẽ thêm hồ sơ mới', rec.row);
		// Bổ sung cho hồ sơ sẵn có ⇒ giữ chương trình của hồ sơ, không đổi theo suy đoán
		const ownProgram = own.enrollment
			? [...lookups.programByCode.values()].find((p) => p.id === own.enrollment.program_id)
			: null;
		const code = ownProgram?.code ?? inferred;
		const program = code ? lookups.programByCode.get(code) : null;
		if (!code) warn.add('Không suy ra được chương trình — để trống', rec.row);
		else if (!program)
			warn.add(
				`Chưa có chương trình ${code} trong danh mục (nhập danh mục 1.xlsx trước) — để trống`,
				rec.row,
			);
		const existing = rec.practice_code
			? lookups.enrollmentByCode.get(rec.practice_code)
			: own.enrollment && { course_id: lookups.course.id, ...own.enrollment };
		if (!rec.practice_code && !linkStaffUserId && t && !t.national_id && !t.trainee_id)
			warn.add('Thiếu CCCD — nhập lại file lần nữa sẽ tạo trùng học viên', rec.row);
		if (existing && existing.course_id !== lookups.course.id)
			warn.add('Mã thực hành đã thuộc khóa khác — bỏ qua hồ sơ', rec.row);
		// Mã thực hành của ghi danh đã có chủ: CCCD của dòng phải trỏ đúng học viên đó, nếu không
		// import sẽ chuyển ghi danh (kèm chứng chỉ, điểm) sang người khác ⇒ bỏ qua hồ sơ
		const ownerMismatch =
			!!existing &&
			existing.course_id === lookups.course.id &&
			(!t?.trainee_id || t.trainee_id !== existing.trainee_id);
		if (ownerMismatch)
			warn.add('Mã thực hành thuộc học viên khác (CCCD không khớp) — bỏ qua hồ sơ', rec.row);
		if (rec.practice_code && seenCodes.has(rec.practice_code))
			warn.add('Mã thực hành lặp lại trong file — bỏ qua dòng sau', rec.row);
		if (rec.practice_code) seenCodes.add(rec.practice_code);
		// 1 khóa chỉ có 1 hồ sơ / học viên / chương trình: 2 dòng cùng CCCD + chương trình (thực
		// hành lại, nhập trùng với mã khác) ⇒ dòng sau ghi đè mã, ngày, tiến độ của hồ sơ dòng trước
		// và vòng của 2 dòng gộp chung — báo để kiểm tra tay
		const personKey = t?.national_id || t?.trainee_id;
		if (personKey && program) {
			const key = `${personKey}|${program.id}`;
			const first = seenPersonProgram.get(key);
			if (first)
				warn.add(
					`Cùng học viên, cùng chương trình với dòng ${first.row} (${first.code || 'chưa có mã'}) — dòng sau ghi đè hồ sơ của dòng trước, kiểm tra lại`,
					rec.row,
				);
			else seenPersonProgram.set(key, { row: rec.row, code: rec.practice_code });
		}

		const mentorOf = (g) => {
			if (!g?.mentor_name) return null;
			const staffNo = parseInt(String(g.mentor_staff_no ?? '').replace(/\D+/g, ''), 10);
			const user = Number.isFinite(staffNo) ? lookups.userByStaffNo.get(staffNo) : null;
			let userId = null;
			if (g.mentor_staff_no && !user)
				warn.add(`Không thấy nhân sự MNV ${g.mentor_staff_no} — chỉ lưu tên NHD`, rec.row);
			else if (user && norm(user.full_name) !== norm(g.mentor_name))
				warn.add(
					// Không in lại họ tên của MNV (H091) — xem trước không thành công cụ tra MNV → tên
					`MNV ${staffNo} không khớp tên NHD "${g.mentor_name}" ghi trong sổ — không gắn tài khoản`,
					rec.row,
				);
			else if (user) userId = user.id;
			return { ...g, user_id: userId };
		};

		const rotations = rec.rotations.map((rot, i) => {
			const dept = rot.department ? lookups.matchDept(rot.department) : null;
			if (rot.department && !dept?.id)
				warn.add(
					dept?.ambiguous
						? `Khoa "${rot.department}" khớp nhiều khoa`
						: `Không khớp khoa "${rot.department}"`,
					rec.row,
				);
			let { start_date, end_date } = rot;
			if (start_date && end_date && end_date < start_date) {
				warn.add('Vòng có ngày kết thúc trước ngày bắt đầu — bỏ ngày', rec.row);
				start_date = end_date = null;
			}
			const round =
				dept?.id && program ? lookups.roundByProgramDept.get(`${program.id}|${dept.id}`) : null;
			// Trải thông tin NHD trước — các trường đã làm sạch bên dưới phải thắng
			return {
				...mentorOf(rot),
				seq: (i + 1) * 10,
				lesson_id: round?.lesson_id ?? null,
				round_title: round?.title ?? (rot.department ? `Khoa ${rot.department}` : null),
				department_id: dept?.id ?? null,
				department_name: dept?.name ?? rot.department,
				start_date,
				end_date,
				duration_text: rot.duration_text,
			};
		});
		if (!rotations.length && rec.practice_location)
			warn.add('Chỉ có địa điểm chung, chưa có lịch từng khoa', rec.row);

		return {
			row: rec.row,
			practice_code: rec.practice_code || existing?.practice_code || '',
			full_name: rec.full_name,
			trainee_action: t?.action ?? 'new',
			action: existing ? 'update' : 'new',
			skip:
				(existing && existing.course_id !== lookups.course.id) || ownerMismatch || !!own.ambiguous,
			link_staff_user_id: linkStaffUserId,
			has_rotations: !!own.enrollment?.has_rotations,
			missing:
				t && !t.trainee_id && t.action === 'new'
					? Object.keys(REQUIRED_INFO)
							.filter((f) => !t[f])
							.map((f) => REQUIRED_INFO[f])
					: [],
			owner_mismatch: ownerMismatch,
			enrollment_id: existing?.course_id === lookups.course.id ? existing.id : null,
			program_code: code,
			program_id: program?.id ?? null,
			record: rec,
			rotations,
			main_mentor: mentorOf(rec.main_mentor),
		};
	});
	// Bỏ dòng sau của mã lặp (dòng chưa có mã không tính)
	const firstRow = new Map();
	const keyOf = (it) => it.record.practice_code || `#${it.row}`;
	for (const it of items) if (!firstRow.has(keyOf(it))) firstRow.set(keyOf(it), it.row);
	for (const it of items) if (firstRow.get(keyOf(it)) !== it.row) it.skip = true;
	// Cảnh báo của phần thông tin cá nhân (ngày sinh / email sai dạng, không khớp khoa…)
	const skipped = new Set(items.filter((it) => it.skip).map((it) => it.row));
	for (const t of traineePreview)
		if (!skipped.has(t.row))
			for (const w of t.warnings ?? []) warn.add(w.replace(/\.$/, ''), t.row);
	return { items, warnings: warn.list() };
};

// Chỉ dòng MỚI (chưa có mã thực hành) mới tự xếp — hồ sơ cũ chỉ ghi địa điểm chung giữ nguyên, không bịa lịch.
// Hồ sơ đã có lịch, hoặc dòng không ghi ngày bắt đầu (chỉ bổ sung thông tin) ⇒ không đụng tới lịch.
const needsArrange = (it) =>
	!it.record.practice_code &&
	!it.rotations.length &&
	!it.has_rotations &&
	!!it.program_id &&
	(it.action === 'new' || !!it.record.start_date);

/**
 * Kết quả (xem trước lẫn nhập thật) lộ CCCD nào có hồ sơ / thuộc chủ ghi danh nào ⇒ controller
 * chỉ cho người có trainees:read_sensitive gọi (practiceController.importPracticeBook).
 * @param {number | string} courseId
 * @param {{ buffer: Buffer, dry_run: boolean, approve?: boolean }} opts
 *   approve: người nhập có courses:approve ⇒ ghi danh MỚI được duyệt luôn qua decideEnrollment
 *            (sau khi ghi xong); không thì để chờ duyệt.
 * @param {string} actorId
 */
const importBook = async (courseId, { buffer, dry_run, approve = false }, actorId) => {
	// require muộn — traineeImportService kéo theo traineeService (tránh vòng require qua module courses)
	const traineeImport = require('../trainees/traineeImportService');
	const records = await parseBook(buffer);
	const [{ rows: traineeRows }, lookups, traineeLookups] = await Promise.all([
		traineeImport.parseWorkbook(buffer),
		loadLookups(courseId),
		traineeImport.loadLookups(),
	]);
	if (courseKindOf(lookups.course) !== 'gphn')
		throw badRequest('Chỉ nhập được vào đợt thực hành cấp GPHN.');
	// Trigger CSDL cũng chặn, nhưng khi đó hồ sơ học viên đã ghi trước rồi mới lỗi từng dòng
	if (lookups.course.closed_at)
		throw badRequest('Đợt thực hành đã chốt sổ — mở lại sổ trước khi nhập.');
	const allTraineePreview = traineeImport.buildPreview(traineeRows, traineeLookups);
	// Hai lượt đọc phải cùng một bảng: lệch dòng thì hồ sơ thực hành gắn nhầm người
	const nameByRow = new Map(traineeRows.map((t) => [t.row, t.full_name]));
	if (records.some((r) => nameByRow.has(r.row) && nameByRow.get(r.row) !== r.full_name))
		throw badRequest('File có nhiều bảng học viên — chỉ để lại 1 trang tính cần nhập.');
	const { items, warnings } = buildPreview(records, allTraineePreview, lookups);
	const kept = items.filter((it) => !it.skip);
	// MỌI dòng bị bỏ (CCCD không khớp chủ ghi danh, mã thực hành lặp trong file, mã thuộc khóa
	// khác) thì cũng không ghi / sửa hồ sơ học viên của dòng đó — trước đây chỉ loại dòng sai chủ,
	// dòng bỏ vì lý do khác vẫn ghi đè thông tin học viên khớp CCCD
	const skippedRows = new Set(items.filter((it) => it.skip).map((it) => it.row));
	const traineePreview = allTraineePreview.filter((t) => !skippedRows.has(t.row));

	const programCounts = {};
	for (const it of kept)
		programCounts[it.program_code ?? '(chưa rõ)'] =
			(programCounts[it.program_code ?? '(chưa rõ)'] ?? 0) + 1;
	const summary = {
		records: kept.length,
		records_new: kept.filter((it) => it.action === 'new').length,
		records_update: kept.filter((it) => it.action === 'update').length,
		skipped: items.length - kept.length,
		trainees_new: traineePreview.filter((t) => t.action === 'new').length,
		trainees_update: traineePreview.filter((t) => t.action !== 'new').length,
		rotations: kept.reduce((s, it) => s + it.rotations.length, 0),
		mentors_linked: kept.reduce((s, it) => s + it.rotations.filter((r) => r.user_id).length, 0),
		programs: programCounts,
		// Hồ sơ chưa có khoa nào trong sổ ⇒ tự xếp vòng / khoa / NHD sau khi nhập
		auto_arrange: kept.filter(needsArrange).length,
		staff_linked: kept.filter((it) => it.link_staff_user_id).length,
	};
	const rows = kept.map((it) => ({
		row: it.row,
		practice_code: it.practice_code,
		full_name: it.full_name,
		action: it.action,
		trainee_action: it.trainee_action,
		program_code: it.program_code,
		program_found: !!it.program_id,
		rotations: it.rotations.length,
		auto: needsArrange(it),
		missing: it.missing,
		departments: it.rotations
			.map((r) => r.department_name)
			.filter(Boolean)
			.join(', '),
	}));
	if (dry_run) {
		const newCount = summary.records_new;
		const notes =
			!approve && newCount
				? [
						`Bạn chưa có quyền duyệt ghi danh — ${newCount} hồ sơ mới sẽ ở trạng thái chờ duyệt (chưa tự xếp vòng cho tới khi được duyệt).`,
					]
				: [];
		const ruleErrors = await traineeImport.previewRuleErrors(traineePreview);
		return {
			dry_run: true,
			summary,
			rows,
			warnings: [...notes, ...ruleErrors.map((e) => `Dòng ${e.row}: ${e.message}`), ...warnings],
		};
	}

	const pool = await getPool();
	const {
		inserted,
		updated,
		idByRow,
		failed: traineeFailed,
	} = await traineeImport.writeTrainees(traineePreview, actorId);
	const traineeFailedRows = new Set(traineeFailed.map((f) => f.row));
	// Gắn chương trình dùng trong sổ vào khóa (course_programs) nếu chưa có
	const programIds = [...new Set(kept.map((it) => it.program_id).filter(Boolean))].filter(
		(id) => !lookups.linkedPrograms.has(id),
	);
	for (const programId of programIds)
		await withTransaction((tx) =>
			programClassService.insertCourseProgram(tx, { courseId, programId, actorId }),
		);

	const failed = [];
	let written = 0;
	let pending = 0;
	const toArrange = [];
	const enrollmentService = require('./courseEnrollmentService');
	for (const it of kept) {
		// Hồ sơ học viên của dòng chưa lưu được ⇒ không ghi hồ sơ thực hành (đã báo ở cảnh báo)
		if (traineeFailedRows.has(it.row)) continue;
		try {
			const { id, created } = await writeRecord(pool, it, idByRow.get(it.row), courseId, actorId);
			written++;
			if (it.link_staff_user_id) {
				// Lỗi gắn tài khoản không làm hỏng hồ sơ vừa ghi — chỉ báo lại
				const link = await fillMissingProfile(idByRow.get(it.row), {}, actorId, {
					linkStaffUserId: it.link_staff_user_id,
				}).catch((err) => ({ linkNote: err.message }));
				if (link.linkNote) failed.push(`Dòng ${it.row} (${it.full_name}): ${link.linkNote}`);
			}
			// Ghi danh mới tạo ở 'pending'; duyệt (nếu được) sau khi đã commit, qua decideEnrollment
			// để chạy đủ chốt chặn (khóa đã hủy, học viên là giảng viên của khóa).
			let approved = !created;
			if (created && approve) {
				try {
					const r = await enrollmentService.decideEnrollment(id, 'approved', actorId, null, {
						notify: false,
					});
					approved = r.status === 'approved';
				} catch (err) {
					failed.push(
						`Dòng ${it.row} (${it.full_name}): đã ghi hồ sơ nhưng chưa duyệt được — ${err.message}`,
					);
				}
			}
			if (!approved) pending++;
			// Chỉ hồ sơ đã duyệt mới tự xếp được (practiceAutoService chặn hồ sơ chưa duyệt)
			if (approved && needsArrange(it)) toArrange.push({ id, it });
		} catch (err) {
			const dup = isUniqueViolation(err);
			failed.push(
				`Dòng ${it.row} (${it.practice_code}): ${dup ? 'học viên đã có hồ sơ cùng chương trình trong khóa' : err.message}`,
			);
		}
	}
	await addToCatalogs(
		pool,
		kept.map((it) => it.record),
		actorId,
	);
	// Chương trình chưa có vòng ⇒ rút mẫu từ các hồ sơ vừa nhập; rồi tự xếp hồ sơ chưa có khoa
	const practiceAuto = require('./practiceAutoService');
	const templates = await practiceAuto.buildTemplates(
		kept.map((it) => it.program_id),
		actorId,
	);
	let arranged = 0;
	for (const { id, it } of toArrange) {
		try {
			await practiceAuto.arrangeOne(id, { startDate: it.record.start_date }, actorId);
			arranged++;
		} catch (err) {
			// 409: nhập lại sổ, hồ sơ đã được xếp lần trước ⇒ giữ nguyên
			if (err.statusCode !== 409)
				failed.push(`Dòng ${it.row} (${it.full_name}): chưa tự xếp được — ${err.message}`);
		}
	}
	broadcast('update', { entity: 'course_enrollment' });
	broadcast('update', { entity: 'trainee' });
	return {
		dry_run: false,
		summary,
		written,
		// Ghi danh mới còn chờ duyệt (người nhập không có quyền duyệt / duyệt lỗi)
		pending,
		trainees_inserted: inserted,
		trainees_updated: updated,
		programs_linked: programIds.length,
		templates,
		arranged,
		warnings: [...traineeImport.failedWarnings(traineeFailed), ...failed, ...warnings],
	};
};

// ─── File mẫu ────────────────────────────────────────────────────────────────
// Bản rút gọn của sổ (sổ đầy đủ: nút Xuất sổ): đủ thông tin như form đăng ký thực hành + 1 nhóm
// "Khoa thực hành 1" (cần thêm vòng thì chép nhóm cột, đổi số). Tên cột khớp RECORD_MATCHERS /
// ROTATION_COLUMNS và cột của traineeImportService.
const TEMPLATE_COLUMNS = [
	{ key: 'stt', header: 'TT', width: 5 },
	{ key: 'practice_code', header: 'Mã thực hành', width: 16 },
	{ key: 'full_name', header: 'Họ và tên', width: 24 },
	{ key: 'gender', header: 'Giới tính', width: 9 },
	{ key: 'dob', header: 'Ngày sinh', width: 12 },
	{ key: 'birth_province', header: 'Nơi sinh', width: 14 },
	{ key: 'national_id', header: 'CMT/CCCD', width: 15 },
	{ key: 'id_date', header: 'Ngày cấp', width: 12 },
	{ key: 'id_place', header: 'Nơi cấp', width: 16 },
	{ key: 'permanent_address', header: 'Hộ khẩu thường trú', width: 26 },
	{ key: 'address', header: 'Địa chỉ liên hệ', width: 26 },
	{ key: 'phone', header: 'Điện thoại', width: 13 },
	{ key: 'email', header: 'Email', width: 24 },
	{ key: 'qualification', header: 'Trình độ chuyên môn', width: 20 },
	{ key: 'school', header: 'Trường đào tạo', width: 24 },
	{ key: 'graduated_year', header: 'Năm tốt nghiệp', width: 10 },
	{ key: 'graduated_date', header: 'Ngày tốt nghiệp', width: 12 },
	{ key: 'degree_date', header: 'Ngày cấp bằng', width: 12 },
	{ key: 'source', header: 'Nội viện / Ngoại viện', width: 13 },
	{ key: 'staff_number', header: 'Mã NV', width: 9 },
	{ key: 'department', header: 'Khoa/phòng công tác', width: 22 },
	{ key: 'sending_unit', header: 'Đơn vị cử đi', width: 24 },
	{ key: 'vehicle_plate', header: 'Biển số xe', width: 13 },
	{ key: 'program', header: 'Chương trình', width: 30 },
	{ key: 'professional_field', header: 'Lĩnh vực chuyên môn', width: 22 },
	{ key: 'practice_form', header: 'Hình thức hành nghề', width: 26 },
	{ key: 'total_duration', header: 'Tổng thời gian thực hành', width: 12 },
	{ key: 'start_date', header: 'Ngày bắt đầu', width: 12 },
	{ key: 'end_date', header: 'Ngày kết thúc', width: 12 },
	{ key: 'location', header: 'Địa điểm thực hành', width: 20 },
	{ key: 'notes', header: 'Ghi chú', width: 20 },
	{ key: 'dept1', header: 'Khoa thực hành 1', width: 22 },
	{ key: 'dept1_start', header: 'Thời gian bắt đầu khoa 1', width: 12 },
	{ key: 'dept1_end', header: 'Thời gian kết thúc khoa 1', width: 12 },
	{ key: 'mentor1', header: 'Người hướng dẫn 1', width: 22 },
	{ key: 'mentor1_no', header: 'MNV 1', width: 9 },
];
const TEXT_COLUMNS = [
	'national_id',
	'phone',
	'staff_number',
	'dob',
	'id_date',
	'graduated_date',
	'degree_date',
	'start_date',
	'end_date',
	'dept1_start',
	'dept1_end',
];

const templateWorkbook = async () => {
	const pool = await getPool();
	const names = (table) =>
		pool
			.request()
			.query(`SELECT name FROM ${table} ORDER BY name`)
			.then((r) => r.recordset.map((x) => x.name));
	const [fields, forms, units, depts, programs] = await Promise.all([
		names('professional_fields'),
		names('practice_forms'),
		names('sending_units'),
		names('departments'),
		pool
			.request()
			.query("SELECT code, name FROM training_programs WHERE LEFT(code, 5) = 'GPHN_' ORDER BY code")
			.then((x) => x.recordset.map((p) => `${p.code} — ${p.name}`)),
	]);
	const wb = new ExcelJS.Workbook();
	const ws = xl.buildSheet(wb, {
		sheetName: 'Học viên thực hành',
		title: 'MẪU NHẬP HỌC VIÊN THỰC HÀNH GPHN',
		subtitle:
			'Bắt buộc: Họ và tên; nên có CCCD để không tạo trùng học viên. Học viên mới: để trống Mã thực hành và các cột khoa — hệ thống tự sinh mã, xếp khoa và người hướng dẫn. Học viên đã có: ô trống giữ nguyên dữ liệu cũ. Ngày ghi dd/mm/yyyy.',
		columns: TEMPLATE_COLUMNS,
	});
	for (const key of TEXT_COLUMNS) ws.getColumn(key).numFmt = '@';
	const range = (sheet, header, values) => {
		const r = xl.addLookupSheet(wb, sheet, header, values);
		return r && { range: r, freeText: true };
	};
	const deptRange = range('DM_Khoa', 'Khoa/phòng', depts);
	xl.addDropdowns(ws, TEMPLATE_COLUMNS, {
		gender: ['Nam', 'Nữ'],
		source: ['Nội viện', 'Ngoại viện'],
		department: deptRange,
		sending_unit: range('DM_DonVi', 'Đơn vị cử đi', units),
		program: range('DM_ChuongTrinh', 'Chương trình', programs),
		professional_field: range('DM_LinhVuc', 'Lĩnh vực chuyên môn', fields),
		practice_form: range('DM_HinhThuc', 'Hình thức hành nghề', forms),
		// Danh sách lấy từ trang ẩn: "1,5 tháng" có dấu phẩy nên không ghi thẳng vào ô chọn được
		total_duration: range('DM_ThoiGian', 'Thời gian thực hành', PRACTICE_DURATIONS),
		dept1: deptRange,
	});
	return wb;
};

module.exports = {
	importBook,
	templateWorkbook,
	parseBook,
	buildPreview,
	inferProgramCode,
	parseProgress,
};
