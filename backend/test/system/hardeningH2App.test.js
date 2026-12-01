// Hardening H2 — thứ tự middleware trong app.js.
//   H105  limiter 'api' đứng TRƯỚC body parser: client đã bị chặn không bắt server parse JSON
//   H104  GET /events chỉ được bỏ qua limiter khi vé SSE hợp lệ — vé rác bị đếm và chặn
const path = require('path');

process.env.NODE_ENV = process.env.NODE_ENV || 'test';
process.env.LOG_LEVEL = 'silent';
process.env.LOG_STDOUT = '1';
process.env.REDIS_PORT = '1';
require('dotenv').config({ path: path.join(__dirname, '../../.env'), quiet: true });
require('../../scripts/lib/static-check-env');
process.env.API_RATE_LIMIT = '3';

const test = require('node:test');
const assert = require('node:assert/strict');
const { signToken } = require('../../src/utils/keys');
// events.routes destructure verifySession lúc nạp ⇒ thay TRƯỚC khi nạp app (không chạm DB)
require('../../src/middlewares/auth').verifySession = async () => ({ error: 'stub' });
const app = require('../../src/app');

const withServer = async (fn) => {
	const server = app.listen(0, '127.0.0.1');
	await new Promise((r) => server.once('listening', r));
	const base = `http://127.0.0.1:${server.address().port}`;
	try {
		await fn(base);
	} finally {
		server.closeAllConnections?.();
		await new Promise((r) => server.close(r));
	}
};

// Bộ đếm 'api' theo IP (127.0.0.1) dùng chung cho mọi request ⇒ gom thành 1 test tuần tự.
test('H104 + H105: vé SSE rác bị đếm; request đã bị chặn không còn tới body parser', async () => {
	await withServer(async (base) => {
		const codes = [];
		for (let i = 0; i < 4; i++)
			codes.push((await fetch(`${base}/api/v1/events?ticket=rac-${i}`)).status);
		// 3 lượt đầu: vé sai ⇒ 401 từ route; lượt 4: vượt API_RATE_LIMIT=3 ⇒ 429
		assert.deepEqual(codes, [401, 401, 401, 429]);

		// Đã vượt giới hạn: JSON hỏng phải nhận 429 (limiter) chứ không phải 400 (parser chạy trước)
		const r = await fetch(`${base}/api/v1/auth/login`, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json' },
			body: '{"username": ',
		});
		assert.equal(r.status, 429);

		// Vé hợp lệ (chữ ký đúng) vẫn được bỏ qua limiter dù IP đã hết lượt
		const ticket = signToken('sse-ticket', { id: 'NV_X', tv: 0, jti: 'h104-jti' }, 60);
		const ok = await fetch(`${base}/api/v1/events?ticket=${encodeURIComponent(ticket)}`);
		assert.equal(ok.status, 401); // tới được route (verifySession giả trả lỗi), không phải 429
		await ok.body?.cancel().catch(() => {});
	});
});
