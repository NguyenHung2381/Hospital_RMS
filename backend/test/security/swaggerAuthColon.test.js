// H007: swaggerAuth tách Basic credentials theo dấu ':' ĐẦU TIÊN (RFC 7617) — mật khẩu chứa ':'
// vẫn đăng nhập được; thiếu cấu hình SWAGGER_USER/PASS thì luôn từ chối.
const test = require('node:test');
const assert = require('node:assert/strict');
const swaggerAuth = require('../../src/middlewares/swaggerAuth');

const call = (user, pass) => {
	const req = {
		headers: { authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}` },
	};
	let status = 200;
	let nextCalled = false;
	const res = { set: () => res, status: (s) => ((status = s), res), send: () => res };
	swaggerAuth(req, res, () => (nextCalled = true));
	return nextCalled ? 200 : status;
};

test('mật khẩu chứa dấu ":" đăng nhập được; sai mật khẩu bị từ chối', () => {
	process.env.SWAGGER_USER = 'admin';
	process.env.SWAGGER_PASS = 'a:b:c';
	assert.equal(call('admin', 'a:b:c'), 200);
	assert.equal(call('admin', 'a'), 401);
	assert.equal(call('admin', 'a:b'), 401);
});

test('chưa cấu hình SWAGGER_USER/PASS ⇒ luôn 401 (không so với chuỗi "undefined")', () => {
	delete process.env.SWAGGER_USER;
	delete process.env.SWAGGER_PASS;
	assert.equal(call('undefined', 'undefined'), 401);
});
