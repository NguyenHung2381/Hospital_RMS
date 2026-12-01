// Rà bảo mật NV01 — máy chấm công chỉ dùng cho hội nghị (purpose = 'seminar') không nhận học
// viên từ máy chủ; mẫu vân tay mang mã học viên (PIN 8 số) gửi lên từ máy đó là đăng ký tại chỗ,
// không được đè mẫu thật của học viên trong trainee_fingerprints (rồi bị reconcile đồng bộ xuống
// mọi máy đào tạo). Máy 'training' / 'both' vẫn nhận như cũ.
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const log = install(async (text) => {
	if (/INSERT INTO trainee_fingerprints/.test(text)) return [{ trainee_id: 'HV20270001' }];
	return [];
});

require('../../src/modules/attendanceDevices/deviceSettings').getDeviceSettings = async () => ({
	fpSync: true,
	cleanupDays: 7,
});
require('../../src/modules/attendanceDevices/desiredTrainees').desiredTrainees = async () => [
	{ trainee_id: 'HV20270001' },
];
const pinLinks = require('../../src/modules/attendanceDevices/devicePinLinkService');
pinLinks.copyingLinks = async () => new Map();
require('../../src/modules/events/eventService').broadcast = () => {};

const fp = require('../../src/modules/attendanceDevices/fingerprintService');

const fingers = [
	{ pin: '20270001', fingerIndex: 0, size: 12, valid: 1, template: 'QVRUQUNLRVI=', majorVer: '10' },
];
const writes = () =>
	log.filter((q) => /INSERT INTO (trainee_fingerprints|attendance_device_users)/.test(q.text));

for (const purpose of ['seminar', undefined]) {
	test(`NV01: máy purpose=${purpose} gửi vân tay mã học viên ⇒ không lưu, không đè mẫu thật`, async () => {
		log.length = 0;
		const n = await fp.saveFromDevice({ id: 9, fp_algorithm: '10', purpose }, fingers);
		assert.equal(n, 0);
		assert.equal(writes().length, 0);
	});
}

for (const purpose of ['training', 'both']) {
	test(`NV01: máy purpose=${purpose} vẫn nhận vân tay học viên`, async () => {
		log.length = 0;
		const n = await fp.saveFromDevice({ id: 3, fp_algorithm: '10', purpose }, fingers);
		assert.equal(n, 1);
		assert.ok(log.some((q) => /INSERT INTO trainee_fingerprints/.test(q.text)));
	});
}
