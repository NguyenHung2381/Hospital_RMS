/* ============================================================================
 * 2027-03-14_qr_chung_nguoi_co_ve_diem_danh
 * ----------------------------------------------------------------------------
 *   QR chung của đề kiểm tra hội nghị (modules/seminars/seminarTestQrService.js): 2 công tắc
 *   ban tổ chức tự chọn theo từng đề.
 *
 *   seminar_tests
 *     qr_allow_ticket_holders   TRUE: người đã tự đăng ký (có vé QR riêng) cũng vào làm bài qua
 *                               QR chung bằng họ tên (nội viện thêm mã NV). FALSE (mặc định,
 *                               như trước): họ được nhắc mở vé của mình để làm bài.
 *     qr_require_check_in       TRUE: chỉ người đã được điểm danh mới vào làm bài qua QR chung.
 *                               FALSE (mặc định, như trước): đã đăng ký là làm được, điểm danh
 *                               chỉ là điều kiện cấp CME.
 *
 *   Image cũ không đọc 2 cột này ⇒ hoàn tác ứng dụng không cần rollback (cột có mặc định).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

ALTER TABLE seminar_tests ADD COLUMN IF NOT EXISTS qr_allow_ticket_holders boolean DEFAULT false NOT NULL;
ALTER TABLE seminar_tests ADD COLUMN IF NOT EXISTS qr_require_check_in boolean DEFAULT false NOT NULL;

COMMENT ON COLUMN seminar_tests.qr_allow_ticket_holders IS
	'Người đã tự đăng ký (có vé QR riêng) được làm bài qua QR chung bằng họ tên';
COMMENT ON COLUMN seminar_tests.qr_require_check_in IS
	'Chỉ người đã điểm danh mới vào làm bài qua QR chung';
