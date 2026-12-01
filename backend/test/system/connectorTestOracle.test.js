// Rà bảo mật C11 — nút "Gửi thử" SMTP và "Kiểm tra kết nối" ClamAV ở Cấu hình hệ thống không được
// thành công cụ dò cổng / đọc banner dịch vụ nội bộ: không trả nguyên văn lỗi nodemailer (có dòng
// chào của dịch vụ ở xa) và không phân biệt cổng đóng với cổng mở-nhưng-không-phải-clamd.
// Chạy route thật qua Express, đích là máy giả trên loopback.
process.env.REDIS_PORT = '1';
process.env.LOG_LEVEL = 'silent';
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const { install } = require('../auth/fakeDb');

let rows = [];
install(async (text) => (/SELECT \* FROM system_settings/.test(text) ? rows : []));
const auth = require('../../src/middlewares/auth');
auth.authenticate = (req, _res, next) => {
	req.user = { id: 'admin', permissions: new Set(['system_settings:manage']) };
	next();
};
auth.authorizePermission = () => (_req, _res, next) => next();
require('../../src/modules/events/eventService').broadcast = () => {};

const express = require('express');
const router = require('../../src/modules/settings/systemSettings.routes');
const svc = require('../../src/modules/settings/systemSettingService');

const BANNER = 'SSH-2.0-OpenSSH_9.6 c11-fixture-banner';
const set = async (kv) => {
	rows = Object.entries(kv).map(([setting_key, value]) => ({ setting_key, value }));
	await svc.setInternal('X_CACHE_BUST', 'x'); // xóa cache 15s của cấu hình
};
const listen = (handler) =>
	new Promise((r) => {
		const s = net.createServer(handler);
		s.listen(0, '127.0.0.1', () => r(s));
	});
const freePort = () =>
	new Promise((r) => {
		const s = net.createServer();
		s.listen(0, '127.0.0.1', () => {
			const p = /** @type {net.AddressInfo} */ (s.address()).port;
			s.close(() => r(p));
		});
	});

let server;
let base;
test.before(async () => {
	const app = express();
	app.use(express.json());
	app.use('/api/v1/system-settings', router);
	server = await new Promise((r) => {
		const s = app.listen(0, '127.0.0.1', () => r(s));
	});
	base = `http://127.0.0.1:${server.address().port}/api/v1/system-settings`;
});
test.after(() => server.close());
const post = async (p, body = {}) => {
	const r = await fetch(base + p, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(body),
	});
	return { status: r.status, json: await r.json() };
};

test('C11: /test-mail không trả banner của dịch vụ ở xa, cổng đóng/mở cùng thông báo', async () => {
	const srv = await listen((c) => c.end(`${BANNER}\r\n`));
	await set({
		SMTP_HOST: '127.0.0.1',
		SMTP_PORT: String(srv.address().port),
		SMTP_SECURE: 'false',
	});
	const open = await post('/test-mail', { to: 'probe@example.test' });
	srv.close();
	const p = await freePort();
	await set({ SMTP_HOST: '127.0.0.1', SMTP_PORT: String(p), SMTP_SECURE: 'false' });
	const closed = await post('/test-mail', { to: 'probe@example.test' });

	assert.equal(open.status, 400);
	assert.doesNotMatch(JSON.stringify(open.json), /c11-fixture-banner|OpenSSH|greeting/i);
	assert.doesNotMatch(JSON.stringify(closed.json), /ECONNREFUSED|127\.0\.0\.1|:\d{2,5}/);
	assert.equal(open.json.message, closed.json.message);
});

test('C11: /test-clamav cổng mở không phải clamd và cổng đóng trả CÙNG thông báo, không mã lỗi socket', async () => {
	const srv = await listen((c) => c.end('HTTP/1.1 400 Bad Request\r\n\r\n'));
	await set({ CLAMAV_HOST: '127.0.0.1', CLAMAV_PORT: String(srv.address().port) });
	const open = await post('/test-clamav');
	srv.close();
	const p = await freePort();
	await set({ CLAMAV_HOST: '127.0.0.1', CLAMAV_PORT: String(p) });
	const closed = await post('/test-clamav');

	assert.equal(open.status, 400);
	assert.equal(closed.status, 400);
	assert.equal(open.json.message, closed.json.message);
	assert.doesNotMatch(JSON.stringify(closed.json), /ECONNREFUSED|127\.0\.0\.1/);
	assert.doesNotMatch(JSON.stringify(open.json), /400 Bad Request|không phải máy chủ/);
});
