// Phân công nhân viên CCHN chưa có hồ sơ GV ('user:<id>'): mọi kiểm tra (đang học khóa này,
// số tiết, bài thuộc khóa) chạy TRƯỚC khi tạo hồ sơ GV — bị từ chối thì danh mục GV không đổi.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const state = { enrolled: 0, lessonHours: 10, inCourse: true };
install(async (text, inputs) => {
	if (/INSERT INTO lecturer_assignments/.test(text)) return [{ id: inputs.new_id }];
	if (/FROM users u LEFT JOIN staff_practice_licenses/.test(text))
		return [
			{ lecturer_id: null, license_no: 'CCHN1', full_name: 'Bác sĩ A', enrolled: state.enrolled },
		];
	if (/AS max_hours/.test(text)) return [{ max_hours: state.lessonHours }];
	if (/SELECT 1 AS ok WHERE EXISTS/.test(text)) return state.inCourse ? [{ ok: 1 }] : [];
	if (/FROM lecturers l\s+LEFT JOIN users u/.test(text))
		return [{ full_name: 'Bác sĩ A', is_active: true, role_id: null, enrolled: 0 }];
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
const lecturerService = require('../../src/modules/training/lecturers/lecturerService');
const created = [];
lecturerService.createFromStaff = async (ids) => {
	created.push(...ids);
	return { created: ids.map((id) => ({ id: `GV_${id}` })), skipped: [] };
};
const svc = require('../../src/modules/training/courses/lecturerAssignmentService');

test.beforeEach(() => {
	created.length = 0;
	Object.assign(state, { enrolled: 0, lessonHours: 10, inCourse: true });
});

test('assignLecturer: nhân viên đang học chính khóa ⇒ 400, không tạo hồ sơ GV', async () => {
	state.enrolled = 1;
	await assert.rejects(svc.assignLecturer('KH1', { lecturer_id: 'user:U9' }, 'U0'), {
		statusCode: 400,
		message: /đang là học viên của khóa học/,
	});
	assert.deepEqual(created, []);
});

test('assignLecturer: số tiết vượt trần ⇒ 400 trước khi tạo hồ sơ GV', async () => {
	await assert.rejects(
		svc.assignLecturer('KH1', { lecturer_id: 'user:U9', subject_id: 'B1', hours: 99 }, 'U0'),
		{ statusCode: 400 },
	);
	assert.deepEqual(created, []);
});

test('assignLecturer: hợp lệ ⇒ tạo hồ sơ GV rồi phân công', async () => {
	await svc.assignLecturer('KH1', { lecturer_id: 'user:U9' }, 'U0');
	assert.deepEqual(created, ['U9']);
});

test('setLessonLecturers: bài không thuộc khóa / đang học khóa ⇒ không tạo hồ sơ GV', async () => {
	state.inCourse = false;
	await assert.rejects(
		svc.setLessonLecturers('KH1', 'B1', { main: { lecturer_id: 'user:U9' }, assistants: [] }, 'U0'),
		/không thuộc chương trình/,
	);
	state.inCourse = true;
	state.enrolled = 1;
	await assert.rejects(
		svc.setLessonLecturers('KH1', 'B1', { main: { lecturer_id: 'user:U9' }, assistants: [] }, 'U0'),
		/đang là học viên/,
	);
	assert.deepEqual(created, []);
});
