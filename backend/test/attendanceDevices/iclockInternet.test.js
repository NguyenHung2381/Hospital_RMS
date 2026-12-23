// Máy chấm công bật "Cho phép qua Internet" (attendance_devices.allow_internet): được gọi từ IP
// công cộng, gửi lượt chấm và nhận tên học viên. Giao thức không có mật khẩu nên phải chắc: máy
// khác vẫn bị chặn, vân tay không đi qua Internet theo cả hai chiều.
process.env.REDIS_PORT = '1';
process.env.LOG_LEVEL = 'silent';
process.env.JWT_SECRET = 'test-secret';
delete process.env.ICLOCK_ALLOWED_CIDRS;

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { install } = require('../auth/fakeDb');

const PUBLIC_A = '203.0.113.7';
const PUBLIC_B = '198.51.100.9';
const LAN = '192.168.103.10';
const SN = 'INTERNET0001';
const baseDevice = () => ({
	id: 1,
	serial_no: SN,
	status: 'active',
	purpose: 'training',
	allow_internet: true,
	last_ip: PUBLIC_A,
	prev_ip: PUBLIC_B,
	ip_change_recent: true,
	ip_hold_active: false,
	operlog_stamp: '5',
});
let device = baseDevice();

const log = install(async (text) => {
	if (/SELECT serial_no FROM attendance_devices WHERE allow_internet/.test(text))
		return [{ serial_no: SN }];
	if (/FROM attendance_devices WHERE serial_no = @sn/.test(text))
		return device ? [{ ...device }] : [];
	if (/FROM attendance_devices WHERE id = @id/.test(text)) return [{ ...device }];
	if (/UPDATE attendance_devices SET\s+last_seen_at/.test(text)) return [{ ...device }];
	if (/INSERT INTO attendance_punches/.test(text)) return [{ id: 9 }];
	if (/FROM attendance_devices\s+WHERE status = 'active'/.test(text)) return [{ ...device }];
	return [];
});

const savedFingers = [];
const PIN = '20270001';
require('../../src/config/db').lockResource = async () => true;
require('../../src/utils/deviceSettings').getDeviceSettings = async () => ({
	cleanupDays: 30,
	fpSync: true,
});
require('../../src/modules/attendanceDevices/desiredTrainees').desiredTrainees = async () => [
	{ trainee_id: `HV${PIN}`, full_name: 'Nguyễn Văn A' },
];
const matched = [];
const M = '../../src/modules/attendanceDevices/';
require(`${M}fingerprintService`).saveFromDevice = async (_d, f) => savedFingers.push(f);
const fp = require(`${M}fingerprintService`);
fp.fingerMeta = async () => new Map([[`HV${PIN}`, [{ fingerIndex: 0, hash: 'h', algo: null }]]]);
fp.loadTemplates = async () => ({
	get: async () => ({ size: 4, valid: 1, template: 'A'.repeat(200) }),
});
require(`${M}punchMatcher`).matchPunches = async (ids) => matched.push(ids);
require(`${M}deviceSyncService`).requestSync = () => {};
require('../../src/modules/audit/securityEventService').log = async () => {};
require('../../src/modules/events/eventService').broadcast = () => {};
require('../../src/middlewares/moduleGuard').requireModule = () => (_req, _res, next) => next();

const service = require(`${M}iclockService`);
const admin = require(`${M}deviceAdminService`);
const protocol = require(`${M}iclockProtocol`);

const ran = (re) => log.filter((q) => re.test(q.text)).length;
const reset = (patch = {}) => {
	device = { ...baseDevice(), ...patch };
	log.length = 0;
	savedFingers.length = 0;
	matched.length = 0;
};
const ATTLOG = '20270001\t2026-12-23 07:30:00\t0\t1\t0\t0';

test('Qua router: chỉ serial được bật mới vào được từ IP công cộng', async () => {
	reset();
	const app = express();
	app.set('trust proxy', 1);
	app.use('/iclock', require(`${M}iclock.routes`));
	const server = app.listen(0);
	await new Promise((r) => server.once('listening', r));
	const { port } = /** @type {import('net').AddressInfo} */ (server.address());
	const call = (path) =>
		fetch(`http://127.0.0.1:${port}/iclock${path}`, { headers: { 'X-Forwarded-For': PUBLIC_A } });
	try {
		assert.equal((await call(`/cdata?SN=${SN}`)).status, 200);
		assert.equal((await call('/cdata?SN=OTHER0001')).status, 403);
		assert.equal((await call('/cdata')).status, 403);
		// Request lạ không kéo theo truy vấn CSDL riêng: danh sách chỉ đọc 1 lần trong 30 giây
		assert.equal(ran(/WHERE allow_internet AND status = 'active'/), 1);
		// Vừa tắt trong CSDL (bộ nhớ của ipGate còn cũ) ⇒ vẫn bị chặn
		device.allow_internet = false;
		assert.equal((await call(`/cdata?SN=${SN}`)).status, 403);
	} finally {
		server.close();
	}
});

test('Máy lạ từ Internet không tạo được dòng chờ duyệt', async () => {
	reset();
	device = null;
	await assert.rejects(service.handshake('NEW0001', {}, PUBLIC_A), service.DeviceRejected);
	assert.equal(ran(/INSERT INTO attendance_devices/), 0);
});

test('Lượt chấm được lưu; IP đổi qua lại không làm máy bị tạm khoá', async () => {
	reset();
	assert.equal(await service.receive(SN, { table: 'ATTLOG' }, ATTLOG, PUBLIC_B), 'OK: 1');
	assert.deepEqual(matched, [[9]]);
	assert.equal(ran(/SET status = 'suspended'/), 0);
});

test('Vân tay gửi lên bị bỏ, không ghi stamp (tắt chế độ này máy gửi lại)', async () => {
	reset();
	const body = 'FP PIN=20270001\tFID=0\tSize=4\tValid=1\tTMP=AAAA';
	for (const ip of [PUBLIC_A, LAN])
		assert.equal(await service.receive(SN, { table: 'OPERLOG', OpStamp: '99' }, body, ip), 'OK');
	assert.equal(savedFingers.length, 0);
	assert.equal(ran(/SET operlog_stamp/), 0);
});

test('Chỉ giao lệnh thêm / xóa học viên, kể cả khi gọi từ mạng viện', async () => {
	for (const ip of [PUBLIC_A, LAN]) {
		reset();
		await service.getRequest(SN, {}, ip);
		const take = log.filter((q) => /SET status = 'sent'/.test(q.text));
		assert.equal(take.length, 1);
		assert.match(take[0].text, /AND kind IN \('user_upsert', 'user_delete'\)/);
	}
	// Máy thường vẫn nhận mọi lệnh
	reset({ allow_internet: false, last_ip: LAN, prev_ip: null });
	await service.getRequest(SN, {}, LAN);
	const take = log.find((q) => /SET status = 'sent'/.test(q.text));
	assert.doesNotMatch(take.text, /kind IN/);
});

test('Đồng bộ: xếp lệnh tên, không xếp lệnh vân tay', async () => {
	const sync = require(`${M}deviceSyncService`);
	for (const [allow, kinds] of [
		[true, ['user_upsert']],
		[false, ['user_upsert', 'fp_upsert']],
	]) {
		reset({ allow_internet: allow });
		assert.equal((await sync.reconcile()).queued, kinds.length);
		const rows = log
			.filter((q) => /INSERT INTO attendance_device_commands/.test(q.text))
			.flatMap((q) => JSON.parse(q.inputs.rows));
		assert.deepEqual(
			rows.map((r) => r.kind),
			kinds,
		);
	}
});

test('Bật chế độ ⇒ hủy lệnh đang chờ; thao tác cần gửi lệnh bị từ chối', async () => {
	reset({ allow_internet: false });
	await admin.updateDevice(1, { allow_internet: true }, 'U1');
	assert.equal(ran(/UPDATE attendance_device_commands SET status = 'cancelled'/), 1);
	reset();
	await admin.updateDevice(1, { allow_internet: true, name: 'A' }, 'U1');
	assert.equal(ran(/attendance_device_commands/), 0);
	await assert.rejects(admin.pullFingerprints(1, 'U1'), { statusCode: 409 });
	await admin.resync(1, 'U1'); // gửi lại danh sách học viên thì được
});

test('Chào hỏi: máy qua Internet chỉ được yêu cầu gửi lượt chấm', () => {
	assert.match(protocol.formatOptions(baseDevice()), /^TransFlag=TransData AttLog$/m);
	assert.match(protocol.formatOptions({ serial_no: 'X' }), /EnrollFP/);
});
