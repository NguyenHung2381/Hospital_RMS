// enrollmentExportService.js — đọc dữ liệu cho xuất danh sách học viên của khóa ra Excel.
const { getPool, sql, boolExpr } = require('../../../config/db');
const { STATUSES } = require('./exports/courseEnrollmentWorkbook');
const { APPLIES_SQL, CLASS_JOIN_SQL, CLASS_NO_SQL } = require('./programClassService');
const { INTERNAL_TRAINEE_SQL } = require('../trainees/traineeInternal');
const formCustomValueService = require('../../forms/formCustomValueService');
const formConfigService = require('../../forms/formConfigService');
const logger = require('../../../config/logger');

// Thời gian học của hồ sơ `e` (giống cột Bắt đầu / Kết thúc học ở tab Học viên của khóa):
// lịch riêng của hồ sơ (GPHN) → ngày học của lớp → ngày khóa. Khóa mở liên tục chưa xếp lịch,
// hoặc chương trình xét lớp mà lớp chưa đặt ngày / chưa biết lớp nào ⇒ NULL (không mượn ngày khóa).
// `cp` = lớp của hồ sơ, chỉ JOIN khi biết lớp: đã duyệt, hoặc chương trình chỉ có 1 lớp.
const STUDY_DATE_SQL = (col) => `CASE
      WHEN e.start_date IS NOT NULL OR e.end_date IS NOT NULL THEN e.${col}
      WHEN c.is_rolling = 'true' THEN NULL
      WHEN cp.start_date IS NOT NULL OR cp.end_date IS NOT NULL THEN cp.${col}
      WHEN ${APPLIES_SQL('c')} AND EXISTS (SELECT 1 FROM course_programs cp_l
             WHERE cp_l.course_id = e.course_id AND cp_l.program_id = e.program_id) THEN NULL
      ELSE c.${col} END`;

const DEFAULT_STATUSES = ['approved'];

// Chuẩn hóa tùy chọn xuất (thuần): mode hợp lệ, trạng thái hợp lệ (mặc định đã duyệt), mã chương trình duy nhất.
const normalizeOptions = (body = {}) => {
	const mode = body.mode === 'program' ? 'program' : 'course';
	const asList = (v) => (Array.isArray(v) ? v : []);
	const statuses = [...new Set(asList(body.statuses).map(String))].filter((s) =>
		STATUSES.includes(s),
	);
	const programIds = [...new Set(asList(body.program_ids).map(String).filter(Boolean))];
	return {
		mode,
		statuses: statuses.length ? statuses : DEFAULT_STATUSES,
		programIds,
	};
};

// Lọc theo trạng thái và (nếu có) chương trình. programIds rỗng = tất cả (kể cả học viên chưa xếp chương trình).
const filterRows = (rows, { statuses, programIds }) => {
	const st = new Set(statuses);
	const pg = new Set(programIds);
	return rows.filter(
		(r) => st.has(r.status) && (!pg.size || (r.program_id && pg.has(r.program_id))),
	);
};

// Chương trình của khóa theo thứ tự gắn vào khóa; programIds rỗng = tất cả.
const filterPrograms = (programs, programIds) => {
	if (!programIds.length) return programs;
	const pg = new Set(programIds);
	return programs.filter((p) => pg.has(p.id));
};

const loadPrograms = async (courseId) => {
	const pool = await getPool();
	const r = await pool.request().input('course_id', sql.VarChar(20), courseId).query(`
    SELECT tp.id, tp.code, tp.name
    FROM course_programs cp
    JOIN training_programs tp ON tp.id = cp.program_id
    WHERE cp.course_id = @course_id AND cp.class_no = 1
    ORDER BY cp.created_at, tp.name`);
	return r.recordset;
};

// Toàn bộ ghi danh của khóa kèm hồ sơ học viên (lọc trạng thái / chương trình làm ở JS).
const loadRows = async (courseId) => {
	const pool = await getPool();
	const r = await pool.request().input('course_id', sql.VarChar(20), courseId).query(`
    SELECT e.id, e.trainee_id, e.program_id, e.status, e.registered_at,
           t.full_name, t.dob, t.gender, t.national_id, t.phone, t.email,
           t.address, t.permanent_address,
           t.workplace, t.qualification, d.name AS department_name,
           -- Nội viện đăng nhập bằng tài khoản nhân viên (không cấp tài khoản học viên riêng)
           COALESCE(au.username, su.username) AS account_username,
           ${boolExpr(INTERNAL_TRAINEE_SQL('t'))} AS is_internal,
           tp.code AS program_code, tp.name AS program_name,
           ${CLASS_NO_SQL('e')} AS class_no,
           ${STUDY_DATE_SQL('start_date')} AS study_start,
           ${STUDY_DATE_SQL('end_date')} AS study_end
    FROM course_enrollments e
    JOIN courses c ON c.id = e.course_id
    JOIN trainees t ON t.id = e.trainee_id
    LEFT JOIN departments d ON d.id = t.department_id
    LEFT JOIN users au ON au.id = t.user_id
    LEFT JOIN users su ON su.id = t.staff_user_id
    LEFT JOIN training_programs tp ON tp.id = e.program_id
    LEFT JOIN course_programs cp ON ${CLASS_JOIN_SQL('cp', 'e')}
         AND (e.status = 'approved' OR NOT EXISTS (SELECT 1 FROM course_programs cp_m
              WHERE cp_m.course_id = e.course_id AND cp_m.program_id = e.program_id AND cp_m.class_no > 1))
    WHERE e.course_id = @course_id`);
	return r.recordset.map((x) => ({ ...x, is_internal: !!x.is_internal }));
};

/**
 * Gắn cho mỗi dòng ghi danh danh sách MỌI nội dung (chương trình) mà học viên đó đăng ký trong
 * khóa (trong các trạng thái đang xuất) — hàm thuần. Xuất theo chương trình vẫn thấy người đó
 * còn đăng ký nội dung nào khác. registered: [{ enrollment_id, program_id, program_code,
 * program_name, class_no, status }] theo thứ tự chương trình của khóa.
 */
const attachRegistered = (rows, programs) => {
	const order = new Map(programs.map((p, i) => [p.id, i]));
	const rank = (r) => (r.program_id ? (order.get(r.program_id) ?? order.size) : order.size + 1);
	const byTrainee = new Map();
	for (const r of rows) {
		if (!byTrainee.has(r.trainee_id)) byTrainee.set(r.trainee_id, []);
		byTrainee.get(r.trainee_id).push(r);
	}
	for (const list of byTrainee.values()) list.sort((a, b) => rank(a) - rank(b));
	return rows.map((r) => ({
		...r,
		registered: byTrainee.get(r.trainee_id).map((x) => ({
			enrollment_id: x.id,
			program_id: x.program_id,
			program_code: x.program_code,
			program_name: x.program_name,
			class_no: x.class_no,
			status: x.status,
		})),
	}));
};

/**
 * Trường tùy chỉnh của form đăng ký (Cấu hình form 'course_registration' — vd câu hỏi chọn
 * nhiều nội dung) đã nhập cho từng ghi danh: { fields: [{ key, label, type, options }],
 * values: Map(enrollment_id → data) }. Chỉ giữ trường có ít nhất 1 giá trị. Lỗi đọc cấu hình
 * (chưa migrate…) ⇒ bỏ qua các cột này, không làm hỏng việc xuất.
 */
const loadCustom = async (enrollmentIds) => {
	try {
		const [resolved, values] = await Promise.all([
			formConfigService.getResolved('course_registration', 'public'),
			formCustomValueService.getMany('course_registration', enrollmentIds),
		]);
		const has = (v) =>
			v !== null && v !== undefined && v !== '' && !(Array.isArray(v) && !v.length);
		const fields = (resolved.labels ?? []).filter((f) =>
			[...values.values()].some(
				(d) => has(d[f.key]) && !(f.type === 'checkbox' && d[f.key] === false),
			),
		);
		return { fields, values };
	} catch (err) {
		logger.warn(`[enrollment-export] bỏ qua trường tùy chỉnh đăng ký: ${err?.message ?? err}`);
		return { fields: [], values: new Map() };
	}
};

// → { mode, programs, rows, customFields } đưa thẳng cho buildCourseEnrollmentWorkbook.
const getExportData = async (courseId, body) => {
	const opts = normalizeOptions(body);
	const [programs, all] = await Promise.all([loadPrograms(courseId), loadRows(courseId)]);
	// Nội dung đăng ký: tính trên mọi chương trình (chỉ lọc trạng thái) rồi mới lọc chương trình
	const byStatus = filterRows(all, { ...opts, programIds: [] });
	const withRegistered = attachRegistered(byStatus, programs);
	const rows = filterRows(withRegistered, opts);
	const custom = await loadCustom(rows.map((r) => r.id));
	return {
		mode: opts.mode,
		programs: filterPrograms(programs, opts.programIds),
		rows: rows.map((r) => ({ ...r, custom: custom.values.get(String(r.id)) ?? {} })),
		customFields: custom.fields,
	};
};

module.exports = { normalizeOptions, filterRows, filterPrograms, attachRegistered, getExportData };
