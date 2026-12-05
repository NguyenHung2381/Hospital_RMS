/**
 * lecturerQualification.js — tiêu chuẩn giảng viên của chương trình (Phụ lục III: "yêu cầu về
 * giảng viên"; Điều 4 khoản 1 điểm đ — bố trí đủ giảng viên đáp ứng yêu cầu chương trình).
 * training_programs.lecturer_min_degree là trình độ tối thiểu; so với học vị / học hàm của
 * giảng viên (lecturers.academic_degree / academic_rank). Chỉ cảnh báo — không chặn phân công.
 */
const { getPool, sql } = require('../../../config/db');
const { norm } = require('../../../utils/vietnameseText');

// Thang trình độ (cao hơn = số lớn hơn)
const LEVELS = [
	{ rank: 5, label: 'Giáo sư', test: (s) => /^(gs|giao su)\b/.test(s) },
	{ rank: 4, label: 'Phó giáo sư', test: (s) => /^(pgs|pho giao su)\b/.test(s) },
	{
		rank: 3,
		label: 'Tiến sĩ / BSCKII',
		test: (s) => /(tien si|^ts\b|ck ?ii|ck ?2|chuyen khoa (cap )?(ii|2)|bsckii|dsckii)/.test(s),
	},
	{
		rank: 2,
		label: 'Thạc sĩ / BSCKI',
		test: (s) =>
			/(thac si|^ths\b|ck ?i\b|ck ?1|chuyen khoa (cap )?(i|1)\b|bscki|dscki|bac si noi tru)/.test(
				s,
			),
	},
	{
		rank: 1,
		label: 'Đại học',
		test: (s) => /(dai hoc|cu nhan|bac si|^bs\b|duoc si|ky su|^cn\b)/.test(s),
	},
	{ rank: 0, label: 'Cao đẳng / trung cấp', test: (s) => /(cao dang|trung cap)/.test(s) },
];

/** Chuỗi trình độ ⇒ bậc (null = không nhận ra). */
const rankOf = (text) => {
	const s = norm(String(text ?? ''));
	if (!s) return null;
	return LEVELS.find((l) => l.test(s))?.rank ?? null;
};

/** Bậc cao nhất giữa học hàm và học vị. */
const lecturerRank = (degree, academicRank) => {
	const a = rankOf(academicRank);
	const b = rankOf(degree);
	if (a === null) return b;
	if (b === null) return a;
	return Math.max(a, b);
};

/**
 * Cảnh báo cho các giảng viên đang phân công ở khóa (lessonId: chỉ bài đó) chưa đạt trình độ
 * tối thiểu của chương trình chứa bài / chương trình của khóa.
 * @param {string} courseId
 * @param {string|null} [lessonId]
 * @param {string|number|null} [assignmentId]  chỉ phân công vừa tạo (không nhắc lại người khác)
 * @returns {Promise<string[]>}
 */
const assignmentWarnings = async (courseId, lessonId = null, assignmentId = null) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('course_id', sql.VarChar(20), courseId)
		.input('lesson_id', sql.VarChar(20), lessonId)
		.input('assignment_id', sql.VarChar(30), assignmentId === null ? null : String(assignmentId))
		.query(`
    SELECT DISTINCT l.full_name, l.academic_degree, l.academic_rank,
           tp.name AS program_name, tp.lecturer_min_degree
    FROM lecturer_assignments a
    JOIN lecturers l ON l.id = a.lecturer_id
    JOIN course_programs cp ON cp.course_id = a.course_id AND cp.class_no = 1
    JOIN training_programs tp ON tp.id = cp.program_id
    WHERE a.course_id = @course_id
      AND NULLIF(TRIM(tp.lecturer_min_degree), '') IS NOT NULL
      AND (CAST(@lesson_id AS VARCHAR(20)) IS NULL OR a.subject_id = @lesson_id)
      AND (CAST(@assignment_id AS VARCHAR(30)) IS NULL OR CAST(a.id AS VARCHAR(30)) = @assignment_id)
      AND (a.subject_id IS NULL OR EXISTS (SELECT 1 FROM lesson_programs lp
                                           WHERE lp.lesson_id = a.subject_id AND lp.program_id = tp.id))`);
	const out = [];
	for (const row of r.recordset) {
		const need = rankOf(row.lecturer_min_degree);
		if (need === null) continue;
		const have = lecturerRank(row.academic_degree, row.academic_rank);
		if (have === null)
			out.push(
				`Giảng viên ${row.full_name} chưa khai học vị — chương trình "${row.program_name}" yêu cầu tối thiểu ${row.lecturer_min_degree}.`,
			);
		else if (have < need)
			out.push(
				`Giảng viên ${row.full_name} (${[row.academic_rank, row.academic_degree].filter(Boolean).join(', ')}) chưa đạt trình độ tối thiểu "${row.lecturer_min_degree}" của chương trình "${row.program_name}".`,
			);
	}
	return out;
};

module.exports = { assignmentWarnings, rankOf, lecturerRank, LEVELS };
