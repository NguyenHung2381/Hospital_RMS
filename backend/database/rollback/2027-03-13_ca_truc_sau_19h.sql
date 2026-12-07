-- Hoàn tác 2027-03-13_ca_truc_sau_19h: dựng lại index UNIQUE (trainee_id, work_date, shift_id)
-- mà image cũ dùng trong ON CONFLICT. Dòng ca trực (is_duty, shift_id NULL) sẽ trùng ô với dòng
-- điểm danh tự do và image cũ không hiểu ⇒ cất sang staff_attendance_ca_truc (chạy lại migration
-- sẽ nhận lại). Giữ cột is_duty: image cũ bỏ qua.
SET LOCAL lock_timeout = '10s';

CREATE TABLE IF NOT EXISTS staff_attendance_ca_truc AS
	SELECT * FROM staff_attendance WITH NO DATA;

WITH moved AS (
	DELETE FROM staff_attendance WHERE is_duty
	RETURNING *)
INSERT INTO staff_attendance_ca_truc SELECT * FROM moved;

CREATE UNIQUE INDEX IF NOT EXISTS ux_staff_attendance_trainee_date_shift
	ON staff_attendance (trainee_id, work_date, shift_id) NULLS NOT DISTINCT
	WHERE trainee_id IS NOT NULL;

DROP INDEX IF EXISTS ux_staff_attendance_trainee_date_shift_duty;
