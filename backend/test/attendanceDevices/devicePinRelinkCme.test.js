// H033 — relinkPin (đổi học viên của mã đã ghép) bỏ điểm danh hội nghị lấy giờ từ lượt chấm của
// mã, nhưng KHÔNG được bỏ của người đã được cấp số CME (số + giấy chứng nhận còn, điểm danh mất
// ⇒ hồ sơ lệch). Như nhánh đào tạo giữ khóa đã chốt điểm.
process.env.JWT_SECRET = 'test-secret';
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../support/txFakeDb');

const fake = install((text) => {
	if (/FROM trainees WHERE id = @id/.test(text) && /is_active/.test(text))
		return [{ id: 'HV00000002', full_name: 'Người Đúng', is_active: true }];
	if (/FROM attendance_device_pin_links[\s\S]*FOR UPDATE/.test(text))
		return [
			{
				trainee_id: 'HV00000001',
				status: 'done',
				copy_fp: false,
				old_deleted_at: null,
				fingers: '{}',
			},
		];
	if (/COUNT\(DISTINCT sp\.id\) AS n/.test(text)) return [{ n: 1 }];
	if (/UPDATE seminar_participants sp/.test(text)) return [];
	if (/^\s*SELECT full_name FROM trainees/.test(text)) return [{ full_name: 'Người Cũ' }];
	if (/^\s*(UPDATE|DELETE|INSERT)/.test(text)) return undefined;
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
require('../../src/modules/attendanceDevices/deviceSettings').getDeviceSettings = async () => ({
	cleanupDays: 7,
});
const links = require('../../src/modules/attendanceDevices/devicePinLinkService');
links.getDevice = async () => ({ id: 5, status: 'active', purpose: 'both' });
require('../../src/modules/attendanceDevices/punchMatcher').matchPunches = async () => ({});

const { relinkPin } = require('../../src/modules/attendanceDevices/devicePinRelinkService');

test('relinkPin: không bỏ điểm danh hội nghị của người đã có số CME', async () => {
	fake.reset();
	const out = await relinkPin(5, '123', 'HV00000002', { actorId: 'U1' });
	const reset = fake.log.find((l) => /UPDATE seminar_participants sp/.test(l.text));
	assert.ok(reset);
	assert.match(reset.text, /sp\.cme_seq IS NULL/);
	assert.equal(out.seminar_reset, 0);
	assert.equal(out.seminar_locked, 1);
});
