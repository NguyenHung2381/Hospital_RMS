-- Hoàn tác 2027-03-01_chot_so_khoa_hoc: bỏ trigger chặn ghi + CHECK để image cũ (không biết chốt sổ)
-- sửa / đổi trạng thái được mọi khoá. Giữ cột closed_at / closed_by và course_closing_log (image cũ bỏ qua);
-- chạy lại migration thì trigger + CHECK quay về.
SET LOCAL lock_timeout = '10s';

DROP TRIGGER IF EXISTS trg_attendance_course_closed ON attendance;
DROP TRIGGER IF EXISTS trg_grades_course_closed ON grades;
DROP TRIGGER IF EXISTS trg_course_enrollments_course_closed ON course_enrollments;
DROP FUNCTION IF EXISTS rms_assert_course_open();
DROP FUNCTION IF EXISTS rms_assert_enrollment_course_open();
DROP TRIGGER IF EXISTS trg_courses_closed_delete ON courses;
DROP FUNCTION IF EXISTS rms_assert_course_not_closed_delete();
ALTER TABLE courses DROP CONSTRAINT IF EXISTS chk_courses_closed_completed;
