// Hardening H026 (security-audit run-1): TWOFA_GRACE_DAYS phải được kiểm khi lưu ở
// Cấu hình hệ thống, và giá trị lạ đã nằm trong DB / .env không được làm hạn bật 2FA
// thành Invalid Date (so sánh với NaN luôn false ⇒ 'grace' mãi mãi).
process.env.JWT_SECRET = 'test-secret';
delete process.env.TWOFA_GRACE_DAYS;
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');
install(async () => []);
const systemSettingService = require('../../src/modules/settings/systemSettingService');
const settingRules = require('../../src/modules/settings/settingRules');
const policy = require('../../src/permissions/twoFactorPolicy');

const DAY = 24 * 60 * 60 * 1000;

test('H026: lưu TWOFA_GRACE_DAYS — chỉ nhận số nguyên 0..365', () => {
	for (const ok of ['0', '14', '365', '', null])
		assert.equal(settingRules.validate('TWOFA_GRACE_DAYS', ok), null, String(ok));
	for (const bad of ['1e20', '366', '-1', '1.5', 'abc', 'Infinity'])
		assert.ok(settingRules.validate('TWOFA_GRACE_DAYS', bad), bad);
	const { errors } = settingRules.checkMany({ TWOFA_GRACE_DAYS: '99999999999' });
	assert.ok(errors.TWOFA_GRACE_DAYS);
});

test('H026: giá trị lạ đã lưu dùng mặc định — tài khoản quá hạn vẫn bị chặn', async () => {
	assert.equal(policy.graceDays('1e20'), 14);
	assert.equal(policy.graceDays('-3'), 14);
	assert.equal(policy.graceDays('7'), 7);
	const realGet = systemSettingService.getValue;
	systemSettingService.getValue = async (k) => (k === 'TWOFA_GRACE_DAYS' ? '1e20' : 'true');
	try {
		const r = await policy.twoFactorState(
			{ userId: 'U1', totpEnabled: false, requiredSince: new Date(Date.now() - 30 * DAY) },
			new Set(['system:manage']),
		);
		assert.ok(Number.isFinite(r.deadline.getTime()), 'deadline phải là ngày hợp lệ');
		assert.equal(r.state, 'required');
	} finally {
		systemSettingService.getValue = realGet;
	}
});
