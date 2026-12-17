/* ============================================================================
 * 2027-03-20_cham_ra_buoi_hoc
 * ----------------------------------------------------------------------------
 *   Điểm danh buổi học bằng máy chấm công: học viên chấm 2 lần — lượt VÀO đầu buổi và lượt RA
 *   cuối buổi (modules/attendanceDevices/punchMatcher). Bật "Bắt buộc chấm ra"
 *   (DEVICE_CHECKOUT_REQUIRED, mặc định bật) thì chỉ đủ cả 2 lượt mới là Có mặt / Muộn.
 *
 *   attendance.checked_out_at       giờ chấm ra (lượt muộn nhất trong khung giờ ra)
 *   attendance.checkout_device_id   máy ghi lượt ra ('zk:<serial>')
 *
 *   Chỉ thêm cột ⇒ không cần bản hoàn tác (image cũ bỏ qua cột mới).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

ALTER TABLE attendance ADD COLUMN IF NOT EXISTS checked_out_at timestamptz(3);
ALTER TABLE attendance ADD COLUMN IF NOT EXISTS checkout_device_id varchar(64);

COMMENT ON COLUMN attendance.checked_out_at IS
	'Giờ chấm ra cuối buổi trên máy chấm công (UTC); NULL = chưa chấm ra';
COMMENT ON COLUMN attendance.checkout_device_id IS
	'Máy chấm công ghi lượt ra (zk:<serial>)';
