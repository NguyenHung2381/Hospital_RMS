/* ============================================================================
 * 2027-02-05_ma_yeu_cau_ho_so_trinh_ky
 * ----------------------------------------------------------------------------
 *   Gửi hồ sơ trình ký an toàn khi gửi lại (signRequestService.create): form sinh 1 mã
 *   yêu cầu (idempotency key) mỗi lần mở màn hình tạo hồ sơ và gửi kèm. Lần gửi trước
 *   đã lưu mà giao diện không nhận được phản hồi (mất mạng, lỗi sau khi ghi) ⇒ người
 *   dùng bấm Gửi lại với CÙNG mã ⇒ máy chủ trả hồ sơ đã tạo, không sinh hồ sơ thứ hai
 *   và người ký không nhận thêm thông báo.
 *
 *   sign_requests
 *     idempotency_key   mã yêu cầu do form sinh (NULL = hồ sơ cũ / client không gửi).
 *                       Duy nhất theo người tạo.
 *
 * Tương thích ngược: chỉ thêm cột cho phép NULL + chỉ mục duy nhất có điều kiện.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE sign_requests ADD COLUMN IF NOT EXISTS idempotency_key varchar(64);
COMMENT ON COLUMN sign_requests.idempotency_key IS
	'Mã yêu cầu form gửi kèm khi tạo hồ sơ — gửi lại cùng mã thì trả hồ sơ đã tạo';
CREATE UNIQUE INDEX IF NOT EXISTS uq_signreq_idempotency
	ON sign_requests (created_by, idempotency_key)
	WHERE idempotency_key IS NOT NULL;
