/* ============================================================================
 * 2027-01-31_khop_dang_ky_va_diem_danh_tay_hoi_nghi
 * ----------------------------------------------------------------------------
 *   seminar_participants
 *     joined_via_test   TRUE: dòng do hệ thống tự thêm khi người làm bài qua QR chung của
 *                       đề kiểm tra (seminarTestQrService) mà không khớp ai trong danh sách
 *                       đăng ký ⇒ màn quản lý hiện "Chưa đăng ký" thay vì "Đã đăng ký".
 *                       Trước đây chỉ đánh dấu bằng ghi chú (notes) — sửa ghi chú là mất dấu.
 *     checkin_method    thêm 'manual' = ban tổ chức bấm "Điểm danh" trên màn quản lý (đường
 *                       sửa sai, luôn được phép — utils/attendanceMethods).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE seminar_participants ADD COLUMN IF NOT EXISTS joined_via_test boolean DEFAULT false NOT NULL;
UPDATE seminar_participants SET joined_via_test = true
WHERE NOT joined_via_test AND notes = 'Tự thêm khi làm bài kiểm tra qua mã QR chung';
COMMENT ON COLUMN seminar_participants.joined_via_test IS
	'Tự thêm khi làm bài kiểm tra qua QR chung (không khớp ai trong danh sách đăng ký)';

ALTER TABLE seminar_participants DROP CONSTRAINT IF EXISTS chk_semp_checkin_method;
ALTER TABLE seminar_participants ADD CONSTRAINT chk_semp_checkin_method
	CHECK (checkin_method IS NULL OR checkin_method IN ('qr', 'ticket', 'device', 'manual'));
COMMENT ON COLUMN seminar_participants.checkin_method IS
	'Cách điểm danh: qr = tự quét QR hội trường, ticket = quét vé, device = máy chấm công, manual = ban tổ chức bấm điểm danh';
