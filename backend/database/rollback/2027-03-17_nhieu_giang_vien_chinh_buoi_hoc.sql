-- Hoàn tác 2027-03-17_nhieu_giang_vien_chinh_buoi_hoc: image cũ chỉ biết 1 giảng viên chính / buổi
-- (class_sessions.lecturer_id) và đọc mọi dòng session_lecturers là trợ giảng ⇒ GV chính thứ 2 trở
-- đi chuyển thành trợ giảng (không mất người), rồi siết lại ràng buộc như cũ.
SET LOCAL lock_timeout = '10s';

UPDATE session_lecturers SET role = 'assistant' WHERE role <> 'assistant';

ALTER TABLE session_lecturers DROP CONSTRAINT IF EXISTS chk_sesslec_role;
ALTER TABLE session_lecturers ADD CONSTRAINT chk_sesslec_role CHECK (role IN ('assistant'));
