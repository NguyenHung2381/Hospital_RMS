// Hardening H013 (security-audit run-1): đặt lại mật khẩu / khóa / mở tài khoản học viên
// (traineeAccountService) chỉ thao tác khi tài khoản liên kết (trainees.user_id) mang
// vai trò học viên. Liên kết lệch sang tài khoản nhân viên / quản trị (sửa tay, lỗi gộp)
// không được biến quyền trainees:* thành quyền đặt lại mật khẩu tài khoản đó.
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const LINKS = {
	HV_OK: { user_id: 'U_TR', trainee_active: true, hidden_at: null, role_code: 'trainee' },
	HV_ADMIN: { user_id: 'U_ADMIN', trainee_active: true, hidden_at: null, role_code: 'admin' },
	HV_NOROLE: { user_id: 'U_X', trainee_active: true, hidden_at: null, role_code: null },
};
const log = install(async (text, inputs) => {
	if (/FROM trainees t\s+JOIN users u/.test(text) && /t\.is_active AS trainee_active/.test(text))
		return LINKS[inputs.id] ? [LINKS[inputs.id]] : [];
	// lockAccountOf: chỉ trả user_id khi vai trò khớp @role
	if (/SELECT t\.user_id FROM trainees t/.test(text)) {
		const l = LINKS[inputs.id];
		return l && l.role_code === inputs.role ? [{ user_id: l.user_id }] : [];
	}
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
const userService = require('../../src/modules/users/userService');
const resets = [];
userService.resetPassword = async (id) => (resets.push(id), { temporary_password: 'Tmp#1' });
const svc = require('../../src/modules/training/trainees/traineeAccountService');

const userWrites = (since) => log.slice(since).filter((q) => /UPDATE users SET/.test(q.text));

test('H013: đặt lại mật khẩu — tài khoản liên kết không phải học viên ⇒ 409, không reset', async () => {
	for (const id of ['HV_ADMIN', 'HV_NOROLE']) {
		await assert.rejects(svc.resetAccountPassword(id, 'ACTOR'), (e) => e.statusCode === 409);
	}
	assert.deepEqual(resets, []);
	await svc.resetAccountPassword('HV_OK', 'ACTOR');
	assert.deepEqual(resets, ['U_TR']);
});

test('H013: khóa / mở — tài khoản liên kết không phải học viên ⇒ 409, không ghi users', async () => {
	const before = log.length;
	await assert.rejects(
		svc.setAccountActive('HV_ADMIN', false, 'ACTOR'),
		(e) => e.statusCode === 409,
	);
	await assert.rejects(
		svc.setAccountActive('HV_ADMIN', true, 'ACTOR'),
		(e) => e.statusCode === 409,
	);
	assert.equal(userWrites(before).length, 0);
	await svc.setAccountActive('HV_OK', false, 'ACTOR');
	assert.equal(userWrites(before).length, 1);
});

test('H013: xóa / ngừng hồ sơ học viên không khóa nhầm tài khoản không phải học viên', async () => {
	const before = log.length;
	await svc.lockAccountOf('HV_ADMIN', 'ACTOR');
	assert.equal(userWrites(before).length, 0);
	await svc.lockAccountOf('HV_OK', 'ACTOR');
	assert.equal(userWrites(before).length, 1);
});
