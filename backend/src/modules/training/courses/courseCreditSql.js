/**
 * courseCreditSql.js — số tiết và giờ tín chỉ CME của 1 lượt ghi danh khóa học, dùng chung cho
 * giấy chứng nhận Phụ lục II (certificatePrintService) và dòng CME tự cộng của học viên
 * (courseCmeService.TRAINEE_SOURCE) để giấy và sổ CME luôn ra cùng số.
 *   Số tiết      = tiết LT + TH của chương trình.
 *   Giờ tín chỉ  = credit_hours của chương trình; chưa khai thì số tiết × hệ số mục DT_KHOAHOC
 *                  (Phụ lục I mục 1.1 TT 32/2023/TT-BYT: 1 tiết = 1 giờ; chưa có danh mục ⇒ 1).
 * Chương trình của lượt ghi danh: e.program_id; khóa chỉ 1 chương trình mà lượt ghi danh chưa
 * chọn ⇒ lấy chương trình đó. Lớp: e.class_id, chưa xếp lớp ⇒ lớp 1.
 * Alias cố định: e = course_enrollments, cp = course_programs, tp = training_programs.
 *
 * Còn 1 bản chép ở cme/cmeCertificateRegisterService.js (COURSE_CREDITS + JOIN) — chuyển sang
 * dùng file này khi sửa file đó.
 */

/** Mục Phụ lục I áp cho khóa ĐTLT / CTCV (cme_credit_categories.id) */
const COURSE_CATEGORY = 'DT_KHOAHOC';

/** LEFT JOIN course_programs cp + training_programs tp theo lượt ghi danh e */
const ENROLLMENT_PROGRAM_JOIN_SQL = `
  LEFT JOIN course_programs cp ON cp.course_id = e.course_id AND cp.program_id = COALESCE(e.program_id,
    (SELECT CASE WHEN COUNT(DISTINCT program_id) = 1 THEN MIN(program_id) END
     FROM course_programs WHERE course_id = e.course_id))
    AND (cp.id = e.class_id OR (e.class_id IS NULL AND cp.class_no = 1))
  LEFT JOIN training_programs tp ON tp.id = COALESCE(e.program_id, cp.program_id)`;

/** Số tiết LT + TH của chương trình (0 khi chưa khai) */
const COURSE_LESSONS_SQL = '(COALESCE(tp.theory_hours, 0) + COALESCE(tp.practice_hours, 0))';

/** Hệ số quy đổi của 1 mục Phụ lục I (chưa có danh mục ⇒ 1) */
const conversionSql = (categoryId = COURSE_CATEGORY) =>
	`COALESCE((SELECT conversion_value FROM cme_credit_categories WHERE id = '${categoryId}'), 1)`;

/** Giờ tín chỉ của chương trình, DECIMAL(6, 2) */
const COURSE_CREDITS_SQL = `CAST(COALESCE(tp.credit_hours, ${COURSE_LESSONS_SQL} * ${conversionSql()}) AS DECIMAL(6, 2))`;

module.exports = {
	COURSE_CATEGORY,
	ENROLLMENT_PROGRAM_JOIN_SQL,
	COURSE_LESSONS_SQL,
	COURSE_CREDITS_SQL,
	conversionSql,
};
