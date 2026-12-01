// Rà bảo mật NV05 — THAY ĐỔI CHÍNH SÁCH: máy chủ SMTP (SMTP_HOST/PORT/USER/SECURE) và công tắc
// MAIL_ENABLED chỉ superuser (system:manage) được ĐỔI. Mã OTP quên mật khẩu đi qua máy chủ này —
// người chỉ có system_settings:manage (giao được cho vai trò thường) trỏ SMTP về máy mình là đọc
// được OTP của mọi tài khoản, kể cả superuser. Giữ nguyên giá trị (lưu lại trang, nhập file) vẫn cho.
process.env.REDIS_PORT = '1';
process.env.LOG_LEVEL = 'silent';
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../../src/config/db');

let store = new Map();
const makeRequest = () => {
	const inputs = {};
	const req = {
		input(name, _t, value) {
			inputs[name] = arguments.length === 2 ? _t : value;
			return req;
		},
		async query(text) {
			if (/SELECT (\*|setting_key, value) FROM system_settings/.test(text))
				return { recordset: [...store].map(([setting_key, value]) => ({ setting_key, value })) };
			if (/SELECT value FROM system_settings WHERE setting_key = 'SMTP_HOST'/.test(text))
				return { recordset: store.has('SMTP_HOST') ? [{ value: store.get('SMTP_HOST') }] : [] };
			if (/INSERT INTO system_settings/.test(text)) store.set(inputs.key, inputs.value);
			if (/SET value = NULL.*'SMTP_PASS'/s.test(text)) store.set('SMTP_PASS', null);
			return { recordset: [] };
		},
	};
	return req;
};
db.getPool = async () => ({ request: makeRequest });
db.lockResource = async () => true;
db.withTransaction = async (fn) => fn({ request: makeRequest });
require('../../src/modules/events/eventService').broadcast = () => {};

let perms = new Set(['system_settings:manage']);
const auth = require('../../src/middlewares/auth');
auth.authenticate = (req, _res, next) => {
	req.user = { id: 'U1', permissions: perms };
	next();
};
auth.authorizePermission = () => (_req, _res, next) => next();

const express = require('express');
const router = require('../../src/modules/settings/systemSettings.routes');

let server;
let base;
test.before(async () => {
	const app = express();
	app.use(express.json());
	app.use('/s', router);
	server = await new Promise((r) => {
		const s = app.listen(0, '127.0.0.1', () => r(s));
	});
	base = `http://127.0.0.1:${server.address().port}/s`;
});
test.after(() => server.close());
const put = async (p, body) => {
	const r = await fetch(base + p, {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
	return { status: r.status, json: await r.json() };
};
const seed = () => {
	store = new Map([
		['SMTP_HOST', 'smtp.bv.vn'],
		['SMTP_PORT', '587'],
		['MAIL_ENABLED', 'false'],
		['SMTP_FROM_NAME', 'BV'],
	]);
};

test('NV05: system_settings:manage (không superuser) đổi SMTP_HOST qua PUT /:key ⇒ 403, không ghi', async () => {
	seed();
	perms = new Set(['system_settings:manage']);
	const r = await put('/SMTP_HOST', { value: 'attacker.example.test' });
	assert.equal(r.status, 403);
	assert.equal(store.get('SMTP_HOST'), 'smtp.bv.vn');
	for (const [key, value] of [
		['SMTP_PORT', '2525'],
		['SMTP_USER', 'x@example.test'],
		['SMTP_SECURE', 'true'],
		['MAIL_ENABLED', 'true'],
	]) {
		assert.equal((await put(`/${key}`, { value })).status, 403, key);
		assert.notEqual(store.get(key), value, key);
	}
});

test('NV05: lưu hàng loạt có khóa SMTP bị đổi ⇒ 403 cả lô, không lưu gì', async () => {
	seed();
	perms = new Set(['system_settings:manage']);
	const r = await put('/', { values: { SMTP_FROM_NAME: 'Mới', MAIL_ENABLED: 'true' } });
	assert.equal(r.status, 403);
	assert.ok(r.json.errors?.MAIL_ENABLED);
	assert.equal(store.get('SMTP_FROM_NAME'), 'BV');
	assert.equal(store.get('MAIL_ENABLED'), 'false');
});

test('NV05: giữ nguyên giá trị SMTP (lưu lại cả trang) và khóa thường vẫn lưu được', async () => {
	seed();
	perms = new Set(['system_settings:manage']);
	const r = await put('/', {
		values: { SMTP_HOST: 'smtp.bv.vn', SMTP_PORT: '587', SMTP_USER: '', SMTP_FROM_NAME: 'Mới' },
	});
	assert.equal(r.status, 200, JSON.stringify(r.json));
	assert.equal(store.get('SMTP_FROM_NAME'), 'Mới');
});

test('NV05: superuser (system:manage) vẫn đổi được máy chủ SMTP và bật email', async () => {
	seed();
	perms = new Set(['system:manage']);
	assert.equal((await put('/SMTP_HOST', { value: 'smtp2.bv.vn' })).status, 200);
	assert.equal(store.get('SMTP_HOST'), 'smtp2.bv.vn');
	assert.equal((await put('/', { values: { MAIL_ENABLED: 'true' } })).status, 200);
	assert.equal(store.get('MAIL_ENABLED'), 'true');
});
