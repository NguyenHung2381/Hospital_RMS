// Số tiết giảng theo giảng viên × khóa: tách "cả kế hoạch" và "đã dạy" (hàm thuần, không cần DB).
const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize } = require('../../src/modules/training/lecturers/lecturerTeachingHoursService');

// Số buổi của giảng viên / đã diễn ra / của cả phần LT hoặc TH (PG trả numeric dạng chuỗi)
const sessions = (kind, own, past, total) => ({
	[`${kind}_sessions`]: String(own),
	[`${kind}_past_sessions`]: String(past),
	[`${kind}_lesson_sessions`]: String(total),
});
const fact = (over) => ({
	lecturer_id: 'GV1',
	course_id: 'KH1',
	course_status: 'in_progress',
	lesson_id: 'B1',
	role: 'main',
	assigned_hours: null,
	theory_hours: '4',
	practice_hours: '6',
	...sessions('theory', 0, 0, 0),
	...sessions('practice', 0, 0, 0),
	...over,
});
const hoursOf = (facts) =>
	summarize(facts).map((r) => [r.lecturer_id, r.course_id, r.taught_hours, r.planned_hours]);

test('khóa đang học: chỉ buổi đã diễn ra tính vào "đã dạy"; LT và TH tính riêng', () => {
	assert.deepEqual(
		hoursOf([
			// Dạy cả LT (4 tiết, đã dạy) và 2/3 buổi TH (6 tiết ⇒ 4), mới dạy 1 buổi TH ⇒ 2
			fact({ ...sessions('theory', 1, 1, 1), ...sessions('practice', 2, 1, 3) }),
			// Bài chưa xếp buổi, phân công nhập số tiết: mới là kế hoạch
			fact({ lesson_id: 'B2' }),
			fact({ lesson_id: 'B3', assigned_hours: 3 }),
		]),
		[['GV1', 'KH1', 6, 21]],
	);
});

test('khóa đã kết thúc: phần không gắn buổi cũng tính đã dạy; mỗi khóa 1 dòng', () => {
	const ended = { course_id: 'KH2', course_status: 'completed' };
	assert.deepEqual(
		hoursOf([
			fact({ role: null, ...sessions('theory', 1, 1, 1) }),
			fact({ ...ended }),
			fact({ ...ended, lesson_id: 'B2', assigned_hours: 3 }),
		]),
		[
			['GV1', 'KH1', 4, 4],
			['GV1', 'KH2', 13, 13],
		],
	);
});

test('trợ giảng không có tiết thì không có dòng', () => {
	assert.deepEqual(hoursOf([fact({ role: 'assistant', assigned_hours: 5 })]), []);
});
