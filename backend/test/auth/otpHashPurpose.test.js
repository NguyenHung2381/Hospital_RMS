// Hardening H051 (security-audit run-1): mã OTP quên mật khẩu (OTP đăng ký khóa đào tạo đã bỏ 2026-12)
// băm bằng khóa HMAC riêng theo mục đích (HKDF info), không dùng chung khóa
// 'backup-codes' của mã khôi phục 2FA. Mã lưu theo khóa cũ (cấp trước khi triển khai)
// còn được nhận trong 2 × TTL đầu, sau đó thì không.
const os = require('os');
const path = require('path');
const fs = require('fs');
process.env.JWT_SECRET = 'test-secret';
process.env.SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rms-otp-purpose-'));
delete process.env.TOTP_ENC_KEY;

const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('./fakeDb');

const USER = { id: 'U1', username: 'NVA_0001', full_name: 'Nguyễn Văn A', email: 'a@bv.vn' };
const resetOtps = new Map(); // user_id → { code_hash, attempts }

install(async (text, inputs) => {
	// ── quên mật khẩu ──
	if (/WHERE username = @login/.test(text)) return inputs.login === USER.username ? [USER] : [];
	if (/SELECT 1 AS x FROM password_reset_otps/.test(text)) return [];
	if (/INSERT INTO password_reset_otps/.test(text)) {
		resetOtps.set(inputs.id, { code_hash: inputs.hash, attempts: 0 });
		return [];
	}
	if (/UPDATE password_reset_otps SET attempts = attempts \+ 1/.test(text)) {
		const o = resetOtps.get(inputs.id);
		if (!o || o.attempts >= inputs.max) return [];
		o.attempts++;
		return [{ id: inputs.id, code_hash: o.code_hash }];
	}
	if (/FROM security_events/.test(text)) return [{ n: 0 }];
	return [];
});
require('../../src/modules/audit/securityEventService').log = async () => {};
require('../../src/modules/settings/systemSettingService').getValue = async () => 'true';
require('../../src/modules/auth/sessionVersion').bumpTokenVersion = async () => {};
const mailService = require('../../src/modules/notifications/mailService');
const sent = [];
mailService.isEnabled = async () => true;
mailService.renderOtpEmail = (o) => o;
mailService.send = async (m) => sent.push(m);

const secretBox = require('../../src/utils/secretBox');
const resetSvc = require('../../src/modules/auth/passwordResetService');

const flush = () => new Promise((r) => setImmediate(r));
const withClock = async (offsetMs, fn) => {
	const realNow = Date.now;
	Date.now = () => realNow() + offsetMs;
	try {
		return await fn();
	} finally {
		Date.now = realNow;
	}
};
const HOUR = 60 * 60 * 1000;

test('H051: secretBox.keyedHash tách khóa theo mục đích, mặc định giữ khóa cũ', () => {
	const P = secretBox.HASH_PURPOSE;
	const legacy = secretBox.keyedHash('123456');
	assert.equal(secretBox.keyedHash('123456', P.BACKUP_CODES), legacy);
	assert.notEqual(secretBox.keyedHash('123456', P.PASSWORD_RESET_OTP), legacy);
	assert.notEqual(secretBox.keyedHash('123456', P.REGISTRATION_EMAIL_OTP), legacy);
	assert.notEqual(
		secretBox.keyedHash('123456', P.PASSWORD_RESET_OTP),
		secretBox.keyedHash('123456', P.REGISTRATION_EMAIL_OTP),
	);
	assert.throws(() => secretBox.keyedHash('123456', 'go-nham'));
});

test('H051: OTP quên mật khẩu lưu băm theo khóa riêng và vẫn đặt lại được', async () => {
	sent.length = 0;
	await resetSvc.requestOtp(USER.username);
	await flush();
	const code = sent[0].html.code;
	const stored = resetOtps.get('U1').code_hash;
	assert.equal(stored, secretBox.keyedHash(code, secretBox.HASH_PURPOSE.PASSWORD_RESET_OTP));
	assert.notEqual(stored, secretBox.keyedHash(code), 'không dùng khóa của mã khôi phục 2FA');
	await resetSvc.resetPassword(USER.username, code, 'Moi#matkhau2027');
});

test('H051: OTP quên mật khẩu lưu theo khóa cũ — nhận trong giai đoạn chuyển tiếp, quá hạn thì không', async () => {
	resetOtps.set('U1', { code_hash: secretBox.keyedHash('654321'), attempts: 0 });
	await resetSvc.resetPassword(USER.username, '654321', 'Moi#matkhau2027');

	resetOtps.set('U1', { code_hash: secretBox.keyedHash('654321'), attempts: 0 });
	await withClock(HOUR, () =>
		assert.rejects(resetSvc.resetPassword(USER.username, '654321', 'Moi#matkhau2027'), (e) =>
			/OTP/.test(e.message),
		),
	);
});
