const { getPool, sql } = require('../../../config/db');
const { httpError } = require('../../../utils/httpError');

// Quyền của giảng viên trên bảng điểm (tách khỏi gradebookService; gradebookService xuất lại).

// Đề mà tài khoản @uid được chấm: có trong exam_paper_graders, hoặc đề chưa đặt
// người chấm và @uid là GV được phân công bài học của đề. Chỉ tính giảng viên còn
// hoạt động (lec.is_active) — xóa mềm / ngừng hoạt động thu hồi quyền chấm.
const PAPER_GRADER_SQL = (p) => `(
    EXISTS (SELECT 1 FROM exam_paper_graders g JOIN lecturers lec ON lec.id = g.lecturer_id
            WHERE g.paper_id = ${p}.id AND lec.user_id = @uid AND lec.is_active = 'true')
    OR (NOT EXISTS (SELECT 1 FROM exam_paper_graders g WHERE g.paper_id = ${p}.id)
        AND ${p}.subject_id IS NOT NULL
        AND EXISTS (SELECT 1 FROM lecturer_assignments la JOIN lecturers lec ON lec.id = la.lecturer_id
                    WHERE la.course_id = ${p}.course_id AND la.subject_id = ${p}.subject_id
                      AND lec.user_id = @uid AND lec.is_active = 'true'))
  )`;

// Lượt ghi danh (biểu thức mã `enrollmentExpr`) là của CHÍNH tài khoản @uid: hồ sơ học
// viên gắn user_id / staff_user_id = @uid, hoặc cùng hồ sơ người (person_id) với một
// hồ sơ giảng viên của @uid. Người dạy / chấm không được tự nhập điểm, tự chấm bài của mình.
const SELF_ENROLLMENT_SQL = (enrollmentExpr) => `EXISTS (
    SELECT 1 FROM course_enrollments oe JOIN trainees ot ON ot.id = oe.trainee_id
    WHERE oe.id = ${enrollmentExpr}
      AND (ot.user_id = @uid OR ot.staff_user_id = @uid
           OR EXISTS (SELECT 1 FROM lecturers ol WHERE ol.user_id = @uid
                      AND ol.person_id IS NOT NULL AND ol.person_id = ot.person_id))
  )`;

// Phần GV (theo tài khoản) được nhập điểm trong khóa:
//   lý thuyết — là người chấm của 1 đề lý thuyết của khóa;
//   thực hành — được phân công bài có tiết thực hành / vòng thực hành / cả khóa,
//               hoặc là người chấm của 1 đề thực hành.
// Không được phân công gì trong khóa ⇒ 403.
const teachingAccess = async (courseId, userId) => {
	const pool = await getPool();
	const r = (
		await pool
			.request()
			.input('course_id', sql.VarChar(20), courseId)
			.input('uid', sql.VarChar(20), userId).query(`
      SELECT
        CASE WHEN EXISTS (SELECT 1 FROM lecturer_assignments la JOIN lecturers lec ON lec.id = la.lecturer_id
                          WHERE la.course_id = @course_id AND lec.user_id = @uid AND lec.is_active = 'true') THEN 1 ELSE 0 END AS assigned,
        CASE WHEN EXISTS (SELECT 1 FROM exam_papers p WHERE p.course_id = @course_id AND p.exam_part = 'theory'
                          AND ${PAPER_GRADER_SQL('p')}) THEN 1 ELSE 0 END AS theory,
        CASE WHEN EXISTS (SELECT 1 FROM lecturer_assignments la JOIN lecturers lec ON lec.id = la.lecturer_id
                          LEFT JOIN program_lessons pl ON pl.id = la.subject_id
                          WHERE la.course_id = @course_id AND lec.user_id = @uid AND lec.is_active = 'true'
                            AND (la.subject_id IS NULL OR pl.lesson_kind = 'rotation' OR COALESCE(pl.practice_hours, 0) > 0))
               OR EXISTS (SELECT 1 FROM exam_papers p WHERE p.course_id = @course_id AND p.exam_part = 'practice'
                          AND ${PAPER_GRADER_SQL('p')}) THEN 1 ELSE 0 END AS practice
    `)
	).recordset[0];
	if (!r?.assigned) throw httpError(403, 'Bạn không được phân công giảng dạy khóa học này.');
	return { theory: !!r.theory, practice: !!r.practice };
};

module.exports = { PAPER_GRADER_SQL, SELF_ENROLLMENT_SQL, teachingAccess };
