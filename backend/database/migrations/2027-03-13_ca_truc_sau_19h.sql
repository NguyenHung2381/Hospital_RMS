-- ci:cho-phep-pha-huy: DROP TABLE chỉ là bảng cất tạm staff_attendance_ca_truc của bản hoàn tác, sau khi đã nhận lại dòng
/* ============================================================================
 * 2027-03-13_ca_truc_sau_19h
 * ----------------------------------------------------------------------------
 *   Ca trực của học viên: không biết trước ngày trực ⇒ có mặt sau 19:00 (lượt chấm máy) là 1
 *   ca trực của ngày bắt đầu (utils/attendanceShift.assignDuty). Dòng ca trực không gắn ca cấu
 *   hình nào (shift_id NULL) như dòng điểm danh tự do ⇒ thêm cột phân biệt, và index UNIQUE
 *   theo ô (hồ sơ, ngày, ca) có thêm cột đó để 2 dòng không đè nhau.
 *
 *   staff_attendance.is_duty   true = ca trực (ở lại sau 19:00), không tính muộn / sớm
 *   ux_staff_attendance_trainee_date_shift_duty   thay ux_staff_attendance_trainee_date_shift
 *                              (deviceShiftService: ON CONFLICT (…, shift_id, is_duty))
 *
 *   Image cũ dùng ON CONFLICT trên index cũ ⇒ hoàn tác ứng dụng phải chạy
 *   database/rollback/ cùng tên: cất dòng ca trực sang staff_attendance_ca_truc, dựng lại
 *   index cũ (giữ cột). Chạy lại migration này sau khi hoàn tác: nhận lại dòng đã cất.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

ALTER TABLE staff_attendance ADD COLUMN IF NOT EXISTS is_duty boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN staff_attendance.is_duty IS
	'Ca trực: học viên có mặt sau 19:00 (ghi từ máy chấm công, shift_id NULL, không tính muộn / sớm)';

CREATE UNIQUE INDEX IF NOT EXISTS ux_staff_attendance_trainee_date_shift_duty
	ON staff_attendance (trainee_id, work_date, shift_id, is_duty) NULLS NOT DISTINCT
	WHERE trainee_id IS NOT NULL;

DROP INDEX IF EXISTS ux_staff_attendance_trainee_date_shift;

-- Chạy lại sau khi hoàn tác: nhận lại dòng ca trực bản hoàn tác đã cất
DO $$
BEGIN
	IF to_regclass('staff_attendance_ca_truc') IS NOT NULL THEN
		INSERT INTO staff_attendance SELECT * FROM staff_attendance_ca_truc ON CONFLICT DO NOTHING;
		DROP TABLE staff_attendance_ca_truc;
	END IF;
END $$;
