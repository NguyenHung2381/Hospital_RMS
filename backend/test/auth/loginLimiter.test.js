// Giới hạn đăng nhập theo IP chỉ đếm lần SAI: cả lớp thi đi chung 1 IP vẫn đăng nhập được,
// kẻ dò mật khẩu vẫn bị chặn sau 10 lần sai.
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');

require('../../src/modules/auth/authController').login = (req, res) =>
	res.status(req.body.password === 'dung' ? 200 : 401).json({});
const app = express();
app.use(express.json());
app.use('/auth', require('../../src/modules/auth/auth.routes'));
const server = app.listen(0);
test.after(() => server.close());

const login = async (password) =>
	(
		await fetch(`http://127.0.0.1:${/** @type {any} */ (server.address()).port}/auth/login`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ username: 'nva', password }),
		})
	).status;

test('30 lần đăng nhập đúng cùng IP đều qua; lần sai thứ 11 bị 429', async () => {
	for (let i = 0; i < 30; i++) assert.equal(await login('dung'), 200);
	for (let i = 0; i < 10; i++) assert.equal(await login('sai'), 401);
	assert.equal(await login('sai'), 429);
});
