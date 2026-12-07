-- Hoàn tác 2027-03-12_cham_cong_theo_ho_so_hoc_vien: phân ca + điểm danh ca quay về khoá theo
-- tài khoản (user_id NOT NULL) như image cũ đọc / ghi. user_id điền lại từ tài khoản của hồ sơ
-- (trainees.user_id, chưa có thì staff_user_id). Dòng của học viên chưa có tài khoản (và dòng
-- trùng ô sau khi điền) cất sang *_cho_tai_khoan — chạy lại migration sẽ nhận lại. Giữ cột
-- trainee_id (bỏ NOT NULL: image cũ ghi không có cột này).
SET LOCAL lock_timeout = '10s';

-- ─── shift_assignments ──────────────────────────────────────────────────────
ALTER TABLE shift_assignments ADD COLUMN IF NOT EXISTS user_id varchar(20);
ALTER TABLE shift_assignments ALTER COLUMN trainee_id DROP NOT NULL;

UPDATE shift_assignments a SET user_id = COALESCE(t.user_id, t.staff_user_id)
FROM trainees t
WHERE t.id = a.trainee_id AND a.user_id IS NULL;

CREATE TABLE IF NOT EXISTS shift_assignments_cho_tai_khoan AS
	SELECT * FROM shift_assignments WITH NO DATA;

WITH moved AS (
	DELETE FROM shift_assignments a
	WHERE a.user_id IS NULL OR EXISTS (
		SELECT 1 FROM shift_assignments b
		WHERE b.user_id = a.user_id AND b.work_date = a.work_date
		  AND b.shift_id IS NOT DISTINCT FROM a.shift_id AND b.id < a.id)
	RETURNING a.*)
INSERT INTO shift_assignments_cho_tai_khoan SELECT * FROM moved;

ALTER TABLE shift_assignments DROP CONSTRAINT IF EXISTS uq_shift_assignments;
ALTER TABLE shift_assignments DROP CONSTRAINT IF EXISTS fk_shift_assignments_trainee;
ALTER TABLE shift_assignments ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE shift_assignments ADD CONSTRAINT uq_shift_assignments
	UNIQUE NULLS NOT DISTINCT (user_id, work_date, shift_id);
ALTER TABLE shift_assignments DROP CONSTRAINT IF EXISTS fk_shift_assignments_user;
ALTER TABLE shift_assignments ADD CONSTRAINT fk_shift_assignments_user
	FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE;

-- ─── staff_attendance ───────────────────────────────────────────────────────
UPDATE staff_attendance a SET user_id = COALESCE(t.user_id, t.staff_user_id)
FROM trainees t
WHERE t.id = a.trainee_id AND a.user_id IS NULL;

CREATE TABLE IF NOT EXISTS staff_attendance_cho_tai_khoan AS
	SELECT * FROM staff_attendance WITH NO DATA;

WITH moved AS (
	DELETE FROM staff_attendance a
	WHERE a.user_id IS NULL OR EXISTS (
		SELECT 1 FROM staff_attendance b
		WHERE b.user_id = a.user_id AND b.work_date = a.work_date
		  AND b.shift_id IS NOT DISTINCT FROM a.shift_id AND b.id < a.id)
	RETURNING a.*)
INSERT INTO staff_attendance_cho_tai_khoan SELECT * FROM moved;

DROP INDEX IF EXISTS ux_staff_attendance_trainee_date_shift;
DROP INDEX IF EXISTS ix_staff_attendance_user;
ALTER TABLE staff_attendance DROP CONSTRAINT IF EXISTS fk_staff_attendance_trainee;
ALTER TABLE staff_attendance ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE staff_attendance DROP CONSTRAINT IF EXISTS uq_staff_attendance_user_date_shift;
ALTER TABLE staff_attendance ADD CONSTRAINT uq_staff_attendance_user_date_shift
	UNIQUE NULLS NOT DISTINCT (user_id, work_date, shift_id);
