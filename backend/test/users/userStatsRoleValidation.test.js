// Trang Tài khoản:
//   - POST / PUT /users với role_id dài hơn cột users.role_id (VARCHAR(6)) trước đây
//     rơi xuống CSDL ⇒ 500 "value too long for type character varying(6)". Nay 400.
//   - Thẻ "Mật khẩu cũ" (global_stats.pwd_warn) đếm cùng tập với job nhắc đổi mật
//     khẩu: tài khoản đang hoạt động, đã có password_changed_at, từ 90 ngày trở lên —
//     không đếm tài khoản vừa tạo (password_changed_at NULL).
// Chạy qua router + validator + controller + service thật; chỉ thay authenticate và CSDL.
process.env.JWT_SECRET = 'test-secret';
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { install } = require('../auth/fakeDb');
const db = require('../../src/config/db');

const log = install(async (text) => {
	if (/FROM roles WHERE code IS NOT NULL/.test(text))
		return [
			{ id: 'VT09', code: 'admin' },
			{ id: 'VT08', code: 'trainee' },
		];
	if (/COUNT\(\*\) AS total,\s+SUM/.test(text))
		return [{ total: 1, active: 1, inactive: 0, pwd_warn: 0 }];
	if (/SELECT COUNT\(\*\) AS total FROM users u/.test(text)) return [{ total: 0 }];
	return [];
});
db.queryAll = async (req, list) => {
	const out = [];
	for (const s of list) out.push((await req.query(s)).recordset);
	return out;
};
require('../../src/modules/forms/formConfigGuard').formConfigGuard = () => (_q, _s, n) => n();
const auth = require('../../src/middlewares/auth');
const admin = {
	id: 'NVK90000',
	role_id: 'VT09',
	department_id: 'K9',
	permissions: new Set(['users:read', 'users:create', 'users:update']),
	permissionScopes: new Map([
		['users:read', 'all'],
		['users:create', 'all'],
		['users:update', 'all'],
	]),
};
auth.authenticate = (req, _res, next) => {
	req.user = admin;
	next();
};
const router = require('../../src/modules/users/users.routes');

const app = express();
app.use(express.json());
app.use('/users', router);
app.use((err, _q, res, _n) =>
	res.status(err.statusCode || err.status || 500).json({ message: err.message }),
);
let server;
test.before(
	() =>
		new Promise((r) => {
			server = app.listen(0, '127.0.0.1', r);
		}),
);
test.after(() => server.close());

const call = async (method, path, body) => {
	const res = await fetch(`http://127.0.0.1:${server.address().port}/users${path}`, {
		method,
		headers: { 'content-type': 'application/json' },
		body: body ? JSON.stringify(body) : undefined,
	});
	return { status: res.status, body: await res.json() };
};
const writes = (from) =>
	log.slice(from).filter((q) => /INSERT INTO users|UPDATE users/.test(q.text));

test('POST /users: role_id quá 6 ký tự hoặc không phải chuỗi → 400, không ghi CSDL', async () => {
	for (const role_id of ['VT0000001', 123, ['VT09']]) {
		const before = log.length;
		const r = await call('POST', '/', { username: 'abc', full_name: 'A B C', role_id });
		assert.equal(r.status, 400, JSON.stringify(role_id));
		assert.equal(writes(before).length, 0);
	}
});

test('PUT /users/:id: role_id quá 6 ký tự → 400, không ghi CSDL', async () => {
	const before = log.length;
	const r = await call('PUT', '/NVK10001', { full_name: 'A', role_id: 'X'.repeat(50) });
	assert.equal(r.status, 400);
	assert.equal(writes(before).length, 0);
});

test('role_id hợp lệ / null / bỏ trống vẫn qua bộ kiểm tra như cũ', async () => {
	for (const body of [
		{ full_name: 'A', role_id: 'VT09' },
		{ full_name: 'A', role_id: null },
		{ full_name: 'A' },
	]) {
		const r = await call('PUT', '/NVK10001', body);
		assert.notEqual(r.status, 400, JSON.stringify(body));
	}
});

test('global_stats.pwd_warn: bỏ password_changed_at NULL, chỉ tài khoản đang hoạt động, mốc 90 ngày', async () => {
	require('../../src/modules/users/userService').invalidateStatsCache?.();
	const before = log.length;
	const r = await call('GET', '/?page=1&limit=20');
	assert.equal(r.status, 200);
	const q = log.slice(before).find((x) => /COUNT\(\*\) AS total,\s+SUM/.test(x.text));
	assert.ok(q, 'có truy vấn global_stats');
	const pwd = q.text.match(/SUM\(CASE WHEN ([\s\S]*?) THEN 1 ELSE 0 END\) AS pwd_warn/)[1];
	assert.match(pwd, /is_active = 'true'/);
	assert.match(pwd, /password_changed_at IS NOT NULL/);
	assert.ok(!/password_changed_at IS NULL/.test(pwd), 'không đếm tài khoản chưa có mốc đổi');
	assert.match(pwd, />= @pwd_max_age/);
	assert.equal(q.inputs.pwd_max_age, 90);
});
