// Tắt máy êm: request đang chạy trả lời xong, thư đang xếp hàng gửi xong, luồng SSE không giữ tiến trình.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const events = require('../../src/modules/events/eventService');
const mailQueue = require('../../src/modules/notifications/mailQueue');
const { shutdownGracefully } = require('../../src/gracefulShutdown');

test('chờ request + thư rồi mới thoát, đóng SSE', { timeout: 5000 }, async (t) => {
	const done = [];
	const exited = new Promise((resolve) => {
		t.mock.method(process, 'exit', () => resolve(done.push('exit')));
	});
	const server = http.createServer((req, res) => {
		if (req.url === '/sse') {
			res.write(':ok\n\n');
			events.addClient(res, 'U1');
			return;
		}
		// Request đang chạy lúc tắt: 100ms sau mới xong và xếp thêm 1 thư
		setTimeout(() => {
			mailQueue.enqueue('thử', async () => done.push('mail'));
			res.end('xong');
		}, 100);
		shutdownGracefully(server);
	});
	await new Promise((r) => server.listen(0, r));
	const base = `http://127.0.0.1:${/** @type {any} */ (server.address()).port}`;
	const sse = await fetch(`${base}/sse`);
	const body = await (await fetch(`${base}/cham`)).text();
	assert.equal(body, 'xong');
	assert.equal(await sse.text(), ':ok\n\n');
	await exited;
	assert.deepEqual(done, ['mail', 'exit']);
});
