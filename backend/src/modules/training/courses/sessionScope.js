const { APPLIES_SQL, IN_CLASS_SQL } = require('./programClassService');

/**
 * Buổi học `s` (class_sessions) có thuộc chương trình mà lượt ghi danh `e`
 * (course_enrollments) đang theo học không — điều kiện dùng chung cho danh sách
 * điểm danh, tự quét QR, lịch học của học viên, chuyên cần ở hồ sơ / bảng điểm /
 * báo cáo. Khóa nhiều chương trình (ĐTLT / CTCV: mỗi chương trình 1 lớp) thì học
 * viên chỉ được điểm danh buổi của lớp mình:
 *   - buổi không gắn bài, hoặc bài không thuộc chương trình nào của khóa ⇒ buổi chung;
 *   - ghi danh chưa chọn chương trình (khóa cũ / 1 chương trình) ⇒ mọi buổi;
 *   - còn lại: bài của buổi phải thuộc chương trình đã ghi danh.
 * Buổi riêng của 1 lớp (s.class_id — chương trình mở thêm lớp) thì chỉ học viên của đúng
 * lớp đó (e.class_id; NULL = lớp 1, xem programClassService.IN_CLASS_SQL).
 * Ngoài ra lớp của học viên phải đã mở (khóa áp dụng quy tắc lớp) — lớp chưa mở
 * thì chưa học, kể cả khi bài dùng chung với 1 lớp khác đã mở.
 */
const SESSION_IN_PROGRAM_SQL = (s, e) => `(
  (${s}.subject_id IS NULL OR ${e}.program_id IS NULL
   OR EXISTS (SELECT 1 FROM lesson_programs lp_s
              WHERE lp_s.lesson_id = ${s}.subject_id AND lp_s.program_id = ${e}.program_id)
   OR NOT EXISTS (SELECT 1 FROM lesson_programs lp_s
                  JOIN course_programs cp_s ON cp_s.program_id = lp_s.program_id AND cp_s.course_id = ${s}.course_id
                  WHERE lp_s.lesson_id = ${s}.subject_id))
  AND (${s}.class_id IS NULL
       OR EXISTS (SELECT 1 FROM course_programs cs_s
                  WHERE cs_s.id = ${s}.class_id AND cs_s.program_id = ${e}.program_id
                    AND ${IN_CLASS_SQL(e, 'cs_s')}))
  AND NOT EXISTS (SELECT 1 FROM course_programs cp_o JOIN courses c_o ON c_o.id = cp_o.course_id
                  WHERE cp_o.course_id = ${s}.course_id AND cp_o.program_id = ${e}.program_id
                    AND ${IN_CLASS_SQL(e, 'cp_o')}
                    AND cp_o.opened_at IS NULL AND ${APPLIES_SQL('c_o')}))`;

/**
 * Họ tên mọi giảng viên chính của buổi `s` ("A, B, C") — người đầu (`l` = lecturers JOIN theo
 * class_sessions.lecturer_id) rồi các GV chính thêm theo họ tên. Không có ai ⇒ NULL.
 */
const LECTURER_NAMES_SQL = (s, l) => `NULLIF(CONCAT_WS(', ', ${l}.full_name, (
      SELECT STRING_AGG(cl.full_name, ', ' ORDER BY cl.full_name)
      FROM session_lecturers csl JOIN lecturers cl ON cl.id = csl.lecturer_id
      WHERE csl.session_id = ${s}.id AND csl.role = 'main')), '')`;

module.exports = { SESSION_IN_PROGRAM_SQL, LECTURER_NAMES_SQL };
