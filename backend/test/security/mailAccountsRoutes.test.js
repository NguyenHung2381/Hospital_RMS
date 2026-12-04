// Tài khoản gửi email (Cấu hình hệ thống → Email → Tài khoản gửi): thêm / sửa / xóa chỉ superuser
// (giao việc OTP cho tài khoản Gmail mình nắm mật khẩu = đọc được OTP của mọi người), mật khẩu
// lưu dạng mã hóa gắn id tài khoản và không bao giờ trả ra API. Chạy route thật qua Express.
process.env.REDIS_PORT = '1';
process.env.LOG_LEVEL = 'silent';
process.env.JWT_SECRET = 'test-secret';
process.env.TOTP_ENC_KEY = 'a'.repeat(64);
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

// Bảng mail_accounts giả trong bộ nhớ
let table = [];
let nextId = 1;
const pub = (r) => {
	const { pass_enc: _p, ...rest } = r;
	return rest;
};
install(async (text, inp) => {
	if (/INSERT INTO mail_accounts/.test(text)) {
		if (table.some((r) => r.email.toLowerCase() === inp.email.toLowerCase()))
			throw Object.assign(new Error('duplicate key'), { code: '23505', severity: 'ERROR' });
		const row = {
			id: nextId++,
			email: inp.email,
			pass_enc: inp.pass_enc,
			tasks: inp.tasks,
			daily_limit: inp.daily_limit,
			note: inp.note,
			is_active: inp.is_active,
		};
		table.push(row);
		return [{ id: row.id }];
	}
	if (/UPDATE mail_accounts SET/.test(text)) {
		const row = table.find((r) => r.id === inp.id);
		for (const k of ['email', 'pass_enc', 'tasks', 'daily_limit', 'note', 'is_active'])
			if (k in inp && new RegExp(`\\b${k} = @${k}`).test(text)) row[k] = inp[k];
		return [];
	}
	if (/DELETE FROM mail_accounts/.test(text)) {
		table = table.filter((r) => r.id !== inp.id);
		return [];
	}
	if (/SELECT id, email, pass_enc/.test(text)) return table;
	if (/FROM mail_accounts WHERE id = @id/.test(text))
		return table.filter((r) => r.id === inp.id).map(pub);
	if (/FROM mail_accounts/.test(text)) return table.map(pub);
	return [];
});

let perms = new Set(['system_settings:manage']);
const auth = require('../../src/middlewares/auth');
auth.authenticate = (req, _res, next) => {
	req.user = { id: 'admin', permissions: perms };
	next();
};
auth.authorizePermission = () => (_req, _res, next) => next();
require('../../src/modules/events/eventService').broadcast = () => {};

const express = require('express');
const router = require('../../src/modules/settings/mailAccounts.routes');
const mailAccountService = require('../../src/modules/notifications/mailAccountService');

let server;
let base;
test.before(async () => {
	const app = express();
	app.use(express.json());
	app.use('/api/v1/system-settings/mail-accounts', router);
	app.use(require('../../src/middlewares/errorHandler').errorHandler);
	server = await new Promise((r) => {
		const s = app.listen(0, '127.0.0.1', () => r(s));
	});
	base = `http://127.0.0.1:${server.address().port}/api/v1/system-settings/mail-accounts`;
});
test.after(() => server.close());

const call = async (method, p = '', body = undefined) => {
	const r = await fetch(base + p, {
		method,
		headers: { 'content-type': 'application/json' },
		body: body ? JSON.stringify(body) : undefined,
	});
	return { status: r.status, body: await r.json() };
};

test('người chỉ có system_settings:manage xem được nhưng không thêm / sửa / xóa được', async () => {
	perms = new Set(['system_settings:manage']);
	assert.equal((await call('GET')).status, 200);
	const r = await call('POST', '', { email: 'otp@gmail.com', password: 'abcd', tasks: ['OTP'] });
	assert.equal(r.status, 403);
	assert.equal((await call('PUT', '/1', { tasks: [] })).status, 403);
	assert.equal((await call('DELETE', '/1')).status, 403);
	assert.equal(table.length, 0);
});

test('superuser thêm tài khoản: mật khẩu mã hóa, bỏ khoảng trắng, không trả ra API; trùng email ⇒ 409', async () => {
	perms = new Set(['system:manage']);
	const r = await call('POST', '', {
		email: 'otp@gmail.com',
		password: 'abcd efgh ijkl mnop',
		tasks: ['OTP', 'DEFAULT'],
		daily_limit: 300,
	});
	assert.equal(r.status, 201);
	assert.deepEqual(r.body.data.tasks, ['OTP', 'DEFAULT']);
	assert.equal(r.body.data.status.daily_limit, 300);
	assert.ok(!JSON.stringify(r.body).includes('abcd'));
	assert.ok(!('pass_enc' in r.body.data));
	assert.ok(table[0].pass_enc.startsWith('v2:'));
	mailAccountService.invalidate();
	const [loaded] = await mailAccountService.loadActive();
	assert.equal(loaded.pass, 'abcdefghijklmnop');

	const list = await call('GET');
	assert.ok(!JSON.stringify(list.body).includes('pass'));
	assert.ok(list.body.data.tasks.some((t) => t.key === 'OTP'));

	assert.equal((await call('POST', '', { email: 'OTP@gmail.com', password: 'x' })).status, 409);
});

test('dữ liệu sai bị từ chối: email, việc không có, hạn mức ngoài khoảng, thiếu mật khẩu', async () => {
	perms = new Set(['system:manage']);
	for (const body of [
		{ email: 'khong-phai-email', password: 'x' },
		{ email: 'a@gmail.com', password: 'x', tasks: ['XOA_DB'] },
		{ email: 'a@gmail.com', password: 'x', daily_limit: 0 },
		{ email: 'a@gmail.com', password: '' },
		{ email: 'a@gmail.com', password: 'x', smtp_host: 'evil host; rm' },
		{ email: 'a@gmail.com', password: 'x', smtp_port: 70000 },
		{ email: 'a@gmail.com', password: 'x', smtp_secure: 'tls' },
	])
		assert.equal((await call('POST', '', body)).status, 400, JSON.stringify(body));
});

test('sửa: mật khẩu để trống giữ nguyên; tạm ngưng thì không còn được dùng để gửi; xóa', async () => {
	perms = new Set(['system:manage']);
	const before = table[0].pass_enc;
	const r = await call('PUT', '/1', { password: '', tasks: ['BROADCAST'], is_active: false });
	assert.equal(r.status, 200);
	assert.deepEqual(r.body.data.tasks, ['BROADCAST']);
	assert.equal(table[0].pass_enc, before);
	assert.deepEqual(await mailAccountService.loadActive(), []);
	assert.equal((await call('DELETE', '/1')).status, 200);
	assert.equal((await call('PUT', '/1', { note: 'x' })).status, 404);
});
