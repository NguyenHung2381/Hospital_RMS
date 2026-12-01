// Hardening H039 (security-audit run-1): bộ đếm sai của thiết bị quen
// (modules/auth/trustedDeviceService.js).
//   - Dùng chung giữa các worker qua Redis: trước đây mỗi worker đếm riêng trong bộ
//     nhớ ⇒ N worker cho thiết bị sai N × ngưỡng mới bị thu hồi.
//   - Redis lỗi thì đếm trong bộ nhớ; bộ nhớ đầy thì bỏ mục ít được chạm nhất, không
//     clear() toàn bộ (thiết bị sắp chạm ngưỡng bị đưa về 0).
process.env.JWT_SECRET = 'test-secret';
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('./fakeDb');

install(async () => []); // isRevoked: chưa có sự kiện thu hồi trong DB
const events = [];
require('../../src/modules/audit/securityEventService').log = async (e) => {
	events.push(e);
};
const redis = require('../../src/config/redis');

// Redis giả dùng chung (INCR + EXPIRE trong MULTI, DEL)
const store = new Map();
let redisDown = false;
redis.multi = () => {
	const ops = [];
	const chain = {
		incr: (k) => (ops.push(['incr', k]), chain),
		expire: (k) => (ops.push(['expire', k]), chain),
		exec: async () => {
			if (redisDown) throw new Error('Redis down');
			return ops.map(([op, k]) => {
				if (op === 'incr') {
					store.set(k, (store.get(k) || 0) + 1);
					return [null, store.get(k)];
				}
				return [null, 1];
			});
		},
	};
	return chain;
};
redis.del = async (k) => {
	if (redisDown) throw new Error('Redis down');
	store.delete(k);
	return 1;
};

const SERVICE = require.resolve('../../src/modules/auth/trustedDeviceService');
// Mỗi lần nạp lại module = 1 worker riêng (bộ nhớ riêng), dùng chung Redis giả
const freshWorker = () => {
	delete require.cache[SERVICE];
	return require(SERVICE);
};

const user = { id: 'U1', username: 'nva', password_changed_at: null };
const revokedEvents = (did) =>
	events.filter((e) => e.eventType === 'device_untrusted' && e.targetId === did).length;

test('H039: 2 worker cùng đếm 1 thiết bị — thu hồi đúng ở ngưỡng tổng, không phải mỗi worker', async () => {
	redisDown = false;
	const w1 = freshWorker();
	const w2 = freshWorker();
	const device = { did: 'dev-shared' };
	const half = w1.MAX_DEVICE_FAILED_ATTEMPTS / 2;
	for (let i = 0; i < half; i++) await w1.recordDeviceFailure(device, user, null, 'sai mật khẩu');
	for (let i = 0; i < half; i++) await w2.recordDeviceFailure(device, user, null, 'sai mật khẩu');
	assert.equal(revokedEvents('dev-shared'), 1, 'phải thu hồi sau tổng số lần sai trên mọi worker');
	// Lần sai vượt ngưỡng (request đua) không ghi thêm sự kiện
	await w1.recordDeviceFailure(device, user, null, 'sai mật khẩu');
	assert.equal(revokedEvents('dev-shared'), 1);
});

test('H039: đăng nhập đúng (cấp lại device token) xóa bộ đếm dùng chung', async () => {
	redisDown = false;
	const w = freshWorker();
	const device = { did: 'dev-reset' };
	for (let i = 0; i < w.MAX_DEVICE_FAILED_ATTEMPTS - 1; i++)
		await w.recordDeviceFailure(device, user, null, 'sai mật khẩu');
	w.issueDeviceToken(user, device);
	await new Promise((r) => setImmediate(r)); // DEL chạy nền
	await w.recordDeviceFailure(device, user, null, 'sai mật khẩu');
	assert.equal(revokedEvents('dev-reset'), 0);
});

test('H039: Redis lỗi, bộ nhớ đầy — không xóa sạch bộ đếm của thiết bị đang sắp chạm ngưỡng', async () => {
	redisDown = true;
	const w = freshWorker();
	const max = w.MAX_DEVICE_FAILED_ATTEMPTS;
	// Lấp gần đầy bộ nhớ bằng các thiết bị khác
	const cap = w.MAX_TRACKED_DEVICES ?? 10000; // mã cũ không export (giá trị 10000)
	for (let i = 0; i < cap - 1; i++)
		await w.recordDeviceFailure({ did: `other-${i}` }, user, null, 'sai mật khẩu');
	const target = { did: 'dev-target' };
	for (let i = 0; i < max - 1; i++) await w.recordDeviceFailure(target, user, null, 'sai mật khẩu');
	// Thêm 1 thiết bị mới khi bộ nhớ đã đầy: mã cũ clear() toàn bộ ở đây
	await w.recordDeviceFailure({ did: 'dev-new' }, user, null, 'sai mật khẩu');
	await w.recordDeviceFailure(target, user, null, 'sai mật khẩu');
	assert.equal(revokedEvents('dev-target'), 1, 'lần sai thứ ngưỡng vẫn phải thu hồi thiết bị');
});
