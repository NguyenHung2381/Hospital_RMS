// modules/auth/authService.js với CSDL giả (test/auth/fakeDb.js):
//   - chống dò tài khoản: sai username / sai mật khẩu / TK bị khóa mà sai mật
//     khẩu đều trả cùng một lỗi;
//   - /2fa/setup không được dùng để tắt 2FA đang bật (chỉ cần access token);
//   - đổi mật khẩu phải khác mật khẩu cũ và gỡ cờ bắt buộc đổi;
//   - đăng nhập bằng mật khẩu không đạt chính sách → bật cờ bắt buộc đổi.
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const { install } = require('./fakeDb');

const HASH = bcrypt.hashSync('Dung#matkhau2026', 4);
const USERS = {
	active: {
		id: 'U1',
		username: 'active',
		email: 'active@bv.vn',
		password: HASH,
		is_active: 1,
		role_id: null,
		totp_enabled: 0,
		failed_login_count: 0,
		locked_until: null,
	},
	disabled: {
		id: 'U2',
		username: 'disabled',
		email: 'chung@bv.vn',
		password: HASH,
		is_active: 0,
		role_id: null,
		totp_enabled: 0,
		failed_login_count: 0,
		locked_until: null,
	},
	twofa: {
		id: 'U3',
		username: 'twofa',
		email: 'chung@bv.vn',
		password: HASH,
		is_active: 1,
		totp_enabled: 1,
	},
	// Đã có lượt sai (mật khẩu / mã 2FA) trước đó
	twofa_failed: {
		id: 'U4',
		username: 'twofa_failed',
		email: 'twofa_failed@bv.vn',
		password: HASH,
		is_active: 1,
		totp_enabled: 1,
		failed_login_count: 3,
		locked_until: null,
	},
	// Mật khẩu yếu đặt từ trước khi có chính sách (vd admin/admin)
	weak: {
		id: 'U5',
		username: 'weak',
		email: 'weak@bv.vn',
		password: bcrypt.hashSync('weak', 4),
		is_active: 1,
		totp_enabled: 0,
		failed_login_count: 0,
		locked_until: null,
		must_change_password: false,
	},
	admin: {
		id: 'U7',
		username: 'admin',
		email: 'admin@bv.vn',
		password: bcrypt.hashSync('admin', 4),
		is_active: 1,
		totp_enabled: 0,
		failed_login_count: 0,
		locked_until: null,
		must_change_password: false,
	},
	weak2fa: {
		id: 'U6',
		username: 'weak2fa',
		email: 'weak2fa@bv.vn',
		password: bcrypt.hashSync('weak2fa', 4),
		is_active: 1,
		totp_enabled: 1,
		failed_login_count: 0,
		locked_until: null,
		must_change_password: false,
	},
};
const byId = Object.fromEntries(Object.values(USERS).map((u) => [u.id, u]));

const log = install(async (text, inputs) => {
	if (/WHERE u\.username = @login/.test(text))
		return USERS[inputs.login] ? [USERS[inputs.login]] : [];
	if (/WHERE u\.email = @login/.test(text))
		return Object.values(USERS).filter((u) => u.email === inputs.login);
	if (/SELECT username, totp_enabled FROM users/.test(text)) return [byId[inputs.id]];
	if (/SELECT id, username, password, failed_login_count, locked_until FROM users/.test(text))
		return [byId[inputs.id]];
	if (/SELECT failed_login_count, locked_until FROM users/.test(text)) return [byId[inputs.id]];
	if (/COUNT\(\*\) AS locks/.test(text)) return [{ locks: 0 }];
	if (/old\.failed_login_count/.test(text)) return [{ prev_count: 0, locked_until: null }];
	if (/SELECT token_version/.test(text)) return [{ token_version: 0 }];
	if (/SELECT \* FROM users WHERE id = @id/.test(text)) return [byId[inputs.id]];
	return [];
});
require('../../src/modules/audit/securityEventService').log = async () => {};
const authService = require('../../src/modules/auth/authService');
const twoFactorService = require('../../src/modules/auth/twoFactorService');

const rejectsWith = async (p, status, msgRe) => {
	await assert.rejects(p, (e) => e.statusCode === status && (!msgRe || msgRe.test(e.message)));
};

test('sai username và sai mật khẩu trả cùng một lỗi 401', async () => {
	const a = await authService.login('khong_ton_tai', 'Sai#matkhau1').catch((e) => e);
	const b = await authService.login('active', 'Sai#matkhau2').catch((e) => e);
	assert.equal(a.statusCode, 401);
	assert.deepEqual({ s: a.statusCode, m: a.message }, { s: b.statusCode, m: b.message });
});

test('đăng nhập bằng email; email dùng chung nhiều tài khoản → lỗi chung 401', async () => {
	const ok = await authService.login('active@bv.vn', 'Dung#matkhau2026');
	assert.equal(ok.user?.username, 'active');
	await rejectsWith(authService.login('chung@bv.vn', 'Dung#matkhau2026'), 401, /không đúng/);
});

test('tài khoản bị vô hiệu hóa: sai mật khẩu → lỗi chung, đúng mật khẩu → mới báo vô hiệu hóa', async () => {
	await rejectsWith(authService.login('disabled', 'Sai#matkhau3'), 401, /không đúng/);
	await rejectsWith(authService.login('disabled', 'Dung#matkhau2026'), 403, /vô hiệu hóa/);
});

test('TK bật 2FA: đúng mật khẩu KHÔNG xóa bộ đếm sai (chặn dò mã 2FA bằng cách đăng nhập lại)', async () => {
	const before = log.length;
	const r = await authService.login('twofa_failed', 'Dung#matkhau2026');
	assert.equal(r.requires_2fa, true);
	assert.ok(!r.access_token);
	assert.ok(
		!log.slice(before).some((q) => /SET failed_login_count = 0/.test(q.text)),
		'bộ đếm chỉ được xóa sau khi qua bước mã 2FA',
	);
});

test('TK không bật 2FA: đúng mật khẩu thì xóa bộ đếm sai', async () => {
	USERS.active.failed_login_count = 2;
	const before = log.length;
	await authService.login('active', 'Dung#matkhau2026');
	USERS.active.failed_login_count = 0;
	assert.ok(log.slice(before).some((q) => /SET failed_login_count = 0/.test(q.text)));
});

test('/2fa/setup bị từ chối khi 2FA đang bật (không ghi đè secret)', async () => {
	const before = log.length;
	await rejectsWith(twoFactorService.setup2FA('U3', 'Dung#matkhau2026'), 409);
	assert.ok(!log.slice(before).some((q) => /UPDATE users SET totp_secret/.test(q.text)));
});

test('đổi mật khẩu: mới trùng cũ bị từ chối; hợp lệ thì gỡ must_change_password', async () => {
	await rejectsWith(
		authService.changePassword('U1', 'Dung#matkhau2026', 'Dung#matkhau2026'),
		400,
		/khác/,
	);
	const before = log.length;
	await authService.changePassword('U1', 'Dung#matkhau2026', 'Moi#matkhau2027');
	assert.ok(log.slice(before).some((q) => /must_change_password = 'false'/.test(q.text)));
});

const flagUpdates = (from) =>
	log.slice(from).filter((q) => /UPDATE users SET must_change_password = 'true'/.test(q.text));

test('mật khẩu đúng nhưng yếu (admin/admin) → bật must_change_password, không đụng hạn mật khẩu tạm', async () => {
	const before = log.length;
	const r = await authService.login('weak', 'weak');
	assert.equal(r.user.must_change_password, true);
	const updates = flagUpdates(before);
	assert.equal(updates.length, 1);
	assert.equal(updates[0].inputs.id, 'U5');
	assert.ok(!/temp_password_issued_at/.test(updates[0].text));
	// Lần sau cờ đã bật → không ghi lại
	const again = log.length;
	await authService.login('weak', 'weak');
	assert.equal(flagUpdates(again).length, 0);
	USERS.weak.must_change_password = false;
});

test('mật khẩu yếu + TK bật 2FA: cờ được ghi TRƯỚC khi trả pre-auth token', async () => {
	const before = log.length;
	const r = await authService.login('weak2fa', 'weak2fa');
	assert.equal(r.requires_2fa, true);
	assert.equal(flagUpdates(before).length, 1);
});

test('admin/admin ngoài production → không bị buộc đổi mật khẩu; production thì vẫn bị', async () => {
	const prev = process.env.NODE_ENV;
	try {
		process.env.NODE_ENV = 'development';
		const before = log.length;
		const r = await authService.login('admin', 'admin');
		assert.equal(r.user.must_change_password, false);
		assert.equal(flagUpdates(before).length, 0);

		process.env.NODE_ENV = 'production';
		const again = log.length;
		const p = await authService.login('admin', 'admin');
		assert.equal(p.user.must_change_password, true);
		assert.equal(flagUpdates(again).length, 1);
	} finally {
		process.env.NODE_ENV = prev;
		USERS.admin.must_change_password = false;
	}
});

test('mật khẩu đạt chính sách → không bật cờ bắt buộc đổi', async () => {
	const before = log.length;
	const r = await authService.login('active', 'Dung#matkhau2026');
	assert.equal(r.user.must_change_password, false);
	assert.equal(flagUpdates(before).length, 0);
});
