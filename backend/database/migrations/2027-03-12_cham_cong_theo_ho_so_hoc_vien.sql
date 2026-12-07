-- ci:cho-phep-pha-huy: bỏ shift_assignments.user_id (code đã chuyển hẳn sang trainee_id, cùng bản phát hành); DROP TABLE chỉ là bảng cất tạm *_cho_tai_khoan của bản hoàn tác sau khi đã nhận lại dòng
/* ============================================================================
 * 2027-03-12_cham_cong_theo_ho_so_hoc_vien
 * ----------------------------------------------------------------------------
 *   Phân ca + điểm danh theo ca gắn với HỒ SƠ học viên (trainees.id) thay cho tài khoản
 *   đăng nhập: học viên được duyệt vào khóa (vd thực hành GPHN nhập từ sổ, chưa cấp tài
 *   khoản) có ngay lịch ca theo mẫu tuần, lượt chấm vân tay được tính thành công theo ca.
 *
 *   shift_assignments.trainee_id   khoá mới (UNIQUE NULLS NOT DISTINCT trainee_id, work_date,
 *                                  shift_id); bỏ cột user_id.
 *   staff_attendance.trainee_id    khoá mới (index UNIQUE … WHERE trainee_id IS NOT NULL —
 *                                  dòng cũ của tài khoản không gắn hồ sơ nào giữ trainee_id NULL);
 *                                  user_id thành không bắt buộc: tài khoản đã bấm điểm danh trên
 *                                  web (NULL = ghi từ máy chấm công / học viên chưa có tài khoản).
 *
 *   Dòng cũ: tài khoản → hồ sơ đang dùng của tài khoản đó (trainees.user_id, chưa có thì
 *   staff_user_id; nhiều hồ sơ thì hồ sơ có user_id trùng, rồi hồ sơ mới nhất). Phân ca của tài
 *   khoản không gắn hồ sơ nào không dùng được nữa (lưới phân ca chỉ có học viên) ⇒ xoá.
 *   Hai tài khoản cùng trỏ 1 hồ sơ, trùng ô (ngày, ca): giữ dòng cũ nhất.
 *
 *   Chạy lại sau khi hoàn tác: nhận lại dòng bản hoàn tác cất ở *_cho_tai_khoan.
 *   Hoàn tác (database/rollback/ cùng tên): điền lại user_id từ tài khoản của hồ sơ; dòng của
 *   học viên chưa có tài khoản cất sang bảng *_cho_tai_khoan (không mất dữ liệu).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

-- ─── Hồ sơ của 1 tài khoản (dùng lúc chuyển dữ liệu) ─────────────────────────
CREATE OR REPLACE FUNCTION pg_temp.rms_trainee_of_account(uid varchar) RETURNS varchar
	LANGUAGE sql STABLE AS $$
	SELECT t.id FROM trainees t
	WHERE (t.user_id = uid OR t.staff_user_id = uid) AND t.hidden_at IS NULL
	ORDER BY (t.user_id = uid) DESC, t.created_at DESC
	LIMIT 1
$$;

-- ─── shift_assignments ──────────────────────────────────────────────────────
ALTER TABLE shift_assignments ADD COLUMN IF NOT EXISTS trainee_id varchar(20);

DO $$
BEGIN
	IF EXISTS (SELECT 1 FROM information_schema.columns
	           WHERE table_name = 'shift_assignments' AND column_name = 'user_id') THEN
		UPDATE shift_assignments SET trainee_id = pg_temp.rms_trainee_of_account(user_id)
		WHERE trainee_id IS NULL;
		ALTER TABLE shift_assignments ALTER COLUMN user_id DROP NOT NULL;
		ALTER TABLE shift_assignments DROP CONSTRAINT IF EXISTS uq_shift_assignments;
	END IF;
END $$;

DO $$
BEGIN
	IF to_regclass('shift_assignments_cho_tai_khoan') IS NOT NULL THEN
		INSERT INTO shift_assignments (trainee_id, work_date, shift_id, updated_by, updated_at, created_by)
		SELECT trainee_id, work_date, shift_id, updated_by, updated_at, created_by
		FROM shift_assignments_cho_tai_khoan b
		WHERE NOT EXISTS (
			SELECT 1 FROM shift_assignments a
			WHERE a.trainee_id = b.trainee_id AND a.work_date = b.work_date
			  AND a.shift_id IS NOT DISTINCT FROM b.shift_id);
		DROP TABLE shift_assignments_cho_tai_khoan;
	END IF;
END $$;

DELETE FROM shift_assignments WHERE trainee_id IS NULL;
DELETE FROM shift_assignments a
WHERE EXISTS (
	SELECT 1 FROM shift_assignments b
	WHERE b.trainee_id = a.trainee_id AND b.work_date = a.work_date
	  AND b.shift_id IS NOT DISTINCT FROM a.shift_id AND b.id < a.id);

ALTER TABLE shift_assignments ALTER COLUMN trainee_id SET NOT NULL;
ALTER TABLE shift_assignments DROP CONSTRAINT IF EXISTS uq_shift_assignments;
ALTER TABLE shift_assignments DROP COLUMN IF EXISTS user_id;
ALTER TABLE shift_assignments ADD CONSTRAINT uq_shift_assignments
	UNIQUE NULLS NOT DISTINCT (trainee_id, work_date, shift_id);
ALTER TABLE shift_assignments DROP CONSTRAINT IF EXISTS fk_shift_assignments_trainee;
ALTER TABLE shift_assignments ADD CONSTRAINT fk_shift_assignments_trainee
	FOREIGN KEY (trainee_id) REFERENCES trainees (id) ON DELETE CASCADE;

COMMENT ON COLUMN shift_assignments.trainee_id IS
	'Hồ sơ học viên được phân ca (không cần tài khoản đăng nhập)';

-- ─── staff_attendance ───────────────────────────────────────────────────────
ALTER TABLE staff_attendance ADD COLUMN IF NOT EXISTS trainee_id varchar(20);

UPDATE staff_attendance SET trainee_id = pg_temp.rms_trainee_of_account(user_id)
WHERE trainee_id IS NULL AND user_id IS NOT NULL;
ALTER TABLE staff_attendance DROP CONSTRAINT IF EXISTS uq_staff_attendance_user_date_shift;
ALTER TABLE staff_attendance ALTER COLUMN user_id DROP NOT NULL;

DO $$
BEGIN
	IF to_regclass('staff_attendance_cho_tai_khoan') IS NOT NULL THEN
		INSERT INTO staff_attendance
		SELECT * FROM staff_attendance_cho_tai_khoan b
		WHERE NOT EXISTS (SELECT 1 FROM staff_attendance a WHERE a.id = b.id);
		DROP TABLE staff_attendance_cho_tai_khoan;
	END IF;
END $$;

-- Hai tài khoản cùng 1 hồ sơ, trùng (ngày, ca): giữ lượt điểm danh ghi trước
DELETE FROM staff_attendance a
WHERE a.trainee_id IS NOT NULL AND EXISTS (
	SELECT 1 FROM staff_attendance b
	WHERE b.trainee_id = a.trainee_id AND b.work_date = a.work_date
	  AND b.shift_id IS NOT DISTINCT FROM a.shift_id AND b.id < a.id);

CREATE UNIQUE INDEX IF NOT EXISTS ux_staff_attendance_trainee_date_shift
	ON staff_attendance (trainee_id, work_date, shift_id) NULLS NOT DISTINCT
	WHERE trainee_id IS NOT NULL;
-- Khoá ngoại user_id (ON DELETE CASCADE) mất index đi kèm UNIQUE cũ
CREATE INDEX IF NOT EXISTS ix_staff_attendance_user ON staff_attendance (user_id)
	WHERE user_id IS NOT NULL;
ALTER TABLE staff_attendance DROP CONSTRAINT IF EXISTS fk_staff_attendance_trainee;
ALTER TABLE staff_attendance ADD CONSTRAINT fk_staff_attendance_trainee
	FOREIGN KEY (trainee_id) REFERENCES trainees (id) ON DELETE CASCADE;

COMMENT ON COLUMN staff_attendance.trainee_id IS
	'Hồ sơ học viên điểm danh (NULL = dòng cũ của tài khoản không gắn hồ sơ nào)';
COMMENT ON COLUMN staff_attendance.user_id IS
	'Tài khoản đã bấm điểm danh trên web; NULL = ghi từ máy chấm công hoặc học viên chưa có tài khoản';
