/**
 * cmeCertificateRegisterService.js — sổ theo dõi cấp giấy chứng nhận cập nhật kiến thức y khoa
 * liên tục toàn bệnh viện (Thông tư 32/2023/TT-BYT Điều 9 khoản 4: lưu hồ sơ, sổ cấp giấy).
 * Gộp ba nguồn giấy do bệnh viện cấp:
 *   course  — giấy khóa đào tạo liên tục / chuyển giao kỹ thuật (certificates, CLASS_TYPES);
 *   seminar — số CME hội nghị / tập huấn (seminar_participants.cme_seq) và số đã thu hồi
 *             (seminar_cme_revocations);
 *   manual  — giấy cấp cho ghi nhận độc lập (cme_records.cert_no) và giấy đã thu hồi
 *             (cme_record_cert_revocations).
 * Giấy đã thu hồi vẫn nằm trong sổ (trạng thái "Đã thu hồi" + lý do) — số không cấp lại.
 */
const { getPool, sql } = require('../../config/db');
const { lazyRequire } = require('../../utils/lazyRequire');
const { CLASS_TYPES } = require('../../shared/classTypes');
const { dateKey } = require('../../utils/vnDate');

/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');

const TYPES_SQL = CLASS_TYPES.map((t) => `'${t}'`).join(', ');
const SOURCES = ['course', 'seminar', 'manual'];
const SOURCE_LABEL = {
	course: 'Khóa đào tạo',
	seminar: 'Hội nghị / tập huấn',
	manual: 'Ghi nhận độc lập',
};

// Giờ tín chỉ khóa học: cùng công thức certificatePrintService / courseCmeService
const COURSE_CREDITS = `COALESCE(tp.credit_hours,
  (COALESCE(tp.theory_hours, 0) + COALESCE(tp.practice_hours, 0))
  * COALESCE((SELECT conversion_value FROM cme_credit_categories WHERE id = 'DT_KHOAHOC'), 1))`;

const UNION_SQL = `
  SELECT 'course' AS source, cert.id AS ref_id, cert.cert_no, cert.issue_date,
         t.full_name COLLATE "vi-VN-x-icu" AS full_name, t.dob,
         COALESCE(NULLIF(TRIM(t.workplace), ''), d.name) COLLATE "vi-VN-x-icu" AS organization,
         (c.name || CASE WHEN tp.name IS NOT NULL AND tp.name <> c.name THEN ' — ' || tp.name ELSE '' END)
           COLLATE "vi-VN-x-icu" AS activity,
         CAST(${COURSE_CREDITS} AS DECIMAL(6, 2)) AS credits,
         CASE WHEN cert.status = 'revoked' THEN 'revoked' ELSE 'active' END AS status,
         CAST(cert.revoked_at AS DATE) AS revoked_at, cert.revoke_reason, c.id AS parent_id
  FROM certificates cert
  JOIN course_enrollments e ON e.id = cert.enrollment_id
  JOIN courses c ON c.id = e.course_id
  JOIN trainees t ON t.id = e.trainee_id
  LEFT JOIN departments d ON d.id = t.department_id
  LEFT JOIN course_programs cp ON cp.course_id = e.course_id AND cp.program_id = COALESCE(e.program_id,
    (SELECT CASE WHEN COUNT(DISTINCT program_id) = 1 THEN MIN(program_id) END
     FROM course_programs WHERE course_id = e.course_id))
    AND (cp.id = e.class_id OR (e.class_id IS NULL AND cp.class_no = 1))
  LEFT JOIN training_programs tp ON tp.id = COALESCE(e.program_id, cp.program_id)
  WHERE c.training_type_id IN (${TYPES_SQL})

  UNION ALL
  SELECT 'seminar', p.id, p.cme_certificate_no || '/' || p.cme_year, p.cme_issued_date,
         p.full_name, COALESCE(p.dob, u.date_of_birth), COALESCE(NULLIF(TRIM(p.organization), ''), d.name),
         s.title, CAST(p.cme_credits AS DECIMAL(6, 2)), 'active', NULL, NULL, s.id
  FROM seminar_participants p
  JOIN seminars s ON s.id = p.seminar_id
  LEFT JOIN users u ON u.id = p.user_id
  LEFT JOIN departments d ON d.id = u.department_id
  WHERE p.cme_seq IS NOT NULL

  UNION ALL
  SELECT 'seminar', CAST(r.id AS VARCHAR(24)), (CASE WHEN r.cme_seq < 10000 THEN RIGHT(CONCAT('0000', r.cme_seq), 4) ELSE CAST(r.cme_seq AS VARCHAR(10)) END) || '/' || r.cme_year,
         r.cme_issued_date, r.full_name, r.dob, r.organization, s.title, CAST(r.cme_credits AS DECIMAL(6, 2)),
         'revoked', CAST(r.revoked_at AS DATE), r.reason, r.seminar_id
  FROM seminar_cme_revocations r
  LEFT JOIN seminars s ON s.id = r.seminar_id

  UNION ALL
  SELECT 'manual', r.id, r.cert_no, r.cert_issued_date,
         u.full_name, u.date_of_birth, d.name, r.title, CAST(r.credits AS DECIMAL(6, 2)),
         'active', NULL, NULL, NULL
  FROM cme_records r
  JOIN users u ON u.id = r.user_id
  LEFT JOIN departments d ON d.id = u.department_id
  WHERE r.cert_no IS NOT NULL AND r.cert_revoked_at IS NULL

  UNION ALL
  SELECT 'manual', COALESCE(h.record_id, CAST(h.id AS VARCHAR(24))), h.cert_no, h.cert_issued_date,
         u.full_name, u.date_of_birth, d.name, h.title, CAST(h.credits AS DECIMAL(6, 2)),
         'revoked', CAST(h.revoked_at AS DATE), h.reason, NULL
  FROM cme_record_cert_revocations h
  LEFT JOIN users u ON u.id = h.user_id
  LEFT JOIN departments d ON d.id = u.department_id`;

/**
 * @param {{ year?: number|string|null, source?: string|null, status?: string|null, search?: string|null }} f
 */
const list = async (f = {}) => {
	const pool = await getPool();
	const year = Number(f.year) || null;
	const source = SOURCES.includes(String(f.source)) ? String(f.source) : null;
	const status = ['active', 'revoked'].includes(String(f.status)) ? String(f.status) : null;
	const search =
		String(f.search ?? '')
			.trim()
			.slice(0, 100) || null;
	const r = await pool
		.request()
		.input('year', sql.Int, year)
		.input('source', sql.VarChar(10), source)
		.input('status', sql.VarChar(10), status)
		.input('search', sql.NVarChar(120), search ? `%${search}%` : null).query(`
    SELECT x.* FROM (${UNION_SQL}) x
    WHERE (@year IS NULL OR EXTRACT(YEAR FROM x.issue_date) = @year)
      AND (@source IS NULL OR x.source = @source)
      AND (@status IS NULL OR x.status = @status)
      AND (@search IS NULL OR unaccent(x.full_name) ILIKE unaccent(@search)
           OR x.cert_no ILIKE @search OR unaccent(x.activity) ILIKE unaccent(@search))
    ORDER BY x.issue_date DESC NULLS LAST, x.cert_no DESC
    LIMIT 5000`);
	return r.recordset.map((x) => ({
		...x,
		source_label: SOURCE_LABEL[x.source],
		credits: x.credits === null || x.credits === undefined ? null : Number(x.credits),
	}));
};

const dmy = (v) => {
	const k = dateKey(v);
	return k ? `${k.slice(8, 10)}/${k.slice(5, 7)}/${k.slice(0, 4)}` : '';
};

/** File Excel của sổ (cùng bộ lọc với danh sách). */
const workbook = async (f = {}) => {
	const rows = await list(f);
	const wb = new ExcelJS.Workbook();
	wb.creator = 'RMS Hospital';
	wb.created = new Date();
	const ws = wb.addWorksheet('Sổ cấp giấy chứng nhận', {
		views: [{ state: 'frozen', ySplit: 3 }],
		pageSetup: {
			orientation: 'landscape',
			paperSize: 9,
			fitToPage: true,
			fitToWidth: 1,
			fitToHeight: 0,
		},
	});
	/** @type {[string, number][]} */
	const cols = [
		['TT', 6],
		['Số giấy', 16],
		['Ngày cấp', 12],
		['Họ và tên', 26],
		['Ngày sinh', 12],
		['Đơn vị công tác', 28],
		['Nguồn', 18],
		['Hoạt động', 44],
		['Giờ tín chỉ', 11],
		['Trạng thái', 12],
		['Ngày thu hồi', 12],
		['Lý do thu hồi', 30],
	];
	ws.columns = cols.map(([, width]) => ({ width }));
	ws.mergeCells(1, 1, 1, cols.length);
	ws.getCell(1, 1).value =
		`SỔ THEO DÕI CẤP GIẤY CHỨNG NHẬN CẬP NHẬT KIẾN THỨC Y KHOA LIÊN TỤC${f.year ? ` NĂM ${f.year}` : ''}`;
	ws.getCell(1, 1).font = { bold: true, size: 13 };
	ws.getCell(1, 1).alignment = { horizontal: 'center' };
	ws.mergeCells(2, 1, 2, cols.length);
	ws.getCell(2, 1).value = `${rows.length} giấy · Thông tư 32/2023/TT-BYT Điều 9 khoản 4`;
	ws.getCell(2, 1).alignment = { horizontal: 'center' };
	const head = ws.getRow(3);
	cols.forEach(([label], i) => {
		const c = head.getCell(i + 1);
		c.value = label;
		c.font = { bold: true };
		c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
		c.border = { bottom: { style: 'thin' } };
	});
	rows.forEach((r, i) => {
		ws.addRow([
			i + 1,
			r.cert_no,
			dmy(r.issue_date),
			r.full_name,
			dmy(r.dob),
			r.organization ?? '',
			r.source_label,
			r.activity ?? '',
			r.credits,
			r.status === 'revoked' ? 'Đã thu hồi' : 'Còn hiệu lực',
			dmy(r.revoked_at),
			r.revoke_reason ?? '',
		]).alignment = { vertical: 'top', wrapText: true };
	});
	ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: cols.length } };
	return wb;
};

module.exports = { list, workbook, SOURCES, _test: { UNION_SQL } };
