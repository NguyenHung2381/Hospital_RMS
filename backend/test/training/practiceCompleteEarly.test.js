// Hoàn thành sớm (practiceCompletionService.completeEarly): học xong một phần các vòng rồi nghỉ.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};

const state = { enrollment: null, rounds: [] };
const log = install(async (text) => {
	if (/FOR UPDATE OF e/.test(text)) return state.enrollment ? [state.enrollment] : [];
	if (/FROM enrollment_rotations WHERE enrollment_id = @id ORDER BY/.test(text))
		return state.rounds;
	return [];
});
const { completeEarly } = require('../../src/modules/training/courses/practiceCompletionService');

const round = (department_name, start_date, end_date, result) => ({
	id: department_name,
	department_name,
	round_title: null,
	start_date,
	end_date,
	result,
});
const writes = () => log.filter((x) => /^\s*(DELETE|UPDATE|INSERT)/.test(x.text));

test.beforeEach(() => {
	log.length = 0;
	state.enrollment = {
		status: 'approved',
		progress_status: 'in_progress',
		start_date: '2026-01-01',
	};
	state.rounds = [
		round('Cấp cứu', '2026-01-01', '2026-03-31', 'pass'),
		round('Nội', '2099-01-01', '2099-03-31', 'pending'),
		round('Nhi', null, null, 'pending'),
	];
});

test('bỏ vòng chưa học, chốt ngày kết thúc theo vòng cuối đã học, ghi lịch sử', async () => {
	assert.deepEqual(await completeEarly('DK1', 'U1'), { removed: 2, end_date: '2026-03-31' });
	const del = writes().find((x) => /DELETE FROM enrollment_rotations/.test(x.text));
	assert.match(del.text, /result = 'pending'/);
	const upd = writes().find((x) => /UPDATE course_enrollments/.test(x.text));
	assert.match(upd.text, /progress_status = 'completed'/);
	assert.equal(upd.inputs.end, '2026-03-31');
	assert.equal(upd.inputs.total, '03 tháng');
	const ev = writes().find((x) => /course_enrollment_events/.test(x.text));
	assert.match(ev.inputs.note, /bỏ 2 vòng chưa học xong: Nội, Nhi/);
});

test('không đủ điều kiện ⇒ báo lỗi, không ghi gì', async () => {
	const cases = [
		[() => (state.rounds[0].result = 'pending'), 409, /Cấp cứu.*chưa có kết quả/],
		[() => (state.rounds[0].result = 'fail'), 409, /ít nhất 1 vòng Đạt/],
		[() => (state.enrollment.progress_status = 'completed'), 409, /đang học/],
		[() => (state.enrollment.status = 'pending'), 409, /đã duyệt/],
		[() => (state.enrollment = null), 404, /Không tìm thấy/],
	];
	for (const [change, statusCode, message] of cases) {
		const saved = structuredClone(state);
		change();
		await assert.rejects(completeEarly('DK1', 'U1'), { statusCode, message });
		Object.assign(state, saved);
	}
	assert.equal(writes().length, 0);
});
