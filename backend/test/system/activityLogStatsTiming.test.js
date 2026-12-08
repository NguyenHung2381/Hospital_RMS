// Thống kê thời gian phản hồi ở trang Nhật ký hoạt động (activityLogService.getStats):
// kết nối SSE GET /api/v1/events (sống tới khi đóng tab) và request bị client hủy
// (status 499) không được kéo trung bình / p95 / chậm nhất lên — trước đây 1 kết nối
// SSE mở 1 giờ làm trung bình cả hệ thống thành hàng chục giây. Các dòng đó vẫn được
// đếm là request (và vẫn nằm trong danh sách nhật ký).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rms-audit-timing-'));
process.env.LOG_DIR = dir; // LOG_DIR đọc lúc nạp module ⇒ đặt TRƯỚC khi require
const svc = require('../../src/modules/audit/activityLogService');

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const T0 = Date.parse('2026-11-20T08:00:00.000Z');
let seq = 0;
const line = (over = {}) => {
	const ts = T0 + ++seq * 1000;
	return `${JSON.stringify({
		stream: 'audit',
		time: new Date(ts).toISOString(),
		ts,
		method: 'GET',
		path: `/api/v1/topics/DT${seq}`,
		route: '/api/v1/topics/:id',
		status_code: 200,
		duration_ms: 10,
		ip: '10.0.0.5',
		actor_id: 'NV01',
		actor_username: 'nv01',
		actor_name: 'Người Một',
		...over,
	})}\n`;
};

test('SSE và request bị hủy không tính vào thời gian phản hồi', async () => {
	fs.writeFileSync(
		path.join(dir, 'audit.2026-11-20.1.log'),
		line() +
			line({ duration_ms: 30 }) +
			// SSE: client đóng tab sau 1 giờ (499) và server tự đóng luồng (200)
			line({
				path: '/api/v1/events?ticket=[REDACTED]',
				route: '/api/v1/events/',
				status_code: 499,
				aborted: true,
				duration_ms: 3_600_000,
			}) +
			line({ path: '/api/v1/events/?ticket=x', route: '/api/v1/events/', duration_ms: 900_000 }) +
			// Request thường bị client hủy sau 20 giây
			line({
				path: '/api/v1/topics',
				route: '/api/v1/topics/',
				status_code: 499,
				duration_ms: 20_000,
			}) +
			// Lấy vé SSE là request thường — vẫn tính
			line({
				method: 'POST',
				path: '/api/v1/events/ticket',
				route: '/api/v1/events/ticket',
				duration_ms: 50,
			}),
	);

	const stats = await svc.getStats({ from: T0 });
	assert.equal(stats.totals.requests, 6, 'vẫn đếm đủ request');
	assert.equal(stats.totals.avg_ms, 30); // (10 + 30 + 50) / 3
	assert.equal(stats.totals.p95_ms, 50);
	assert.ok(
		!stats.slowest_endpoints.some((e) => e.endpoint === 'GET /api/v1/events/'),
		'kết nối SSE không nằm trong danh sách endpoint chậm',
	);
	assert.ok(stats.slowest_endpoints.every((e) => e.max_ms <= 50));
	assert.equal(stats.sessions[0].total_duration_ms, 90);
});
