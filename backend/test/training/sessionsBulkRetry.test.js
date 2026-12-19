// Tạo lịch hàng loạt: mỗi buổi lưu trong giao dịch riêng, rồi mới đồng bộ phân công GV + tính
// lại tiến độ bài. Bước sau lỗi ⇒ gửi lại cùng lịch (mọi buổi đã có, không buổi mới) vẫn phải
// chạy lại 2 bước đó cho xong.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../support/txFakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};
// Kiểm trùng ngày + giờ: buổi đã commit cùng ngày ⇒ có
const fake = install((text, inputs, f) => {
	if (/SELECT 1 AS x FROM class_sessions/.test(text)) {
		const day = String(inputs.session_date);
		return f
			.written(/INSERT INTO class_sessions/)
			.some((w) => String(w.inputs.session_date) === day)
			? [{ x: 1 }]
			: [];
	}
	return undefined;
});
require('../../src/modules/training/courses/programClassService').assertClassOpen = async () => {};
const lecturers = require('../../src/modules/training/courses/lecturerAssignmentService');
lecturers.resolveSessionLecturer = async (_c, id) => id;
const synced = [];
lecturers.syncLessonsFromSessions = async (courseId, lessonIds) =>
	synced.push([courseId, lessonIds]);
const svc = require('../../src/modules/training/courses/classSessionService');

// 2026-12-07 (T2) … 2026-12-13: chọn T2 + T4 ⇒ 2 buổi
const data = {
	start_date: '2026-12-07',
	end_date: '2026-12-13',
	weekdays: [1, 3],
	start_time: '08:00',
	end_time: '10:00',
	subject_id: 'BH1',
};
const recomputeRan = () =>
	fake.log.filter((l) => /UPDATE enrollment_lessons\s+SET status/.test(l.text)).length;

test('tính lại tiến độ lỗi ⇒ gửi lại cùng lịch: không tạo trùng, vẫn đồng bộ + tính lại', async () => {
	fake.failOnce(/UPDATE enrollment_lessons\s+SET status/);
	await assert.rejects(svc.createSessionsBulk('KH1', data, 'U1'), /lỗi giả lập/);
	assert.equal(fake.written(/INSERT INTO class_sessions/).length, 2, 'buổi đã lưu từng giao dịch');
	assert.equal(synced.length, 1);

	fake.log.length = 0;
	const out = await svc.createSessionsBulk('KH1', data, 'U1');
	assert.equal(out.created, 0);
	assert.equal(out.skipped, 2);
	assert.equal(fake.written(/INSERT INTO class_sessions/).length, 2, 'không thêm buổi trùng');
	assert.deepEqual(synced.at(-1), ['KH1', ['BH1']]);
	assert.equal(synced.length, 2, 'lần gửi lại vẫn đồng bộ phân công GV');
	assert.equal(recomputeRan(), 1, 'lần gửi lại vẫn tính lại tiến độ bài');
});

test('khoảng ngày không trúng thứ nào ⇒ không chạy bước đồng bộ', async () => {
	const before = synced.length;
	fake.log.length = 0;
	const out = await svc.createSessionsBulk('KH1', { ...data, weekdays: [] }, 'U1');
	assert.equal(out.created + out.skipped, 0);
	assert.equal(synced.length, before);
	assert.equal(recomputeRan(), 0);
});

test('nhập kế hoạch tự tạo buổi: trùng chỉ khi cùng bài + loại; kèm trợ giảng', async () => {
	fake.log.length = 0;
	const out = await svc.createSessionsBulk(
		'KH1',
		{
			...data,
			start_date: '2026-12-14', // T2
			end_date: '2026-12-14',
			subject_id: 'BH2',
			session_kind: 'practice',
			lecturer_id: 'GV1',
			assistant_ids: ['GV3'],
		},
		'U1',
		{ sameLesson: true },
	);
	assert.equal(out.created, 1);
	const dup = fake.log.find((l) => /SELECT 1 AS x FROM class_sessions/.test(l.text));
	assert.match(dup.text, /COALESCE\(subject_id, ''\) = COALESCE\(@subject_id, ''\)/);
	assert.match(
		dup.text,
		/COALESCE\(session_kind, 'theory'\) = COALESCE\(@session_kind, 'theory'\)/,
	);
	const team = fake.written(/INSERT INTO session_lecturers/);
	assert.equal(team.length, 1);
	assert.match(team[0].text, /'assistant'/);
	assert.equal(team[0].inputs.ids, JSON.stringify(['GV3']));
});

test('lịch lặp theo tuần bỏ ngày nghỉ lễ (trả skipped_holidays); ngày chỉ định giữ nguyên', async () => {
	const holidaySync = require('../../src/modules/settings/holidaySync');
	const { holidayCalendar } = require('../../src/utils/classDates');
	const orig = holidaySync.currentCalendar;
	holidaySync.currentCalendar = async () => holidayCalendar({ text: '02/09/2026', auto: false });
	try {
		fake.log.length = 0;
		// 31/08 (T2) … 06/09: T2 + T4 ⇒ 31/08, 02/09 (lễ — bỏ)
		const week = { ...data, start_date: '2026-08-31', end_date: '2026-09-06', subject_id: 'BH9' };
		const out = await svc.createSessionsBulk('KH1', week, 'U1');
		assert.equal(out.created, 1);
		assert.deepEqual(out.skipped_holidays, ['2026-09-02']);
		assert.deepEqual(
			fake
				.written(/INSERT INTO class_sessions/)
				.filter((w) => w.inputs.subject_id === 'BH9')
				.map((w) => String(w.inputs.session_date)),
			['2026-08-31'],
		);
		// Ngày chỉ định (nhập kế hoạch giảng dạy) ⇒ không bỏ
		fake.log.length = 0;
		const explicit = await svc.createSessionsBulk(
			'KH1',
			{ ...week, start_time: '13:00', dates: ['2026-09-02'] },
			'U1',
		);
		assert.equal(explicit.created, 1);
		assert.deepEqual(explicit.skipped_holidays, []);
	} finally {
		holidaySync.currentCalendar = orig;
	}
});
