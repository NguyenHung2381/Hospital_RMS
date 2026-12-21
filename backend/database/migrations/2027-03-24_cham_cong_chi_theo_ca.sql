/* ============================================================================
 * 2027-03-24_cham_cong_chi_theo_ca
 * ----------------------------------------------------------------------------
 *   Chấm công vân tay chỉ còn THEO CA (học viên ngoại viện, kèm ca trực). Bỏ kiểu chấm theo buổi
 *   học: lượt chấm không ghép vào buổi học nữa, điểm danh buổi học do giảng viên nhập.
 *   (utils/attendanceMode.js, attendanceDevices/punchMatcher.js)
 *
 *   attendance_mode (courses, training_types): còn 'shift' (mặc định) / 'none'.
 *     - 'both' ⇒ 'shift': bảng "Theo ca" giữ nguyên như đang có.
 *     - 'session' ⇒ 'shift'; riêng khóa đã kết thúc ⇒ 'none': lúc học không chấm theo ca, chuyển
 *       sang 'shift' thì bảng công của khóa thành vắng cả khóa.
 *   attendance_punches.match_status: còn pending / matched / no_trainee / not_training.
 *     'no_session', 'kept_manual', 'locked' (kết quả ghép buổi học) ⇒ 'matched' (đã biết học viên).
 *   system_settings: xoá 4 ô khung giờ chấm buổi học không còn dùng. Giữ DEVICE_CHECKIN_EARLY_MIN
 *     (chấm vào sớm nhất của hội nghị).
 *
 *   Giữ nguyên: bảng attendance (điểm danh tay + lịch sử chấm máy / QR), attendance_punches.session_id
 *   (không ghi nữa; image cũ còn đọc ⇒ bỏ cột ở bản phát hành sau).
 *   Có bản hoàn tác (rollback/): nới lại CHECK + mặc định cho image cũ.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/
-- ci:da-kiem-du-lieu: dữ liệu được chuyển hết sang giá trị mới ngay trước khi thêm CHECK, bảng đã bị khoá từ lệnh DROP CONSTRAINT

SET LOCAL lock_timeout = '10s';

-- ── Kiểu chấm công
ALTER TABLE training_types DROP CONSTRAINT IF EXISTS chk_training_types_attendance_mode;
ALTER TABLE courses DROP CONSTRAINT IF EXISTS chk_courses_attendance_mode;

UPDATE courses c
SET attendance_mode = 'none'
WHERE COALESCE(
		c.attendance_mode,
		(SELECT tt.attendance_mode FROM training_types tt WHERE tt.id = c.training_type_id)
	) = 'session'
	AND NOT c.is_rolling
	AND c.end_date < (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;

UPDATE courses SET attendance_mode = 'shift' WHERE attendance_mode IN ('session', 'both');
UPDATE training_types SET attendance_mode = 'shift' WHERE attendance_mode IN ('session', 'both');

ALTER TABLE training_types ALTER COLUMN attendance_mode SET DEFAULT 'shift';
ALTER TABLE training_types ADD CONSTRAINT chk_training_types_attendance_mode
	CHECK (attendance_mode IN ('shift', 'none'));
ALTER TABLE courses ADD CONSTRAINT chk_courses_attendance_mode
	CHECK (attendance_mode IS NULL OR attendance_mode IN ('shift', 'none'));

COMMENT ON COLUMN training_types.attendance_mode IS
	'Kiểu chấm công mặc định của loại hình: shift = theo ca, none = không chấm công';

-- ── Lượt chấm máy
ALTER TABLE attendance_punches DROP CONSTRAINT IF EXISTS chk_attpunch_match_status;
UPDATE attendance_punches
SET match_status = CASE WHEN trainee_id IS NULL THEN 'pending' ELSE 'matched' END
WHERE match_status IN ('no_session', 'kept_manual', 'locked');
ALTER TABLE attendance_punches ADD CONSTRAINT chk_attpunch_match_status
	CHECK (match_status IN ('pending', 'matched', 'no_trainee', 'not_training'));

DROP INDEX IF EXISTS ix_attpunch_unmatched;
CREATE INDEX IF NOT EXISTS ix_attpunch_unmatched ON attendance_punches (match_status, punched_at)
	WHERE match_status IN ('pending', 'no_trainee');

COMMENT ON COLUMN attendance_punches.match_status IS
	'pending = chưa xử lý, matched = biết học viên, no_trainee = mã không khớp học viên, not_training = máy không dùng cho đào tạo';
COMMENT ON COLUMN attendance_punches.session_id IS
	'Không ghi nữa từ 03/2027 (lượt chấm không ghép vào buổi học) — chỉ còn dữ liệu cũ';

-- ── Cấu hình khung giờ chấm buổi học
DELETE FROM system_settings
WHERE setting_key IN (
	'DEVICE_LATE_AFTER_MIN',
	'DEVICE_CHECKOUT_REQUIRED',
	'DEVICE_CHECKOUT_EARLY_MIN',
	'DEVICE_CHECKOUT_LATE_MIN'
);
