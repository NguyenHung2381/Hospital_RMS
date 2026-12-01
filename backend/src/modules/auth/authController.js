const authService = require('./authService');
const sessionTokenService = require('./sessionTokenService');
const twoFactorService = require('./twoFactorService');
const loginShield = require('../../utils/loginShield');
const { success, error } = require('../../utils/response');
const { asyncHandler } = require('../../utils/asyncHandler');
const {
	setRefreshCookie,
	clearRefreshCookie,
	readRefreshCookie,
	isAllowedOrigin,
} = require('../../utils/authCookie');

// Refresh token chỉ đi qua cookie HttpOnly (utils/authCookie.js) — tách khỏi
// dữ liệu trả về để không bao giờ nằm trong body JSON (JS đọc được).
const withRefreshCookie = (res, data) => {
	const { refresh_token, remember, ...body } = data;
	if (refresh_token) setRefreshCookie(res, refresh_token, remember);
	return body;
};

// Refresh token của request: cookie trước; body chỉ còn để tương thích bản
// frontend cũ (lưu token trong localStorage) trong giai đoạn chuyển đổi.
const refreshTokenOf = (req) => readRefreshCookie(req) || req.body?.refresh_token || null;

const login = async (req, res, next) => {
	const { username, password, device_token, remember_me, pow_token, pow_nonce } = req.body;
	const userAgent = req.get('user-agent');
	try {
		// Lá chắn đăng nhập (utils/loginShield.js): đang có dấu hiệu dò thì phải
		// kèm lời giải thử thách hợp lệ — kiểm tra TRƯỚC khi truy vấn DB / bcrypt.
		const { bits } = await loginShield.assess({ ip: req.ip, username });
		if (
			bits > 0 &&
			!(await loginShield.verifyChallenge({
				token: pow_token,
				nonce: pow_nonce,
				username,
				requiredBits: bits,
			}))
		) {
			return res.status(428).json({
				success: false,
				code: 'LOGIN_CHALLENGE',
				message: 'Cần xác minh bảo mật trước khi đăng nhập',
				challenge: loginShield.issueChallenge({ username, bits }),
			});
		}

		let data;
		try {
			data = await authService.login(
				username,
				password,
				req.ip,
				userAgent,
				device_token,
				remember_me === true,
			);
		} catch (err) {
			// Sai tài khoản/mật khẩu (401) hoặc bị khóa tạm (kèm retryAfterSeconds)
			// = 1 lần dò. Lỗi khác (503 quá tải, 403 tài khoản vô hiệu hóa sau khi
			// ĐÚNG mật khẩu...) không tính.
			if (err?.statusCode === 401 || (err?.statusCode === 403 && err.retryAfterSeconds)) {
				await loginShield.recordFailure({ ip: req.ip, username, userAgent });
			}
			throw err;
		}
		// Còn bước 2FA thì chưa phải "đăng nhập đúng" — giữ bộ đếm lá chắn tới khi
		// qua mã OTP (verify2FA bên dưới), như bộ đếm khóa tài khoản (authService.login).
		if (!data.requires_2fa) await loginShield.recordSuccess({ username });
		return success(res, withRefreshCookie(res, data), 'Đăng nhập thành công');
	} catch (err) {
		next(err);
	}
};

const refresh = async (req, res, next) => {
	try {
		if (!isAllowedOrigin(req)) return error(res, 'Nguồn yêu cầu không hợp lệ', 403);
		const token = refreshTokenOf(req);
		if (!token) return error(res, 'Không có phiên đăng nhập để làm mới', 401);
		const data = await sessionTokenService.refreshAccessToken(token, req.ip, req.get('user-agent'));
		return success(res, withRefreshCookie(res, data), 'Làm mới phiên đăng nhập thành công');
	} catch (err) {
		// Phiên hỏng thật (không phải 2 tab cùng làm mới) thì xóa cookie luôn
		if (err.statusCode === 401 && err.code !== 'REFRESH_RACE') clearRefreshCookie(res);
		if (err.code) {
			return res
				.status(err.statusCode || 500)
				.json({ success: false, code: err.code, message: err.message });
		}
		next(err);
	}
};

const logout = asyncHandler(async (req, res) => {
	if (!isAllowedOrigin(req)) return error(res, 'Nguồn yêu cầu không hợp lệ', 403);
	await sessionTokenService.logout(refreshTokenOf(req));
	clearRefreshCookie(res);
	return success(res, null, 'Đăng xuất thành công');
});

const logoutAll = asyncHandler(async (req, res) => {
	await sessionTokenService.logoutAll(req.user.id, req.ip);
	clearRefreshCookie(res);
	return success(res, null, 'Đã đăng xuất khỏi mọi thiết bị');
});

const sessions = asyncHandler(async (req, res) => {
	const data = await sessionTokenService.listSessions(req.user.id);
	return success(res, data);
});

const changePassword = asyncHandler(async (req, res) => {
	const { old_password, new_password } = req.body;
	// Cấp phiên mới cho chính thiết bị này — mọi phiên khác vừa bị thu hồi.
	// Giữ lựa chọn "ghi nhớ đăng nhập" của phiên hiện tại.
	const remember = await sessionTokenService.isRememberedSession(refreshTokenOf(req));
	const tokens = await authService.changePassword(
		req.user.id,
		old_password,
		new_password,
		req.ip,
		req.headers['user-agent'],
		remember,
	);
	return success(
		res,
		withRefreshCookie(res, tokens),
		'Đổi mật khẩu thành công. Các thiết bị khác đã bị đăng xuất.',
	);
});

const verify2FA = asyncHandler(async (req, res) => {
	const { pre_auth_token, code, device_token } = req.body;
	const data = await twoFactorService.verify2FALogin(
		pre_auth_token,
		code,
		req.ip,
		req.get('user-agent'),
		device_token,
	);
	if (data.user?.username) await loginShield.recordSuccess({ username: data.user.username });
	return success(res, withRefreshCookie(res, data), 'Đăng nhập thành công');
});

const setup2FA = asyncHandler(async (req, res) => {
	const data = await twoFactorService.setup2FA(req.user.id, req.body.password, req.ip);
	return success(res, data);
});

const verifySetup2FA = asyncHandler(async (req, res) => {
	// Bật 2FA thu hồi mọi phiên cũ rồi cấp phiên mới cho chính thiết bị này (giữ lựa
	// chọn "ghi nhớ đăng nhập"). Trả bộ mã khôi phục — chỉ hiển thị 1 lần này.
	const remember = await sessionTokenService.isRememberedSession(refreshTokenOf(req));
	const data = await twoFactorService.confirm2FASetup(
		req.user.id,
		req.body.code,
		req.body.password,
		{ ip: req.ip, userAgent: req.get('user-agent'), remember },
	);
	return success(
		res,
		withRefreshCookie(res, data),
		'Đã bật xác thực 2 lớp. Các thiết bị khác đã bị đăng xuất.',
	);
});

const regenerateBackupCodes = asyncHandler(async (req, res) => {
	const data = await twoFactorService.regenerateBackupCodes(
		req.user.id,
		req.body.password,
		req.body.code,
		req.ip,
	);
	return success(res, data, 'Đã tạo bộ mã khôi phục mới');
});

const disable2FA = asyncHandler(async (req, res) => {
	await twoFactorService.disable2FA(req.user.id, req.body.password, req.body.code, req.ip);
	return success(res, null, 'Đã tắt xác thực 2 lớp');
});

const status2FA = asyncHandler(async (req, res) => {
	const data = await twoFactorService.get2FAStatus(req.user.id);
	return success(res, data);
});

module.exports = {
	login,
	refresh,
	logout,
	logoutAll,
	sessions,
	changePassword,
	verify2FA,
	setup2FA,
	verifySetup2FA,
	regenerateBackupCodes,
	disable2FA,
	status2FA,
};
