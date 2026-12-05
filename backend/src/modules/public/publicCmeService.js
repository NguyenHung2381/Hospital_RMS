/**
 * publicCmeService.js — trang công khai theo Thông tư 32/2023/TT-BYT Điều 4 khoản 1:
 *   điểm d — chương trình và tài liệu đã ban hành (chỉ chương trình issued + đã bấm công khai;
 *            chỉ tài liệu được chọn đăng công khai — public_web, không phải is_public của học viên);
 *   điểm b, h — kế hoạch lớp đã công khai (khóa ĐTLT / CTCV có plan_published_at).
 * Không trả thông tin cá nhân học viên; giảng viên chỉ họ tên + học vị.
 */
const { getPool, jsonArray } = require('../../config/db');
const { remember } = require('../../utils/cache');
const { CLASS_TYPES } = require('../training/courses/classTypes');

const TTL_SEC = 60;
const parseList = (v) => {
	try {
		return v ? JSON.parse(v) : [];
	} catch {
		return [];
	}
};
const TYPES_SQL = CLASS_TYPES.map((t) => `'${t}'`).join(', ');

const programs = async () => {
	const pool = await getPool();
	const r = await pool.request().query(`
    SELECT tp.id, tp.code, tp.name, tp.version, tp.target_audience, tp.objectives,
           tp.theory_hours, tp.practice_hours, tp.credit_hours, tp.assessment_method,
           tp.completion_criteria, tp.lecturer_requirements, tp.source_type, tp.source_org,
           tp.issue_decision_no, tp.issue_decision_date, tp.published_at,
           pf.name AS field_name, df.file_url AS decision_file_url,
           ${jsonArray(
							`SELECT d.id, d.title, d.source_type, d.external_url, f.file_name, f.file_url
               FROM program_documents d
               LEFT JOIN training_files f ON f.id = d.file_id AND f.is_deleted = 'false'
               WHERE d.program_id = tp.id AND d.public_web = 'true'`,
							'd.title',
						)} AS documents
    FROM training_programs tp
    LEFT JOIN professional_fields pf ON pf.id = tp.professional_field_id
    LEFT JOIN training_files df ON df.id = tp.issue_decision_file_id AND df.is_deleted = 'false'
    WHERE tp.dossier_status = 'issued' AND tp.published_at IS NOT NULL
    ORDER BY tp.name`);
	return r.recordset.map((x) => ({ ...x, documents: parseList(x.documents) }));
};

const plans = async () => {
	const pool = await getPool();
	const r = await pool.request().query(`
    SELECT c.id, c.name, c.start_date, c.end_date, c.delivery_mode, c.plan_published_at,
           c.objectives, c.description,
           ${jsonArray(
							`SELECT tp.name AS program_name, cp.class_no, cp.start_date, cp.end_date, cp.location,
                      COALESCE(l.full_name, cp.external_lecturer_name) AS lecturer_name,
                      l.academic_degree AS lecturer_degree,
                      tp.theory_hours, tp.practice_hours, tp.assessment_method
               FROM course_programs cp
               JOIN training_programs tp ON tp.id = cp.program_id
               LEFT JOIN lecturers l ON l.id = cp.lecturer_id
               WHERE cp.course_id = c.id`,
							'tp.name, cp.class_no',
						)} AS classes
    FROM courses c
    WHERE c.plan_published_at IS NOT NULL AND c.status <> 'cancelled'
      AND c.training_type_id IN (${TYPES_SQL})
      AND (c.end_date IS NULL OR c.end_date >= CURRENT_DATE - 365)
    ORDER BY c.start_date DESC NULLS LAST`);
	return r.recordset.map((x) => ({ ...x, classes: parseList(x.classes) }));
};

module.exports = {
	getPrograms: () => remember('public:cme-programs', TTL_SEC, programs),
	getPlans: () => remember('public:cme-plans', TTL_SEC, plans),
};
