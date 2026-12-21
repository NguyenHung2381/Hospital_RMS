// Khung giờ ca trực (utils/dutySettings): kiểm khi lưu, đọc sai / thiếu thì về mặc định
require('../../scripts/lib/static-check-env');
const { test } = require('node:test');
const assert = require('node:assert/strict');

const settings = {};
const service = require('../../src/modules/settings/systemSettingService');
service.getValue = async (key, fallback) => settings[key] ?? fallback;
let saved = null;
service.updateMany = async (values) => {
	saved = values;
	Object.assign(settings, values);
};
const duty = require('../../src/utils/dutySettings');

const DEF = { in_from: '06:00', in_to: '08:00', out_from: '20:00', out_to: '00:00', grace_min: 15 };
const check = (over) => duty.validateRule({ ...DEF, ...over });

test('validateSetting: từng khóa; khóa khác / để trống thì bỏ qua', () => {
	assert.equal(duty.validateSetting('ATTENDANCE_DUTY_OUT_FROM', '19:30'), null);
	assert.equal(duty.validateSetting('ATTENDANCE_DUTY_OUT_FROM', null), null);
	assert.equal(duty.validateSetting('DEVICE_CLEANUP_DAYS', 'x'), null);
	for (const bad of ['7:00', '24:00', 'abc'])
		assert.match(duty.validateSetting('ATTENDANCE_DUTY_IN_TO', bad), /HH:mm/);
	assert.equal(duty.validateSetting('ATTENDANCE_DUTY_GRACE_MIN', '0'), null);
	for (const bad of ['-1', '241', '1.5'])
		assert.match(duty.validateSetting('ATTENDANCE_DUTY_GRACE_MIN', bad), /0–240/);
});

test('validateRule: dấu 1 trước dấu 2, khung nào cũng phải kết thúc sau giờ bắt đầu', () => {
	assert.equal(check({}), null);
	assert.equal(check({ out_to: '23:30' }), null);
	assert.equal(check({ in_from: '16:00', in_to: '17:30' }), null);
	assert.match(check({ in_from: '04:00' }), /sớm nhất 05:00/);
	assert.match(check({ in_to: '06:00' }), /dấu 1 phải sau/);
	assert.match(check({ out_from: '08:00' }), /Dấu 2 phải sau/);
	assert.match(check({ out_to: '19:00' }), /dấu 2 phải sau/);
	assert.match(check({ out_to: '05:01' }), /dấu 2 phải sau/);
	assert.match(check({ out_to: '' }), /nhập đủ/);
	assert.match(check({ grace_min: undefined }), /nhập đủ/);
	assert.match(check({ in_from: { a: 1 } }), /HH:mm/);
});

test('getDutyRule / saveDutyRule: chưa đặt hoặc hỏng ⇒ mặc định', async () => {
	assert.deepEqual(await duty.getDutyRule(), DEF);
	const next = { ...DEF, out_from: '19:00', out_to: '01:00', grace_min: 0 };
	assert.deepEqual(await duty.saveDutyRule(next, 1), next);
	for (const key of Object.keys(saved)) assert.equal(service.isKey(key), true, key);
	settings.ATTENDANCE_DUTY_OUT_TO = 'hỏng';
	assert.deepEqual(await duty.getDutyRule(), DEF);
});
