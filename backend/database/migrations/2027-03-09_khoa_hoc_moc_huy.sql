/* ============================================================================
 * 2027-03-09_khoa_hoc_moc_huy
 * ----------------------------------------------------------------------------
 *   Mốc hủy khoá học: registrationRetentionJob tính hạn lưu hồ sơ đăng ký của khoá đã hủy từ
 *   LÚC HỦY. Trước đây tính từ courses.updated_at nên mỗi lần sửa khoá (đổi tên, ghi chú...)
 *   đồng hồ lại đếm từ đầu.
 *
 *   courses.cancelled_at   thời điểm chuyển sang 'cancelled' (NULL = không hủy)
 *   trigger trg_courses_cancelled_at  tự ghi khi status chuyển sang 'cancelled', xoá khi bỏ hủy
 *                          — mọi đường ghi (màn hình, script) đều đúng, code không phải nhớ.
 *   Khoá đã hủy từ trước: lấy mốc sửa cuối (updated_at) — gần nhất có được.
 *
 *   Hoàn tác (database/rollback/ cùng tên): bỏ trigger + hàm, giữ cột.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

ALTER TABLE courses ADD COLUMN IF NOT EXISTS cancelled_at timestamptz(3);

COMMENT ON COLUMN courses.cancelled_at IS
	'Thời điểm hủy khoá (trigger trg_courses_cancelled_at); NULL = không hủy';

UPDATE courses
SET cancelled_at = COALESCE(updated_at, created_at)
WHERE status = 'cancelled' AND cancelled_at IS NULL;

CREATE OR REPLACE FUNCTION rms_course_cancelled_at() RETURNS trigger
	LANGUAGE plpgsql AS $$
BEGIN
	IF NEW.status = 'cancelled' THEN
		-- Đã hủy từ trước ⇒ giữ mốc cũ (không cho ghi đè tay); vừa hủy ⇒ bây giờ
		IF TG_OP = 'UPDATE' AND OLD.status = 'cancelled' THEN
			NEW.cancelled_at := COALESCE(OLD.cancelled_at, now());
		ELSE
			NEW.cancelled_at := now();
		END IF;
	ELSE
		NEW.cancelled_at := NULL;
	END IF;
	RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_courses_cancelled_at ON courses;
CREATE TRIGGER trg_courses_cancelled_at
	BEFORE INSERT OR UPDATE OF status, cancelled_at ON courses
	FOR EACH ROW EXECUTE FUNCTION rms_course_cancelled_at();
