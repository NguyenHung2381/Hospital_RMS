const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sessionShifts } = require('../../src/modules/attendanceDevices/sessionShifts');

const OPTS = { earlyMin: 30, lateAfterMin: 15 };
const MORNING = {
	session_id: 'S1',
	start_time: '07:30',
	end_time: '11:30',
	name: 'Hồi sức cơ bản',
};
const AFTERNOON = { session_id: 'S2', start_time: '13:30', end_time: '17:00', name: null };

test('buổi học thành ca: giờ vào / ra, đúng giờ', () => {
	const [s] = sessionShifts([MORNING], ['07:25', '11:35'], OPTS);
	assert.equal(s.source, 'session');
	assert.equal(s.session_id, 'S1');
	assert.equal(s.shift_name, 'Hồi sức cơ bản');
	assert.equal(s.shift_start, '07:30');
	assert.equal(s.shift_end, '11:30');
	assert.equal(s.check_in, '07:25');
	assert.equal(s.check_out, '11:35');
	assert.equal(s.late_min, null);
	assert.equal(s.early_min, null);
	assert.equal(s.missing_out, false);
	assert.equal(s.absent, false);
});

test('đi muộn / về sớm quá ngưỡng mới tính', () => {
	const [ok] = sessionShifts([MORNING], ['07:45', '11:15'], OPTS);
	assert.equal(ok.late_min, null);
	assert.equal(ok.early_min, null);
	const [bad] = sessionShifts([MORNING], ['07:50', '11:00'], OPTS);
	assert.equal(bad.late_min, 20);
	assert.equal(bad.early_min, 30);
});

test('2 buổi trong ngày: lượt chấm chia đúng buổi, buổi không chấm = vắng', () => {
	const both = sessionShifts([AFTERNOON, MORNING], ['07:28', '11:40', '13:20', '17:05'], OPTS);
	assert.deepEqual(
		both.map((s) => [s.session_id, s.check_in, s.check_out]),
		[
			['S1', '07:28', '11:40'],
			['S2', '13:20', '17:05'],
		],
	);
	assert.equal(both[1].shift_name, 'Buổi chiều');
	const onlyMorning = sessionShifts([MORNING, AFTERNOON], ['07:28', '11:40'], OPTS);
	assert.equal(onlyMorning[1].absent, true);
	assert.equal(onlyMorning[1].check_in, null);
});

test('chỉ chấm 1 lần / chấm lặp ⇒ chưa chấm ra khi buổi đã qua', () => {
	const [s] = sessionShifts([MORNING], ['07:30', '07:32'], OPTS);
	assert.equal(s.check_in, '07:30');
	assert.equal(s.check_out, null);
	assert.equal(s.missing_out, true);
});

test('hôm nay: đang trong buổi thì chưa tính chưa chấm ra / vắng', () => {
	const now = 9 * 60;
	const [inSession, later] = sessionShifts([MORNING, AFTERNOON], ['07:30'], {
		...OPTS,
		nowMin: now,
	});
	assert.equal(inSession.missing_out, false);
	assert.equal(later.absent, false);
	assert.equal(later.check_in, null);
});

test('chấm sau giờ kết thúc mà chưa vào thì không nhận; buổi không có giờ bị bỏ qua', () => {
	const list = sessionShifts(
		[MORNING, { session_id: 'S3', start_time: null, end_time: null }],
		['12:00'],
		OPTS,
	);
	assert.equal(list.length, 1);
	assert.equal(list[0].absent, true);
});

test('buổi không ghi giờ kết thúc: coi như 4 tiếng', () => {
	const [s] = sessionShifts(
		[{ session_id: 'S4', start_time: '08:00', end_time: null }],
		['08:00', '12:00'],
		OPTS,
	);
	assert.equal(s.shift_end, '12:00');
	assert.equal(s.early_min, null);
});
