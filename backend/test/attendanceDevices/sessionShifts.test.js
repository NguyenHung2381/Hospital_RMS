// Ca buổi học trên Bảng công (attendanceDevices/sessionShifts): trạng thái lấy từ bảng
// attendance — cùng nguồn với tab Điểm danh / Chấm công của khóa (courseTimesheetService).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sessionShifts } = require('../../src/modules/attendanceDevices/sessionShifts');
const { sessionGrid } = require('../../src/modules/attendance/courseTimesheetService');

const SETTINGS = { earlyMin: 30, lateAfterMin: 15, outEarlyMin: 15, outLateMin: 60 };
const MORNING = {
	session_id: 'S1',
	start_time: '07:30',
	end_time: '11:30',
	name: 'Hồi sức cơ bản',
};
const AFTERNOON = { session_id: 'S2', start_time: '13:30', end_time: '17:00', name: null };

test('buổi học thành ca: giờ ca = giờ buổi, giờ vào / ra và trạng thái từ điểm danh', () => {
	const [s] = sessionShifts(
		[{ ...MORNING, status: 'present', in_hm: '07:25', out_hm: '11:35' }],
		SETTINGS,
	);
	assert.equal(s.source, 'session');
	assert.equal(s.session_id, 'S1');
	assert.equal(s.shift_name, 'Hồi sức cơ bản');
	assert.equal(s.shift_start, '07:30');
	assert.equal(s.shift_end, '11:30');
	assert.equal(s.check_in, '07:25');
	assert.equal(s.check_out, '11:35');
	assert.equal(s.status, 'present');
	assert.equal(s.late_min, null);
	assert.equal(s.early_min, null, 'điểm danh buổi học không có luật về sớm');
	assert.equal(s.missing_out, false);
	assert.equal(s.absent, false);
	assert.equal(s.unmarked, false);
});

test('muộn: theo trạng thái điểm danh (không tự so ngưỡng); điểm danh tay không có giờ vẫn là muộn', () => {
	const [late] = sessionShifts(
		[{ ...MORNING, status: 'late', in_hm: '07:50', out_hm: '11:31' }],
		SETTINGS,
	);
	assert.equal(late.status, 'late');
	assert.equal(late.late_min, 20);
	// Vào 07:50 mà điểm danh ghi Có mặt (vd. giảng viên sửa tay) ⇒ Bảng công theo điểm danh
	const [fixed] = sessionShifts(
		[{ ...MORNING, status: 'present', in_hm: '07:50', out_hm: '11:31' }],
		SETTINGS,
	);
	assert.equal(fixed.late_min, null);
	const [manual] = sessionShifts([{ ...MORNING, status: 'late' }], SETTINGS);
	assert.equal(manual.status, 'late');
	assert.equal(manual.late_min, null);
	assert.equal(manual.check_in, null);
});

test('vắng: theo điểm danh (kể cả vắng có phép); thiếu lượt ra khi đã hết khung chấm ra', () => {
	const [excused] = sessionShifts(
		[{ ...MORNING, status: 'absent', leave_type: 'absent' }],
		SETTINGS,
	);
	assert.equal(excused.absent, true);
	assert.equal(excused.leave_type, 'absent');
	// Bắt buộc chấm ra: chỉ có lượt vào ⇒ punchMatcher ghi Vắng; Bảng công cũng Vắng + thiếu lượt ra
	const [noOut] = sessionShifts([{ ...MORNING, status: 'absent', in_hm: '07:28' }], SETTINGS);
	assert.equal(noOut.absent, true);
	assert.equal(noOut.missing_out, true);
});

test('hôm nay: chưa hết khung chấm ra (giờ ra + DEVICE_CHECKOUT_LATE_MIN) thì chưa báo thiếu lượt ra', () => {
	const row = { ...MORNING, status: 'absent', in_hm: '07:28' };
	// 12:00 — buổi xong 11:30 nhưng còn được chấm ra tới 12:30
	assert.equal(sessionShifts([row], SETTINGS, { nowMin: 12 * 60 })[0].missing_out, false);
	assert.equal(sessionShifts([row], SETTINGS, { nowMin: 12 * 60 + 31 })[0].missing_out, true);
	// Trước đây Bảng công dùng cứng 120 phút: 13:00 vẫn chưa báo — nay theo cấu hình (60)
	assert.equal(
		sessionShifts([row], { ...SETTINGS, outLateMin: 120 }, { nowMin: 13 * 60 })[0].missing_out,
		false,
	);
});

test('chưa có dòng điểm danh: buổi đã qua ⇒ chưa điểm danh (không tự suy ra vắng); chưa tới giờ ⇒ không báo', () => {
	const both = sessionShifts([AFTERNOON, MORNING], SETTINGS, { nowMin: 12 * 60 });
	assert.deepEqual(
		both.map((s) => [s.session_id, s.unmarked, s.absent]),
		[
			['S1', true, false],
			['S2', false, false],
		],
	);
	assert.equal(both[1].shift_name, 'Buổi chiều');
});

test('buổi chưa có giờ bắt đầu ⇒ bỏ qua', () => {
	assert.deepEqual(
		sessionShifts([{ session_id: 'S9', start_time: null, end_time: null }], SETTINGS),
		[],
	);
});

test('cùng một buổi: Bảng công và tab Chấm công của khóa ra cùng trạng thái', () => {
	const today = '2026-12-19';
	const cases = [
		{ status: 'present', in_hm: '07:25', out_hm: '11:35' },
		{ status: 'late', in_hm: '07:50', out_hm: '11:35' },
		{ status: 'late' },
		{ status: 'absent', in_hm: '07:25' },
		{ status: 'absent', leave_type: 'absent' },
		{ status: null },
	];
	const toCode = (s) =>
		s.absent
			? s.leave_type === 'absent'
				? 'excused'
				: 'absent'
			: s.status === 'late'
				? 'late'
				: s.status === 'present'
					? 'present'
					: 'unmarked';
	cases.forEach((c, i) => {
		const cell = {
			enrollment_id: `GD${i}`,
			session_id: 'S1',
			date: '2026-12-18',
			start_time: MORNING.start_time,
			leave_type: null,
			in_hm: null,
			out_hm: null,
			...c,
		};
		const tabCode = sessionGrid([cell.enrollment_id], [cell], today).get(cell.enrollment_id).cells
			.S1;
		const [sheet] = sessionShifts([{ ...MORNING, ...c }], SETTINGS);
		assert.equal(toCode(sheet), tabCode, JSON.stringify(c));
		const tabTimes = sessionGrid([cell.enrollment_id], [cell], today).get(cell.enrollment_id).times
			.S1;
		if (tabTimes) assert.equal(sheet.late_min, tabTimes.late_min, `giờ muộn ${JSON.stringify(c)}`);
	});
});

test('buổi chưa đặt giờ: khung chấm ra theo ca của mẫu (ra muộn tới 18:00)', () => {
	const row = {
		session_id: 'DT1',
		start_time: '08:00',
		end_time: '15:00',
		win_in_before_min: 180,
		win_out_after_min: 180,
		win_grace_min: 0,
		status: 'absent',
		in_hm: '07:40',
	};
	// 17:30 — cấu hình máy (ra muộn 60) đã đóng lúc 16:00, nhưng ca của buổi cho chấm ra tới 18:00
	const [open] = sessionShifts([row], SETTINGS, { nowMin: 17 * 60 + 30 });
	assert.equal(open.missing_out, false);
	assert.equal(open.shift_start, '08:00');
	assert.equal(open.shift_end, '15:00');
	const [closed] = sessionShifts([row], SETTINGS, { nowMin: 18 * 60 + 1 });
	assert.equal(closed.missing_out, true);
});
