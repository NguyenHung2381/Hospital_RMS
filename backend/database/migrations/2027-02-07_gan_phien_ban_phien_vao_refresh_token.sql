/* ============================================================================
 * 2027-02-07_gan_phien_ban_phien_vao_refresh_token
 * ----------------------------------------------------------------------------
 *   Đóng khe race giữa "làm mới phiên" và "thu hồi phiên" (đăng xuất mọi thiết
 *   bị, đổi mật khẩu, đặt lại mật khẩu bằng OTP, admin đặt lại mật khẩu, phát
 *   hiện refresh token bị dùng lại).
 *
 *   Trước đây refreshAccessToken nhận token (UPDATE), đọc users, rồi INSERT dòng
 *   refresh token mới — mỗi câu tự commit. Các nhánh thu hồi DELETE refresh_tokens
 *   rồi mới tăng users.token_version. Một lần làm mới đang chạy dở có thể INSERT
 *   SAU câu DELETE ⇒ phiên bị đánh cắp sống sót qua lần thu hồi.
 *
 *   refresh_tokens
 *     tv   users.token_version tại lúc dòng được phát hành. Khi làm mới, dòng có
 *          tv khác users.token_version hiện tại bị từ chối (và cả họ token bị
 *          thu hồi). Mọi nhánh thu hồi đều tăng token_version sau khi DELETE, nên
 *          dòng do lần làm mới chạy dở chèn vào mang tv cũ và không dùng được.
 *
 *   Mặc định -1: users.token_version bắt đầu từ 0 và chỉ tăng ⇒ -1 không bao giờ
 *   khớp. Dòng có sẵn (và dòng do bản code cũ còn chạy chèn vào trong lúc triển
 *   khai) đều bị coi là lệch ⇒ NGƯỜI DÙNG ĐANG ĐĂNG NHẬP PHẢI ĐĂNG NHẬP LẠI MỘT LẦN
 *   khi access token hiện tại hết hạn (tối đa JWT_EXPIRES_IN, mặc định 15 phút).
 *
 * Thêm cột có giá trị mặc định hằng: PostgreSQL 11+ chỉ ghi metadata, không viết
 * lại bảng.
 *
 * Chạy trong 1 transaction. Idempotent.
 * ==========================================================================*/

ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS tv integer NOT NULL DEFAULT -1;
COMMENT ON COLUMN refresh_tokens.tv IS
	'users.token_version lúc phát hành — lệch với giá trị hiện tại thì refresh bị từ chối (-1 = dòng cũ, luôn lệch)';
