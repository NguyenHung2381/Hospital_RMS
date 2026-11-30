// Ghi giảng viên buổi học (sửa 1 buổi + nhập kế hoạch giảng dạy): GV chính và trợ giảng cùng
// thành / cùng hỏng; 1 dòng nhập nhiều buổi cũng vậy; buổi vừa bị xóa không được tính là đã lưu;
// đồng bộ phân công theo bài lỗi thì phải báo, không im lặng.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../support/txFakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};

// Buổi có trong DB: GONE coi như vừa bị xóa (đọc thấy nhưng UPDATE không trúng dòng nào)
const SESSIONS = {
	S1: { id: 'S1', course_id: 'KH1', subject_id: 'B1', class_id: null, lecturer_id: 'GV1' },
	S2: { id: 'S2', course_id: 'KH1', subject_id: 'B1', class_id: null, lecturer_id: 'GV1' },
	GONE: { id: 'GONE', course_id: 'KH1', subject_id: 'B1', class_id: null, lecturer_id: 'GV1' },
	// Ghi trợ giảng của buổi này lỗi
	BAD: { id: 'BAD', course_id: 'KH1', subject_id: 'B1', class_id: null, lecturer_id: 'GV1' },
};
const fake = install((text, inputs) => {
	if (/SELECT course_id, subject_id, class_id, lecturer_id FROM class_sessions/.test(text))
		return SESSIONS[inputs.id] ? [SESSIONS[inputs.id]] : [];
	if (/SELECT id, subject_id, lecturer_id FROM class_sessions/.test(text))
		return JSON.parse(inputs.ids)
			.filter((id) => SESSIONS[id])
			.map((id) => SESSIONS[id]);
	if (/UPDATE class_sessions/.test(text) && inputs.id === 'GONE') return [];
	if (/INSERT INTO session_lecturers/.test(text) && inputs.session_id === 'BAD')
		throw new Error('lỗi giả lập ở buổi sau');
	return undefined;
});
const lecturers = require('../../src/modules/training/courses/lecturerAssignmentService');
lecturers.resolveSessionLecturer = async (_c, id) => id;
let syncResult = { failed: [] };
const synced = [];
lecturers.syncLessonsFromSessions = async (courseId, lessonIds) => {
	synced.push(lessonIds);
	return syncResult;
};
const svc = require('../../src/modules/training/courses/classSessionService');
const importSvc = require('../../src/modules/training/courses/sessionLecturerImportService');

const sessionUpdates = () => fake.written(/UPDATE class_sessions/);

test.beforeEach(() => {
	fake.reset();
	synced.length = 0;
	syncResult = { failed: [] };
});

test('updateSession: ghi trợ giảng lỗi ⇒ GV chính mới cũng không được lưu', async () => {
	fake.failOnce(/INSERT INTO session_lecturers/);
	await assert.rejects(
		svc.updateSession('S1', { lecturer_id: 'GV3', assistant_ids: ['GV2'] }, 'U0'),
	);
	assert.equal(sessionUpdates().length, 0);
	assert.equal(fake.rollbacks, 1);
});

test('updateSession: buổi không còn ⇒ 404, không báo đã lưu', async () => {
	await assert.rejects(svc.updateSession('NOPE', { lecturer_id: 'GV3' }, 'U0'), {
		statusCode: 404,
	});
	await assert.rejects(svc.updateSession('GONE', { lecturer_id: 'GV3' }, 'U0'), {
		statusCode: 404,
	});
	assert.equal(sessionUpdates().length, 0);
});

test('updateSession: đồng bộ phân công theo bài lỗi ⇒ buổi đã lưu, kèm cảnh báo', async () => {
	syncResult = { failed: [{ lessonId: 'B1', message: 'giảng viên đã ngừng hoạt động' }] };
	const out = await svc.updateSession('S1', { lecturer_id: 'GV3' }, 'U0');
	assert.equal(sessionUpdates().length, 1);
	assert.ok(out.warnings.some((w) => /chưa cập nhật được phân công.*ngừng hoạt động/.test(w)));
});

test('setSessionsLecturers: lỗi ở buổi sau ⇒ buổi trước cũng không được lưu', async () => {
	await assert.rejects(
		svc.setSessionsLecturers(
			'KH1',
			['S1', 'BAD'],
			{ lecturer_id: 'GV3', assistant_ids: ['GV2'] },
			'U0',
		),
		/buổi sau/,
	);
	// S1 đã chạy UPDATE + ghi trợ giảng trong transaction nhưng bị hoàn tác cùng BAD
	assert.ok(fake.log.some((l) => /UPDATE class_sessions/.test(l.text) && l.inputs.id === 'S1'));
	assert.equal(sessionUpdates().length, 0);
	assert.equal(fake.written(/session_lecturers/).length, 0);
});

test('setSessionsLecturers: 1 buổi vừa bị xóa ⇒ 409, không buổi nào được ghi', async () => {
	await assert.rejects(
		svc.setSessionsLecturers(
			'KH1',
			['S1', 'GONE'],
			{ lecturer_id: 'GV3', assistant_ids: [] },
			'U0',
		),
		{ statusCode: 409 },
	);
	await assert.rejects(
		svc.setSessionsLecturers(
			'KH1',
			['S1', 'NOPE'],
			{ lecturer_id: 'GV3', assistant_ids: [] },
			'U0',
		),
		{ statusCode: 409 },
	);
	assert.equal(sessionUpdates().length, 0);
});

test('setSessionsLecturers: ghi đủ các buổi trong 1 transaction, trả bài để đồng bộ', async () => {
	const out = await svc.setSessionsLecturers(
		'KH1',
		['S1', 'S2'],
		{ lecturer_id: 'GV3', assistant_ids: ['GV2'] },
		'U0',
	);
	assert.deepEqual(out.lessonIds, ['B1']);
	assert.equal(sessionUpdates().length, 2);
	assert.equal(fake.commits, 1);
	assert.deepEqual(synced, []); // người gọi tự đồng bộ 1 lần
});

const item = (row, changes, extra = {}) => ({
	row,
	code: 'DTLT_01',
	title: 'Bài một',
	lesson_id: 'B1',
	status: 'update',
	changes: changes.map((id) => ({ session_id: id, lecturer_id: 'GV3', assistant_ids: [] })),
	...extra,
});

test('nhập: dòng lỗi (buổi vừa bị xóa) ⇒ không tính buổi; đồng bộ lỗi ⇒ cảnh báo', async () => {
	syncResult = { failed: [{ lessonId: 'B1', message: 'lỗi giả lập' }] };
	const items = [item(4, ['S1', 'GONE']), item(5, ['S2'])];
	const out = await importSvc.commit('KH1', items, 'U0');
	assert.equal(out.updated, 1);
	assert.equal(items[0].status, 'failed');
	assert.deepEqual(synced, [['B1']]);
	assert.ok(out.warnings.some((w) => /^Dòng 4: /.test(w)));
	assert.ok(out.warnings.some((w) => /Bài "DTLT_01": .*chưa cập nhật được phân công/.test(w)));
});

test('nhập: lỗi hệ thống giữa chừng ⇒ vẫn đồng bộ các bài đã ghi rồi mới ném lỗi', async () => {
	const items = [item(4, ['S1']), item(5, ['S2'])];
	// Dòng 4 ghi xong; dòng 5 lỗi DB (không có statusCode)
	let n = 0;
	const real = svc.setSessionsLecturers;
	svc.setSessionsLecturers = async (...args) => {
		n += 1;
		if (n === 2) throw new Error('mất kết nối');
		return real(...args);
	};
	try {
		await assert.rejects(importSvc.commit('KH1', items, 'U0'), /mất kết nối/);
	} finally {
		svc.setSessionsLecturers = real;
	}
	assert.deepEqual(synced, [['B1']]);
});

test('nhập lại khi các buổi đã đúng nhưng phân công theo bài lệch ⇒ đánh dấu đồng bộ lại', async () => {
	lecturers.lessonsOutOfSync = async (_c, ids) => ids.filter((id) => id === 'B2');
	const items = [
		{ row: 4, lesson_id: 'B1', status: 'unchanged' },
		{ row: 5, lesson_id: 'B2', status: 'unchanged' },
		{ row: 6, lesson_id: 'B2', status: 'unchanged' },
		{ row: 7, lesson_id: 'B3', status: 'update', changes: [] },
	];
	await importSvc.markOutOfSync('KH1', items);
	assert.deepEqual(
		items.map((i) => [i.row, i.status, !!i.resync]),
		[
			[4, 'unchanged', false],
			[5, 'update', true],
			[6, 'unchanged', false],
			[7, 'update', false],
		],
	);
	const out = await importSvc.commit('KH1', [items[1]], 'U0');
	assert.equal(out.updated, 0);
	assert.deepEqual(synced, [['B2']]);
});

test('planInSync: so người + vai trò với phân công suy ra từ buổi', () => {
	const data = { main: { lecturer_id: 'A' }, assistants: [{ lecturer_id: 'B' }] };
	const ok = [
		{ lecturer_id: 'A', role: 'main' },
		{ lecturer_id: 'B', role: 'assistant' },
	];
	assert.equal(lecturers.planInSync({ data, existing: ok, inCourse: true }), true);
	assert.equal(
		lecturers.planInSync({
			data,
			existing: [{ lecturer_id: 'A', role: 'assistant' }, ok[1]],
			inCourse: true,
		}),
		false,
	);
	assert.equal(lecturers.planInSync({ data, existing: [ok[0]], inCourse: true }), false);
	assert.equal(lecturers.planInSync({ data: null, existing: ok, inCourse: true }), true);
	assert.equal(lecturers.planInSync({ data, existing: [], inCourse: false }), true);
});
