// Rà bảo mật C05 — /iclock/devicecmd (máy báo kết quả lệnh) phải qua cùng chốt với receive /
// getRequest: máy tạm khoá / chưa duyệt bị từ chối, máy vừa đổi IP (lớp 3, đang giữ lệnh) không
// được báo xong lệnh nào; và chỉ lệnh đã giao ('sent') mới nhận kết quả, lệnh 'pending' chưa tới
// máy nào thì không. Trước khi sửa: máy giả cùng serial "tiêu" được hàng đợi của máy thật
// (đánh dấu done lệnh user_upsert / clear_data chưa từng gửi).
process.env.REDIS_PORT = '1';
process.env.LOG_LEVEL = 'silent';
process.env.JWT_SECRET = 'test-secret';

const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const OLD_IP = '192.168.103.10';
const NEW_IP = '192.168.105.22';
const baseDevice = () => ({
	id: 1,
	serial_no: 'CQZ7224460123',
	status: 'active',
	purpose: 'training',
	last_ip: OLD_IP,
	prev_ip: null,
	ip_changed_at: null,
	ip_change_recent: false,
	ip_hold_active: false,
	fp_algorithm: '10',
});
let device = baseDevice();

const log = install(async (text, inputs) => {
	if (/FROM attendance_devices WHERE serial_no = @sn/.test(text)) return [{ ...device }];
	if (/UPDATE attendance_devices SET\s+last_seen_at/.test(text)) {
		if (inputs.ip_changed) {
			device.prev_ip = device.last_ip;
			device.ip_change_recent = true;
			device.ip_hold_active = true;
		}
		device.last_ip = inputs.ip ?? device.last_ip;
		return [{ ...device }];
	}
	if (/UPDATE attendance_device_commands c\s+SET status = CASE/.test(text))
		return [
			{ id: 101, kind: 'user_upsert', trainee_id: 'HV20270001', command: 'X', status: 'done' },
		];
	return [];
});

const applied = [];
require('../../src/modules/attendanceDevices/deviceSyncService').applyCompleted = async (
	id,
	done,
) => applied.push({ id, done });
require('../../src/modules/audit/securityEventService').log = async () => {};
require('../../src/modules/events/eventService').broadcast = () => {};

const service = require('../../src/modules/attendanceDevices/iclockService');

const completeCalls = () =>
	log.filter((q) => /UPDATE attendance_device_commands c\s+SET status = CASE/.test(q.text));

const reset = (patch = {}) => {
	device = { ...baseDevice(), ...patch };
	log.length = 0;
	applied.length = 0;
};

test('C05: máy tạm khoá báo kết quả lệnh ⇒ bị từ chối, không lệnh nào được đánh dấu xong', async () => {
	reset({ status: 'suspended' });
	await assert.rejects(
		service.deviceCmd(device.serial_no, 'ID=101&Return=0\nID=102&Return=0', OLD_IP),
		service.DeviceRejected,
	);
	assert.equal(completeCalls().length, 0);
	assert.equal(applied.length, 0);
});

test('C05: máy chưa duyệt (pending) báo kết quả ⇒ bị từ chối', async () => {
	reset({ status: 'pending' });
	await assert.rejects(
		service.deviceCmd(device.serial_no, 'ID=101&Return=0', OLD_IP),
		service.DeviceRejected,
	);
	assert.equal(completeCalls().length, 0);
});

test('C05: serial gọi từ IP mới (lớp 3 đang giữ lệnh) ⇒ trả OK nhưng không hoàn tất lệnh nào', async () => {
	reset();
	assert.equal(await service.deviceCmd(device.serial_no, 'ID=101&Return=0', NEW_IP), 'OK');
	assert.equal(completeCalls().length, 0);
	assert.equal(applied.length, 0);
	// Vẫn trong thời gian giữ (ip_hold_active) dù gọi lại từ IP mới
	log.length = 0;
	assert.equal(await service.deviceCmd(device.serial_no, 'ID=101&Return=0', NEW_IP), 'OK');
	assert.equal(completeCalls().length, 0);
});

test('C05: máy thật đang hoạt động ⇒ hoàn tất, và chỉ nhận lệnh đã giao (status = sent)', async () => {
	reset();
	assert.equal(await service.deviceCmd(device.serial_no, 'ID=101&Return=0', OLD_IP), 'OK');
	const calls = completeCalls();
	assert.equal(calls.length, 1);
	assert.match(calls[0].text, /c\.status = 'sent'/);
	assert.doesNotMatch(calls[0].text, /'pending'/);
	assert.equal(applied.length, 1);
});
