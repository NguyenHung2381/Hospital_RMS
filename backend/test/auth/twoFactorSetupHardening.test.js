// Hardening H035 / H036 (security-audit run-1) cho thiết lập 2FA (twoFactorService):
//   H035 setup2FA / confirm2FASetup phải nhập lại mật khẩu — chỉ access token (phiên bị
//        chiếm) không gắn được ứng dụng xác thực của kẻ khác vào tài khoản chưa bật 2FA.
//   H036 bật 2FA thu hồi mọi phiên cũ (refresh token + token_version); phiên hiện tại
//        được cấp cặp token mới.
const os = require('os');
const path = require('path');
const fs = require('fs');
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rms-2fa-h035-'));
delete process.env.TOTP_ENC_KEY;

const test = require('node:test');
const assert = require('node:assert/strict');
const otplib = require('otplib');
const { install } = require('./fakeDb');
const { verifyToken } = require('../../src/utils/keys');

const PASSWORD = 'Dung#matkhau2026';
const user = {
	id: 'U1',
	username: 'nva',
	full_name: 'Nguyễn Văn A',
	is_active: 1,
	role_id: null,
	totp_enabled: 0,
	totp_secret: null,
	totp_last_step: null,
	failed_login_count: 0,
	locked_until: null,
	token_version: 3,
	password: require('bcrypt').hashSync(PASSWORD, 4),
};
// refresh_tokens giả: các phiên đang mở của user
let refreshRows = [];

const log = install(async (text, inputs) => {
	if (/SELECT id, username, password, failed_login_count, locked_until FROM users/.test(text))
		return [user];
	if (/SELECT username, totp_enabled FROM users/.test(text)) return [user];
	if (/SELECT id, totp_secret, totp_enabled\b/.test(text)) return [user];
	if (/UPDATE users SET totp_secret = @secret, totp_enabled = 'false'/.test(text)) {
		Object.assign(user, { totp_secret: inputs.secret, totp_enabled: 0, totp_last_step: null });
		return [];
	}
	if (/SET totp_last_step = @step/.test(text)) {
		const ok = user.totp_last_step === null || user.totp_last_step < inputs.step;
		if (ok) user.totp_last_step = inputs.step;
		return ok ? [{ id: user.id }] : [];
	}
	if (/UPDATE users SET totp_enabled = 'true'/.test(text)) {
		user.totp_enabled = 1;
		return [];
	}
	if (/DELETE FROM refresh_tokens WHERE user_id = @user_id/.test(text)) {
		refreshRows = refreshRows.filter((r) => r.user_id !== inputs.user_id);
		return [];
	}
	if (/UPDATE users SET token_version = token_version \+ 1/.test(text)) {
		user.token_version += 1;
		return [{ token_version: user.token_version }];
	}
	if (/SELECT token_version FROM users/.test(text)) return [{ token_version: user.token_version }];
	if (/SELECT \* FROM users WHERE id = @id/.test(text)) return [user];
	if (/INSERT INTO refresh_tokens/.test(text)) {
		refreshRows.push({ user_id: inputs.user_id, token: inputs.token, tv: inputs.tv });
		return [];
	}
	if (/COUNT\(\*\) AS locks/.test(text)) return [{ locks: 0 }];
	if (/old\.failed_login_count/.test(text)) return [{ prev_count: 0, locked_until: null }];
	return [];
});
require('../../src/modules/audit/securityEventService').log = async () => {};
const twoFactorService = require('../../src/modules/auth/twoFactorService');

const reset2fa = () =>
	Object.assign(user, {
		totp_enabled: 0,
		totp_secret: null,
		totp_last_step: null,
		failed_login_count: 0,
		locked_until: null,
	});
const wrote = (since, re) => log.slice(since).some((q) => re.test(q.text));

test('H035: setup2FA sai / thiếu mật khẩu bị từ chối, không ghi secret', async () => {
	reset2fa();
	for (const bad of ['sai-mat-khau', '', undefined]) {
		const before = log.length;
		await assert.rejects(twoFactorService.setup2FA('U1', bad), (e) => e.statusCode === 400);
		assert.ok(!wrote(before, /UPDATE users SET totp_secret/), 'không được lưu secret mới');
	}
	const r = await twoFactorService.setup2FA('U1', PASSWORD);
	assert.ok(r.secret && r.otpauth_uri);
});

test('H035: confirm2FASetup sai mật khẩu không bật 2FA dù mã OTP đúng', async () => {
	reset2fa();
	const { secret } = await twoFactorService.setup2FA('U1', PASSWORD);
	const before = log.length;
	await assert.rejects(
		twoFactorService.confirm2FASetup(
			'U1',
			await otplib.generate({ secret, type: 'totp' }),
			'sai-mat-khau',
		),
		(e) => e.statusCode === 400,
	);
	assert.equal(user.totp_enabled, 0);
	assert.ok(!wrote(before, /totp_enabled = 'true'/));
});

test('H036: bật 2FA thu hồi mọi phiên cũ + tăng token_version, cấp phiên mới cho thiết bị hiện tại', async () => {
	reset2fa();
	refreshRows = [
		{ user_id: 'U1', token: 'phien-cu-may-khac', tv: user.token_version },
		{ user_id: 'U1', token: 'phien-cu-may-nay', tv: user.token_version },
	];
	const tvBefore = user.token_version;
	const { secret } = await twoFactorService.setup2FA('U1', PASSWORD);
	const r = await twoFactorService.confirm2FASetup(
		'U1',
		await otplib.generate({ secret, type: 'totp' }),
		PASSWORD,
		{ ip: '10.0.0.1', userAgent: 'test', remember: true },
	);
	assert.equal(r.backup_codes.length, 10);
	assert.equal(user.token_version, tvBefore + 1, 'access token cũ phải hết hiệu lực');
	// Phiên cũ không còn, chỉ còn đúng 1 phiên vừa cấp mang version mới
	assert.equal(refreshRows.length, 1);
	assert.equal(refreshRows[0].tv, user.token_version);
	assert.ok(r.access_token && r.refresh_token);
	assert.equal(r.remember, true);
	assert.equal(verifyToken('access', r.access_token).tv, user.token_version);
});

test('H035: route /2fa/setup và /2fa/verify-setup bắt buộc trường password', () => {
	const router = require('../../src/modules/auth/auth.routes');
	for (const p of ['/2fa/setup', '/2fa/verify-setup']) {
		const layer = router.stack.find((l) => l.route?.path === p && l.route.methods.post);
		assert.ok(layer, p);
		const fields = layer.route.stack.map((s) => s.handle?.builder?.fields ?? []).flat();
		assert.ok(fields.includes('password'), `${p} thiếu kiểm tra password`);
	}
});

test('H036: controller verify-setup đặt cookie refresh mới, body không chứa refresh_token', async () => {
	reset2fa();
	const { secret } = await twoFactorService.setup2FA('U1', PASSWORD);
	const ctrl = require('../../src/modules/auth/authController');
	const cookies = [];
	const res = await new Promise((resolve, reject) => {
		const r = {
			cookie: (name, value) => cookies.push([name, value]),
			status(code) {
				this.code = code;
				return this;
			},
			json: (body) => resolve({ code: r.code ?? 200, body }),
		};
		otplib.generate({ secret, type: 'totp' }).then((code) =>
			ctrl.verifySetup2FA(
				{
					user: { id: 'U1' },
					body: { code, password: PASSWORD },
					ip: '::1',
					headers: {},
					cookies: {},
					get: () => 'test',
				},
				r,
				reject,
			),
		);
	});
	assert.equal(res.code, 200);
	assert.ok(res.body.data.access_token);
	assert.equal(res.body.data.refresh_token, undefined);
	assert.ok(cookies.length >= 1, 'phải đặt cookie refresh token mới');
});
