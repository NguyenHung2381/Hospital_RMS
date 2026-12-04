/* ============================================================================
 * 2027-03-06_mat_khau_mac_dinh_ten_dang_nhap
 * ----------------------------------------------------------------------------
 *   Mật khẩu mặc định = tên đăng nhập (quyết định 2026-12-04). Từ bản này, tạo
 *   tài khoản / quản trị đặt lại / cấp tài khoản đề tài mà không nhập mật khẩu
 *   thì mật khẩu = tên đăng nhập (utils/passwordPolicy.defaultPassword).
 *
 *   File này đưa các tài khoản CHƯA ĐỔI mật khẩu (must_change_password = true,
 *   tức đang dùng mật khẩu tạm do người khác cấp) về mật khẩu = tên đăng nhập:
 *     - băm bcrypt bằng pgcrypto (crypt + gen_salt('bf'), ra $2a$ — thư viện
 *       bcrypt của Node so được), cost 8 cho nhanh (~15 ms/dòng; mật khẩu = tên đăng
 *       nhập nên cost cao không thêm an toàn), mật khẩu tự đổi vẫn băm cost 12;
 *     - temp_password_issued_at = now(): tính lại hạn dùng mật khẩu tạm
 *       (TEMP_PASSWORD_TTL_DAYS) từ lúc chạy, kể cả tài khoản đã quá hạn;
 *     - thu hồi phiên như quản trị đặt lại mật khẩu (xoá refresh token, tăng
 *       token_version).
 *   Bỏ qua tài khoản học viên (vai trò 'trainee'): giữ mật khẩu mặc định riêng.
 *   Mật khẩu tạm ngẫu nhiên đã giao trước đây không còn dùng được.
 *
 *   Không có bản hoàn tác: không khôi phục được mật khẩu cũ, và code cũ vẫn
 *   đăng nhập được bằng mật khẩu mới.
 * ==========================================================================*/

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TEMP TABLE tmp_default_pw_users ON COMMIT DROP AS
SELECT u.id
FROM users u
LEFT JOIN roles r ON r.id = u.role_id
WHERE u.must_change_password = true
	AND (r.code IS NULL OR r.code <> 'trainee');

UPDATE users u
SET password = crypt(u.username, gen_salt('bf', 8)),
	temp_password_issued_at = now(),
	token_version = COALESCE(u.token_version, 0) + 1
FROM tmp_default_pw_users t
WHERE u.id = t.id;

DELETE FROM refresh_tokens rt
USING tmp_default_pw_users t
WHERE rt.user_id = t.id;
