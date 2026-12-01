// H029: mật khẩu SMTP gắn với cả điểm kết nối (host + port + secure), không chỉ host.
// Đổi port / kiểu mã hoá (vd sang cổng 25 không TLS) thì mật khẩu DB bị xóa như khi đổi host,
// và mật khẩu .env chỉ dùng khi cả ba khớp .env.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const rows = new Map();
install(async (text, inputs) => {
	if (/SELECT \* FROM system_settings/.test(text))
		return [...rows].map(([setting_key, value]) => ({ setting_key, value }));
	const sel = text.match(/SELECT value FROM system_settings WHERE setting_key = '(\w+)'/);
	if (sel) return rows.has(sel[1]) ? [{ value: rows.get(sel[1]) }] : [];
	if (/INSERT INTO system_settings/.test(text)) rows.set(inputs.key, inputs.value);
	else if (/SET value = NULL.*'SMTP_PASS'/s.test(text)) rows.set('SMTP_PASS', null);
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
const svc = require('../../src/modules/settings/systemSettingService');

// Xóa bảng giả + cache 15s của service (update() đặt cache = null)
const resetEnv = async () => {
	rows.clear();
	await svc.update('SMTP_FROM_NAME', '', 'admin');
	process.env.SMTP_HOST = 'smtp.benhvien.vn';
	process.env.SMTP_PORT = '587';
	delete process.env.SMTP_SECURE;
	process.env.SMTP_PASS = '';
};

test('đổi SMTP_PORT ⇒ mật khẩu DB bị xóa; lưu lại cùng port thì giữ', async () => {
	await resetEnv();
	await svc.update('SMTP_PASS', 'db-secret', 'admin');
	await svc.update('SMTP_PORT', '587', 'admin'); // = .env ⇒ không đổi điểm kết nối
	assert.equal(await svc.smtpPassword(), 'db-secret');

	await svc.update('SMTP_PORT', '25', 'admin');
	assert.equal(await svc.smtpPassword(), undefined);
});

test('đổi SMTP_SECURE ⇒ mật khẩu DB bị xóa', async () => {
	await resetEnv();
	await svc.update('SMTP_PASS', 'db-secret', 'admin');
	await svc.update('SMTP_SECURE', 'ssl', 'admin');
	assert.equal(await svc.smtpPassword(), undefined);
});

test('updateMany: đổi port kèm mật khẩu mới cùng lần lưu ⇒ giữ mật khẩu mới', async () => {
	await resetEnv();
	rows.set('SMTP_PASS', 'old');
	// SMTP_PASS đứng trước trong object: vẫn phải ghi SAU khóa điểm kết nối
	await svc.updateMany({ SMTP_PASS: 'new', SMTP_PORT: '465', SMTP_SECURE: 'ssl' }, 'admin');
	assert.equal(await svc.smtpPassword(), 'new');
});

test('mật khẩu .env chỉ dùng khi host + port + secure đều khớp .env', async () => {
	await resetEnv();
	process.env.SMTP_PASS = 'env-secret';
	assert.equal(await svc.smtpPassword(), 'env-secret');

	await svc.update('SMTP_PORT', '25', 'admin');
	assert.equal(await svc.smtpPassword(), undefined);
	await svc.update('SMTP_PORT', '', 'admin');
	assert.equal(await svc.smtpPassword(), 'env-secret');

	await svc.update('SMTP_SECURE', 'ssl', 'admin');
	assert.equal(await svc.smtpPassword(), undefined);
});
