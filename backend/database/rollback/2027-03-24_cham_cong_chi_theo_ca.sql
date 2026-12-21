-- Hoàn tác 2027-03-24_cham_cong_chi_theo_ca: image cũ ghi match_status 'no_session' / 'kept_manual' /
-- 'locked' và cho chọn kiểu chấm 'session' / 'both' ⇒ nới lại CHECK, mặc định và index như trước.
-- Dữ liệu để nguyên: image cũ đọc được 'shift' / 'none' / 'matched'. Muốn khóa chấm theo buổi học
-- lại thì chọn lại kiểu chấm ở loại hình / khóa; 4 ô khung giờ đã xoá về mặc định.
SET LOCAL lock_timeout = '10s';

ALTER TABLE training_types DROP CONSTRAINT IF EXISTS chk_training_types_attendance_mode;
ALTER TABLE training_types ADD CONSTRAINT chk_training_types_attendance_mode
	CHECK (attendance_mode IN ('session', 'shift', 'both', 'none'));
ALTER TABLE training_types ALTER COLUMN attendance_mode SET DEFAULT 'both';
ALTER TABLE courses DROP CONSTRAINT IF EXISTS chk_courses_attendance_mode;
ALTER TABLE courses ADD CONSTRAINT chk_courses_attendance_mode
	CHECK (attendance_mode IS NULL OR attendance_mode IN ('session', 'shift', 'both', 'none'));

ALTER TABLE attendance_punches DROP CONSTRAINT IF EXISTS chk_attpunch_match_status;
ALTER TABLE attendance_punches ADD CONSTRAINT chk_attpunch_match_status
	CHECK (match_status IN ('pending', 'matched', 'no_trainee', 'no_session', 'kept_manual', 'locked', 'not_training'));

DROP INDEX IF EXISTS ix_attpunch_unmatched;
CREATE INDEX IF NOT EXISTS ix_attpunch_unmatched ON attendance_punches (match_status, punched_at)
	WHERE match_status IN ('pending', 'no_trainee', 'no_session');
