const passwordResetService = require('./passwordResetService');
const { verifyCaptcha } = require('../../utils/captcha');
const { success, error } = require('../../utils/response');
const { asyncHandler } = require('../../utils/asyncHandler');

// Chống bot (utils/captcha.js — proof-of-work mặc định, hoặc Turnstile / reCAPTCHA như
// cổng công khai) cho CẢ xin mã lẫn nhập mã. Bộ đếm theo tài khoản (5 lần / mã,
// 10 lần sai / 24h) chặn dò 1 tài khoản, nhưng rải đoán OTP lên N tài khoản từ nhiều
// IP thì kỳ vọng chiếm được ~N × 1,4e-5 tài khoản / ngày; bắt mỗi lượt trả phí giải
// mã làm việc rải hàng loạt đắt lên, người thật gần như không nhận ra. Kiểm tra TRƯỚC
// mọi truy vấn DB / gửi mail. Mỗi mã chỉ dùng được 1 lần (đúng hay sai đều tính).
const CAPTCHA_FAILED = 'Mã xác nhận không đúng hoặc đã hết hạn, vui lòng thử lại.';
const captchaOk = (req) => verifyCaptcha(req.body.captcha_token, req.body.captcha_answer, req.ip);

const forgot = asyncHandler(async (req, res) => {
	if (!(await captchaOk(req))) return error(res, CAPTCHA_FAILED, 400);
	await passwordResetService.requestOtp(req.body.username.trim());
	return success(res, null, 'Nếu tài khoản có email, mã OTP đã được gửi. Mã có hiệu lực 10 phút.');
});

const reset = asyncHandler(async (req, res) => {
	if (!(await captchaOk(req))) return error(res, CAPTCHA_FAILED, 400);
	const { username, code, new_password } = req.body;
	await passwordResetService.resetPassword(username.trim(), code, new_password, req.ip);
	return success(res, null, 'Đặt lại mật khẩu thành công. Vui lòng đăng nhập bằng mật khẩu mới.');
});

module.exports = { forgot, reset, CAPTCHA_FAILED };
