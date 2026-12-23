/* ============================================================================
 * 2027-03-27_may_cham_cong_qua_internet
 * ----------------------------------------------------------------------------
 *   Máy chấm công đặt ở mạng chỉ ra Internet (vd. Wi-Fi 172.17.x) tới server bằng IP công cộng
 *   nên bị chặn theo dải IP (attendanceDevices/iclockGuard). Quản trị bật cho TỪNG máy.
 *
 *   attendance_devices.allow_internet   true ⇒ nhận máy từ mọi IP, nhưng máy chỉ gửi được lượt
 *     chấm: không nhận lệnh (tên, vân tay học viên), không dò trùng serial.
 *
 *   Chỉ thêm cột ⇒ không cần bản hoàn tác (image cũ bỏ qua cột mới, máy lại bị chặn như trước).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

ALTER TABLE attendance_devices ADD COLUMN IF NOT EXISTS allow_internet boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN attendance_devices.allow_internet IS
	'Nhận máy từ IP ngoài mạng viện; máy chỉ gửi lượt chấm, không nhận lệnh đồng bộ';
