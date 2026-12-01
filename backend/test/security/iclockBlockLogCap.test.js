// Rà bảo mật NV03 — ipGate của /iclock chạy trước bộ giới hạn tốc độ và ghi security_events
// cho mỗi IP bị chặn mới. Kẻ đổi IP liên tục (nhất là dải IPv6) từng tạo K dòng + K lần
// COUNT(*) cảnh báo dồn dập (O(K²) trên PostgreSQL dùng chung). Sau khi sửa:
//   - IPv6 gộp theo prefix /56 khi chống ghi trùng;
//   - trần chung số lần ghi / 10 phút cho mọi IP (ICLOCK_BLOCK_LOG_MAX, mặc định 30);
//   - securityAlertService: sự kiện BURST đã cảnh báo thì không chạy COUNT nữa trong 30 phút.
process.env.REDIS_PORT = '1';
process.env.LOG_LEVEL = 'silent';
process.env.ALERT_EMAILS = 'it@example.test';
delete process.env.ICLOCK_BLOCK_LOG_MAX;

const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let windowCount = 0;
const log = install(async (text) => {
	if (/COUNT\(\*\) AS n FROM security_events/.test(text)) return [{ n: windowCount }];
	return [];
});
const sent = [];
require('../../src/modules/notifications/mailService').send = async (m) => sent.push(m);

const securityEvents = require('../../src/modules/audit/securityEventService');
const events = [];
const realLog = securityEvents.log;
securityEvents.log = async (e) => events.push(e);

const guard = require('../../src/modules/attendanceDevices/iclockGuard');
const { notify } = require('../../src/modules/audit/securityAlertService');

test('NV03: blockKey gộp IPv6 theo /56, IPv4 giữ nguyên', () => {
	assert.equal(guard.blockKey('2001:db8:1:2ab::5'), guard.blockKey('2001:db8:1:2ff:1:2:3:4'));
	assert.notEqual(guard.blockKey('2001:db8:1:2ab::5'), guard.blockKey('2001:db8:1:300::1'));
	assert.equal(guard.blockKey('203.0.113.7'), '203.0.113.7');
	assert.equal(guard.blockKey(null), 'unknown');
});

test('NV03: 100 địa chỉ IPv6 trong cùng /64 chỉ ghi 1 sự kiện', async () => {
	events.length = 0;
	for (let i = 1; i <= 100; i++)
		await guard.logBlocked(`2001:db8:aa:bb::${i.toString(16)}`, null, 'outside');
	assert.equal(events.length, 1);
});

test('NV03: xoay 200 địa chỉ IPv4 khác nhau ⇒ ghi tối đa trần chung (30) trong cửa sổ', async () => {
	events.length = 0;
	for (let i = 0; i < 200; i++)
		await guard.logBlocked(`198.51.${Math.floor(i / 250)}.${i % 250}`, null, 'outside');
	assert.ok(events.length <= 30, `ghi ${events.length} sự kiện`);
	assert.ok(events.length >= 1);
});

test('NV03: cảnh báo BURST đã gửi ⇒ các sự kiện sau không chạy COUNT(*) nữa', async () => {
	securityEvents.log = realLog;
	windowCount = 50;
	log.length = 0;
	sent.length = 0;
	for (let i = 0; i < 20; i++) await notify({ eventType: 'iclock_ip_blocked', ip: `10.9.0.${i}` });
	assert.equal(sent.length, 1);
	const counts = log.filter((q) => /COUNT\(\*\) AS n FROM security_events/.test(q.text)).length;
	assert.equal(counts, 1, `chạy COUNT ${counts} lần`);
});
