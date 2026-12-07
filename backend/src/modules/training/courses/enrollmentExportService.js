// enrollmentExportService.js — đọc dữ liệu cho xuất danh sách học viên của khóa ra Excel.
const { getPool, sql, boolExpr } = require('../../../config/db');
const { STATUSES, fmtDate } = require('./exports/courseEnrollmentWorkbook');
const { COURSE_REGISTRATION_FORM } = require('../../forms/formRegistry.courseRegistration');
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
           -- Trường của form đăng ký (xem REG_FIELDS): hồ sơ học viên trước, thiếu thì bản khai
           t.ethnicity, t.national_id_issued_date, t.national_id_issued_place,
           t.graduated_school, t.graduated_year, t.degree_number, t.degree_registry_number,
           tt.name AS trainee_type_name, su.staff_number AS staff_user_number,
           cr.snapshot AS reg_snapshot, cr.staff_number AS reg_staff_number,
           cr.invoice_org_name, cr.invoice_org_address, cr.invoice_tax_code,
           cr.invoice_budget_code, cr.invoice_email,
           -- Nội viện đăng nhập bằng tài khoản nhân viên (không cấp tài khoản học viên riêng)
           -- (cả người nội viện cũ còn tài khoản học viên riêng ⇒ ưu tiên tài khoản nhân viên)
           CASE WHEN ${INTERNAL_TRAINEE_SQL('t')} THEN COALESCE(su.username, au.username)
                ELSE au.username END AS account_username,
           ${boolExpr(INTERNAL_TRAINEE_SQL('t'))} AS is_internal,
           tp.code AS program_code, tp.name AS program_name,
           ${CLASS_NO_SQL('e')} AS class_no,
           ${STUDY_DATE_SQL('start_date')} AS study_start,
           ${STUDY_DATE_SQL('end_date')} AS study_end
    FROM course_enrollments e
    JOIN courses c ON c.id = e.course_id
    JOIN trainees t ON t.id = e.trainee_id
    LEFT JOIN departments d ON d.id = t.department_id
    LEFT JOIN trainee_types tt ON tt.id = t.trainee_type_id
    LEFT JOIN course_registrations cr ON cr.enrollment_id = e.id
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
 * Trường có sẵn của form đăng ký (formRegistry.courseRegistration) mà các cột cố định của file
 * chưa có — trường TN, năm TN, số văn bằng, hóa đơn… Giá trị: hồ sơ học viên (`t`, đã được quản
 * trị sửa) trước, thiếu thì bản khai đăng ký (course_registrations.snapshot); `get` cho trường
 * đọc chỗ khác. sensitive ⇒ chỉ xuất khi người xuất được xem dữ liệu nhạy cảm (như cột CCCD).
 * header: tên cột cố định ("Ngày cấp" đứng riêng trong file thì mơ hồ); label rơi về khi cấu hình
 * form không có trường đó (trường đã bỏ khỏi form, còn trong bản khai cũ).
 */
const REG_FIELDS = [
	{ key: 'ethnicity', t: 'ethnicity', sensitive: true },
	{ key: 'hometown' },
	{
		key: 'national_id_issued_date',
		t: 'national_id_issued_date',
		date: true,
		sensitive: true,
		header: 'Ngày cấp CCCD',
	},
	{
		key: 'national_id_issued_place',
		t: 'national_id_issued_place',
		sensitive: true,
		header: 'Nơi cấp CCCD',
	},
	{ key: 'permanent_address', t: 'permanent_address' },
	{ key: 'graduated_school', t: 'graduated_school' },
	{ key: 'graduated_year', t: 'graduated_year' },
	{ key: 'graduated_major' },
	{ key: 'degree_number', t: 'degree_number' },
	{ key: 'degree_registry_number', t: 'degree_registry_number' },
	{ key: 'trainee_type_id', get: (r) => r.trainee_type_name },
	{
		key: 'staff_number',
		get: (r, s) => r.reg_staff_number ?? s.staff_number ?? r.staff_user_number,
	},
	{ key: 'work_specialty', label: 'Chuyên ngành công tác' },
	{ key: 'work_seniority', label: 'Thâm niên công tác' },
	...[
		'invoice_org_name',
		'invoice_org_address',
		'invoice_tax_code',
		'invoice_budget_code',
		'invoice_email',
	].map((key) => ({ key, get: (r) => r[key] })),
];

const isoDateRe = /^\d{4}-\d{2}-\d{2}/;
const regText = (f, v) => {
	if (v === null || v === undefined) return '';
	if (f.date && (v instanceof Date || isoDateRe.test(String(v))))
		return v instanceof Date ? fmtDate(v) : String(v).slice(0, 10).split('-').reverse().join('/');
	return String(v).trim();
};

const parseSnapshot = (text) => {
	if (!text) return {};
	try {
		const v = JSON.parse(text);
		return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
	} catch {
		return {};
	}
};

/**
 * Hàm thuần: gắn row.reg = { [key]: chữ trong ô } và trả các trường có ít nhất 1 giá trị
 * (người đăng ký khai mục nào thì file có cột mục đó), nhãn theo Cấu hình form nếu có.
 * resolvedFields: fields của formConfigService.getResolved (có thể rỗng).
 */
const attachRegFields = (rows, resolvedFields = {}) => {
	const out = rows.map((r) => {
		const s = parseSnapshot(r.reg_snapshot);
		const reg = {};
		for (const f of REG_FIELDS) {
			const raw = f.get ? f.get(r, s) : ((f.t ? r[f.t] : null) ?? s[f.key]);
			const text = regText(f, raw);
			if (text) reg[f.key] = text;
		}
		const { reg_snapshot: _drop, ...rest } = r;
		return { ...rest, reg };
	});
	const registryLabel = new Map(COURSE_REGISTRATION_FORM.fields.map((f) => [f.key, f.label]));
	const fields = REG_FIELDS.filter((f) => out.some((r) => r.reg[f.key])).map((f) => ({
		key: f.key,
		label: f.header || resolvedFields[f.key]?.label || registryLabel.get(f.key) || f.label || f.key,
		sensitive: !!f.sensitive,
	}));
	return { rows: out, fields };
};

const loadResolvedForm = async () => {
	try {
		return await formConfigService.getResolved('course_registration', 'public');
	} catch (err) {
		logger.warn(`[enrollment-export] không đọc được cấu hình form đăng ký: ${err?.message ?? err}`);
		return null;
	}
};

/**
 * Trường tùy chỉnh của form đăng ký (Cấu hình form 'course_registration' — vd câu hỏi chọn
 * nhiều nội dung) đã nhập cho từng ghi danh: { fields: [{ key, label, type, options }],
 * values: Map(enrollment_id → data) }. Chỉ giữ trường có ít nhất 1 giá trị. Lỗi đọc cấu hình
 * (chưa migrate…) ⇒ bỏ qua các cột này, không làm hỏng việc xuất.
 */
const loadCustom = async (enrollmentIds, resolved) => {
	try {
		if (!resolved) return { fields: [], values: new Map() };
		const values = await formCustomValueService.getMany('course_registration', enrollmentIds);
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

// → { mode, programs, rows, regFields, customFields } đưa thẳng cho buildCourseEnrollmentWorkbook.
const getExportData = async (courseId, body) => {
	const opts = normalizeOptions(body);
	const [programs, all] = await Promise.all([loadPrograms(courseId), loadRows(courseId)]);
	// Nội dung đăng ký: tính trên mọi chương trình (chỉ lọc trạng thái) rồi mới lọc chương trình
	const byStatus = filterRows(all, { ...opts, programIds: [] });
	const withRegistered = attachRegistered(byStatus, programs);
	const resolved = await loadResolvedForm();
	const reg = attachRegFields(filterRows(withRegistered, opts), resolved?.fields);
	const custom = await loadCustom(
		reg.rows.map((r) => r.id),
		resolved,
	);
	return {
		mode: opts.mode,
		programs: filterPrograms(programs, opts.programIds),
		rows: reg.rows.map((r) => ({ ...r, custom: custom.values.get(String(r.id)) ?? {} })),
		regFields: reg.fields,
		customFields: custom.fields,
	};
};

module.exports = {
	normalizeOptions,
	filterRows,
	filterPrograms,
	attachRegistered,
	attachRegFields,
	getExportData,
};
