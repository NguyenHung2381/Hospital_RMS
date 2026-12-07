/* ============================================================================
 * 2027-03-11_dia_chi_nhan_cme_dai_bieu
 * ----------------------------------------------------------------------------
 *   Đại biểu ngoại viện: ban tổ chức nhập thêm địa chỉ để gửi giấy chứng nhận CME
 *   (modal "Thêm / Sửa người tham dự"). Số điện thoại dùng lại cột phone có sẵn.
 *
 *   seminar_participants.cme_mailing_address   địa chỉ nhận giấy chứng nhận CME (NULL = chưa có)
 *
 *   Chỉ thêm cột ⇒ không cần bản hoàn tác (image cũ bỏ qua cột mới).
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

SET LOCAL lock_timeout = '10s';

ALTER TABLE seminar_participants ADD COLUMN IF NOT EXISTS cme_mailing_address varchar(255);

COMMENT ON COLUMN seminar_participants.cme_mailing_address IS
	'Địa chỉ gửi giấy chứng nhận CME (đại biểu ngoại viện, ban tổ chức nhập tay)';
