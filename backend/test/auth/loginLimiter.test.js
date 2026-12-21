// Giới hạn đăng nhập / nhập mã 2 lớp theo IP chỉ đếm lần SAI: cả lớp thi đi chung 1 IP vẫn đăng nhập
// được kể cả khi bấm cùng lúc, kẻ dò vẫn bị chặn sau 50 lần sai (mã 2 lớp: 10).
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

const ctrl = require('../../src/modules/auth/authController');
// Trả lời chậm như bcrypt thật: các lượt bấm cùng lúc đều đang dở
ctrl.login = async (req, res) => {
	await new Promise((resolve) => setTimeout(resolve, 100));
	res.status(req.body.password === 'dung' ? 200 : 401).json({});
};
ctrl.verify2FA = (req, res) => res.status(req.body.code === 'dung' ? 200 : 401).json({});
const app = express();
app.use(express.json());
app.use('/auth', require('../../src/modules/auth/auth.routes'));
const server = app.listen(0);
test.after(() => server.close());

const post = async (path, body) =>
	(
		await fetch(`http://127.0.0.1:${/** @type {any} */ (server.address()).port}/auth/${path}`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify(body),
		})
	).status;
const login = (password) => post('login', { username: 'nva', password });
const verify = (code) => post('2fa/verify', { pre_auth_token: 't', code });
const times = (n, fn) => Promise.all(Array.from({ length: n }, fn));

test('40 người cùng IP đăng nhập đúng cùng lúc đều qua, 2 đợt; lần sai thứ 51 bị 429', async () => {
	for (let i = 0; i < 2; i++)
		assert.deepEqual(new Set(await times(40, () => login('dung'))), new Set([200]));
	assert.deepEqual(new Set(await times(50, () => login('sai'))), new Set([401]));
	assert.equal(await login('sai'), 429);
});

test('mã 2 lớp: 30 lần đúng cùng IP đều qua; lần sai thứ 11 bị 429', async () => {
	for (let i = 0; i < 30; i++) assert.equal(await verify('dung'), 200);
	for (let i = 0; i < 10; i++) assert.equal(await verify('sai'), 401);
	assert.equal(await verify('sai'), 429);
});
