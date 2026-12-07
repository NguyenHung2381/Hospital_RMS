// 2FA (authService) với CSDL giả: chống dùng lại mã TOTP, mã khôi phục dùng
// 1 lần, pre-auth token chỉ đổi được 1 phiên, secret TOTP lưu mã hóa.
const os = require('os');
const path = require('path');
const fs = require('fs');
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rms-2fa-'));
delete process.env.TOTP_ENC_KEY;
// Có test đọc secret cũ chưa mã hóa (chế độ chuyển tiếp): đặt rõ 'false' để backend/.env
// của máy dev (SECRETBOX_REQUIRE_AAD=true) không làm đổi kết quả — dotenv không ghi đè.
process.env.SECRETBOX_REQUIRE_AAD = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const otplib = require('otplib');
const { install } = require('./fakeDb');
const secretBox = require('../../src/utils/secretBox');
const { signToken } = require('../../src/utils/keys');

const user = {
	id: 'U1',
	username: 'nva',
	is_active: 1,
	role_id: null,
	totp_enabled: 1,
	totp_secret: null,
	totp_last_step: null,
	failed_login_count: 0,
	locked_until: null,
	token_version: 0,
	password: require('bcrypt').hashSync('Dung#matkhau2026', 4),
};
let backup = []; // { hash, used }

install(async (text, inputs) => {
	if (/SELECT id, username, password, failed_login_count, locked_until FROM users/.test(text))
		return [user];
	if (/UPDATE users SET totp_secret = NULL, totp_enabled = 'false'/.test(text)) {
		Object.assign(user, { totp_secret: null, totp_enabled: 0, totp_last_step: null });
		return [];
	}
	if (/WHERE u\.id = @id/.test(text) && /totp_secret/.test(text)) return [user];
	if (/SELECT id, totp_secret, totp_enabled\b/.test(text)) return [user];
	if (/SELECT totp_enabled FROM users/.test(text)) return [user];
	if (/SET totp_last_step = @step/.test(text)) {
		const ok = user.totp_last_step === null || user.totp_last_step < inputs.step;
		if (ok) user.totp_last_step = inputs.step;
		return ok ? [{ id: user.id }] : [];
	}
	if (/UPDATE users SET totp_secret = @secret WHERE id = @id/.test(text)) {
		user.totp_secret = inputs.secret;
		return [];
	}
	if (/UPDATE users SET totp_enabled = 'true'/.test(text)) {
		user.totp_enabled = 1;
		return [];
	}
	if (/DELETE FROM user_backup_codes WHERE user_id = @user_id;/.test(text)) {
		backup = Object.keys(inputs)
			.filter((k) => /^h\d+$/.test(k))
			.map((k) => ({ hash: inputs[k], used: false }));
		return [];
	}
	if (/UPDATE user_backup_codes SET used_at/.test(text)) {
		const b = backup.find((x) => x.hash === inputs.hash && !x.used);
		if (!b) return [];
		b.used = true;
		return [{ id: 1 }];
	}
	if (/SELECT COUNT\(\*\) AS n FROM user_backup_codes/.test(text))
		return [{ n: backup.filter((b) => !b.used).length }];
	if (/COUNT\(\*\) AS locks/.test(text)) return [{ locks: 0 }];
	if (/old\.failed_login_count/.test(text)) return [{ prev_count: 0, locked_until: null }];
	if (/SELECT token_version FROM users/.test(text)) return [{ token_version: 0 }];
	if (/INSERT INTO refresh_tokens/.test(text)) return [];
	if (/SELECT \* FROM users WHERE id = @id/.test(text)) return [user];
	if (/UPDATE users SET token_version = token_version \+ 1/.test(text)) {
		user.token_version += 1;
		return [{ token_version: user.token_version }];
	}
	return [];
});
require('../../src/modules/audit/securityEventService').log = async () => {};
const twoFactorService = require('../../src/modules/auth/twoFactorService');

const preAuth = () =>
	signToken('pre-auth-2fa', { id: 'U1', rm: 0, jti: crypto.randomUUID() }, '5m');
const setSecret = async (stored) => {
	user.totp_secret = stored;
	user.totp_last_step = null;
};

// Ngữ cảnh bản mã (AAD) của secret TOTP tài khoản U1
const BOX = { purpose: secretBox.BOX_PURPOSE.TOTP, id: 'U1' };

test('secretBox: mã hóa/giải mã, phát hiện dữ liệu bị sửa, đọc được giá trị cũ chưa mã hóa', () => {
	const enc = secretBox.encrypt('JBSWY3DPEHPK3PXP', BOX);
	assert.ok(secretBox.isEncrypted(enc));
	assert.notEqual(enc, secretBox.encrypt('JBSWY3DPEHPK3PXP', BOX)); // IV ngẫu nhiên
	assert.equal(secretBox.decrypt(enc, BOX), 'JBSWY3DPEHPK3PXP');
	const tampered = enc.slice(0, -4) + (enc.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA');
	assert.throws(() => secretBox.decrypt(tampered, BOX));
	assert.equal(secretBox.decrypt('PLAINLEGACY', BOX), 'PLAINLEGACY');
	assert.ok(fs.existsSync(path.join(process.env.SECRETS_DIR, 'totp.key')));
});

test('mã TOTP đúng đăng nhập được; dùng lại đúng mã đó (phiên mới) bị từ chối', async () => {
	const secret = await otplib.generateSecret();
	await setSecret(secretBox.encrypt(secret, BOX));
	const code = await otplib.generate({ secret, type: 'totp' });
	const r = await twoFactorService.verify2FALogin(preAuth(), code);
	assert.ok(r.access_token);
	await assert.rejects(
		twoFactorService.verify2FALogin(preAuth(), code),
		(e) => e.statusCode === 401,
	);
});

test('secret cũ chưa mã hóa: đăng nhập thành công thì được mã hóa lại', async () => {
	const secret = await otplib.generateSecret();
	await setSecret(secret);
	await twoFactorService.verify2FALogin(preAuth(), await otplib.generate({ secret, type: 'totp' }));
	assert.ok(secretBox.isCurrent(user.totp_secret));
	assert.equal(secretBox.decrypt(user.totp_secret, BOX), secret);
});

test('bật 2FA trả 10 mã khôi phục; mỗi mã dùng được đúng 1 lần', async () => {
	const secret = await otplib.generateSecret();
	await setSecret(secretBox.encrypt(secret, BOX));
	user.totp_enabled = 0;
	const { backup_codes } = await twoFactorService.confirm2FASetup(
		'U1',
		await otplib.generate({ secret, type: 'totp' }),
		'Dung#matkhau2026',
	);
	assert.equal(backup_codes.length, 10);
	assert.equal(new Set(backup_codes).size, 10);
	assert.ok(backup.every((b) => !backup_codes.includes(b.hash))); // không lưu mã gốc

	const r = await twoFactorService.verify2FALogin(preAuth(), backup_codes[0].toUpperCase()); // không phân biệt hoa thường
	assert.ok(r.access_token);
	await assert.rejects(
		twoFactorService.verify2FALogin(preAuth(), backup_codes[0]),
		(e) => e.statusCode === 401,
	);
	assert.equal((await twoFactorService.get2FAStatus('U1')).backup_codes_remaining, 9);
});

test('pre-auth token chỉ đổi được 1 phiên đăng nhập', async () => {
	const secret = await otplib.generateSecret();
	await setSecret(secretBox.encrypt(secret, BOX));
	user.totp_enabled = 0;
	const codes = (
		await twoFactorService.confirm2FASetup(
			'U1',
			await otplib.generate({ secret, type: 'totp' }),
			'Dung#matkhau2026',
		)
	).backup_codes;
	const token = preAuth();
	await twoFactorService.verify2FALogin(token, codes[0]);
	await assert.rejects(twoFactorService.verify2FALogin(token, codes[1]), (e) =>
		/hết hạn/.test(e.message),
	);
});

test('mã sai định dạng / sai giá trị bị từ chối', async () => {
	await assert.rejects(
		twoFactorService.verify2FALogin(preAuth(), '000000'),
		(e) => e.statusCode === 401,
	);
	await assert.rejects(
		twoFactorService.verify2FALogin(preAuth(), 'zzzz-zzzz'),
		(e) => e.statusCode === 401,
	);
});

test('tắt 2FA: đúng mật khẩu nhưng thiếu / sai mã xác thực thì không tắt; đủ cả 2 thì tắt', async () => {
	const secret = await otplib.generateSecret();
	await setSecret(secretBox.encrypt(secret, BOX));
	user.totp_enabled = 1;
	for (const code of [undefined, '', '000000', 'zzzz-zzzz']) {
		await assert.rejects(
			twoFactorService.disable2FA('U1', 'Dung#matkhau2026', code),
			(e) => e.statusCode === 400,
		);
		assert.equal(user.totp_enabled, 1);
	}
	await assert.rejects(
		twoFactorService.disable2FA(
			'U1',
			'Sai#matkhau',
			await otplib.generate({ secret, type: 'totp' }),
		),
		(e) => e.statusCode === 400 && /Mật khẩu/.test(e.message),
	);
	await twoFactorService.disable2FA(
		'U1',
		'Dung#matkhau2026',
		await otplib.generate({ secret, type: 'totp' }),
	);
	assert.equal(user.totp_enabled, 0);
	assert.equal(user.totp_secret, null);
	user.totp_enabled = 1; // test sau giả định 2FA đang bật
});

// M-01 (run-5): chỉ mật khẩu không được tự cấp bộ mã khôi phục mới (rồi dùng nó tắt 2FA).
test('tạo lại mã khôi phục: đúng mật khẩu nhưng thiếu / sai mã thì 400, bộ mã đã lưu giữ nguyên', async () => {
	const secret = await otplib.generateSecret();
	await setSecret(secretBox.encrypt(secret, BOX));
	user.totp_enabled = 0;
	// Giữ đúng mã đã bật 2FA để phát lại bên dưới: sinh mã mới thì nếu vừa qua mốc 30 giây,
	// mã đó thuộc bước kế tiếp (chưa dùng) và được chấp nhận — test chập chờn.
	const setupOtp = await otplib.generate({ secret, type: 'totp' });
	const codes = (await twoFactorService.confirm2FASetup('U1', setupOtp, 'Dung#matkhau2026'))
		.backup_codes;
	const snapshot = JSON.stringify(backup);
	for (const code of [undefined, '', '000000', 'zzzz-zzzz']) {
		await assert.rejects(
			twoFactorService.regenerateBackupCodes('U1', 'Dung#matkhau2026', code),
			(e) => e.statusCode === 400,
		);
		assert.equal(JSON.stringify(backup), snapshot);
	}
	// Mã TOTP đã dùng (chống replay) cũng không được
	await assert.rejects(
		twoFactorService.regenerateBackupCodes('U1', 'Dung#matkhau2026', setupOtp),
		(e) => e.statusCode === 400,
	);
	assert.equal(JSON.stringify(backup), snapshot);

	// Một mã khôi phục còn hiệu lực → tạo bộ mới, bộ cũ mất hiệu lực
	const r = await twoFactorService.regenerateBackupCodes('U1', 'Dung#matkhau2026', codes[0]);
	assert.equal(r.backup_codes.length, 10);
	assert.notEqual(JSON.stringify(backup), snapshot);
	await assert.rejects(
		twoFactorService.verify2FALogin(preAuth(), codes[1]),
		(e) => e.statusCode === 401,
	);
	// Mã OTP mới (bước kế tiếp chưa dùng) cũng được chấp nhận
	user.totp_last_step = null;
	const r2 = await twoFactorService.regenerateBackupCodes(
		'U1',
		'Dung#matkhau2026',
		await otplib.generate({ secret, type: 'totp' }),
	);
	assert.equal(r2.backup_codes.length, 10);
});

test('route tạo lại mã khôi phục bắt buộc trường code', () => {
	const router = require('../../src/modules/auth/auth.routes');
	const layer = router.stack.find(
		(l) => l.route?.path === '/2fa/backup-codes' && l.route.methods.post,
	);
	assert.ok(layer);
	const fields = layer.route.stack.map((s) => s.handle?.builder?.fields ?? []).flat();
	assert.ok(fields.includes('code'));
	assert.ok(fields.includes('password'));
});

test('khóa mã hóa đã đổi: báo lỗi rõ ràng (409), không phải 500', async () => {
	const secret = await otplib.generateSecret();
	await setSecret(secretBox.encrypt(secret, BOX));
	process.env.TOTP_ENC_KEY = crypto.randomBytes(32).toString('hex');
	secretBox.reset();
	try {
		await assert.rejects(
			twoFactorService.verify2FALogin(preAuth(), '123456'),
			(e) => e.statusCode === 409,
		);
	} finally {
		delete process.env.TOTP_ENC_KEY;
		secretBox.reset();
	}
});
