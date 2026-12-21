process.env.LOG_LEVEL = 'silent';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const mode = require('../../src/utils/attendanceMode');
const { courseResolver } = require('../../src/modules/attendance/shiftService');

test('Kiểu chấm công: theo ca / không chấm, thiếu = theo ca', () => {
	assert.deepEqual(mode.MODES, ['shift', 'none']);
	assert.equal(mode.usesShifts('shift'), true);
	assert.equal(mode.usesShifts('none'), false);
	assert.equal(mode.usesShifts(undefined), true);
	assert.equal(mode.usesShifts(null), true);
});

test('SQL kiểu chấm công: khóa ⇒ loại hình ⇒ mặc định; mẫu ca: khóa ⇒ loại hình', () => {
	assert.equal(
		mode.courseModeSql('c'),
		"COALESCE(c.attendance_mode, (SELECT tt.attendance_mode FROM training_types tt WHERE tt.id = c.training_type_id), 'shift')",
	);
	assert.equal(
		mode.coursePatternSql('k'),
		'COALESCE(k.shift_pattern_id, (SELECT tt.shift_pattern_id FROM training_types tt WHERE tt.id = k.training_type_id))',
	);
	assert.match(mode.usesShiftsSql('c'), / <> 'none'$/);
});

const patterns = [
	{ id: 1, name: 'Mặc định', is_default: true, days: {} },
	{ id: 2, name: 'Hành chính', is_default: false, days: {} },
];
const period = (extra) => ({
	course_id: 'KH1',
	course_name: 'Khóa 1',
	start_date: '2027-01-01',
	end_date: '2027-01-31',
	...extra,
});

test('courseResolver: mẫu của khóa / loại hình (đã gộp sẵn) ⇒ mẫu đó, không có ⇒ mẫu mặc định', () => {
	const on = courseResolver([period({ shift_pattern_id: 2 })], patterns);
	assert.equal(on('2027-01-10').pattern.id, 2);
	const dflt = courseResolver([period({ shift_pattern_id: null })], patterns);
	assert.equal(dflt('2027-01-10').pattern.id, 1);
	assert.equal(dflt('2027-02-10'), null, 'ngoài thời gian khóa học');
});
