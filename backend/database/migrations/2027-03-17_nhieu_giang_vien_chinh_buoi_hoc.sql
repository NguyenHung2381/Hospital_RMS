/* ============================================================================
 * 2027-03-17_nhieu_giang_vien_chinh_buoi_hoc
 * ----------------------------------------------------------------------------
 *   1 buổi học có NHIỀU giảng viên chính (đồng giảng chính) + nhiều trợ giảng.
 *
 *   class_sessions.lecturer_id    giảng viên chính ĐẦU TIÊN (giữ nguyên — trùng lịch, lịch
 *                                 học, cổng giảng viên vẫn đọc cột này)
 *   session_lecturers.role        'main'      = giảng viên chính thứ 2 trở đi
 *                                 'assistant' = trợ giảng (như trước)
 *
 *   Số tiết CME của buổi có nhiều GV chính: theo cấu hình CME_LECTURER_CO_MAIN (chia đều /
 *   mỗi người đủ tiết / chỉ người đầu) — courseCmeService.LECTURER_FACTS.
 *
 *   Chỉ nới ràng buộc ⇒ hoàn tác (database/rollback/ cùng tên) đổi dòng 'main' về 'assistant'
 *   (image cũ đọc mọi dòng session_lecturers là trợ giảng) rồi siết lại ràng buộc.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

ALTER TABLE session_lecturers DROP CONSTRAINT IF EXISTS chk_sesslec_role;
ALTER TABLE session_lecturers ADD CONSTRAINT chk_sesslec_role CHECK (role IN ('main', 'assistant'));

COMMENT ON COLUMN session_lecturers.role IS
	'main = giảng viên chính thứ 2 trở đi (người đầu ở class_sessions.lecturer_id); assistant = trợ giảng';
