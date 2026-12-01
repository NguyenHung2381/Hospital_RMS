// Đổi tài khoản liên kết (user_id) của giảng viên đang có phân công / được giao chấm bài:
// lecturers.user_id là thứ trao quyền chấm điểm ở cổng /me/teaching, nên chỉ người có
// courses:update (phạm vi all) + exams:manage được đổi, và tài khoản mới không được đang học
// khóa mà GV phụ trách (kiểm tra như lecturerAssignmentService.assertAssignable).
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const state = { user_id: 'U_OLD', assignments: 1, graders: 0, enrolledCourses: [] };
const log = install(async (text) => {
	if (/FROM roles WHERE code IS NOT NULL/.test(text)) return [{ id: 'VT08', code: 'trainee' }];
	if (/SELECT role_id FROM users WHERE id = @uid/.test(text)) return [{ role_id: 'VT02' }];
	if (/AS assignments/.test(text))
		return [{ user_id: state.user_id, assignments: state.assignments, graders: state.graders }];
	if (/SELECT DISTINCT e\.course_id/.test(text))
		return state.enrolledCourses.map((course_id) => ({ course_id }));
	if (/^\s*UPDATE lecturers SET/.test(text)) return [{}];
	if (/FROM lecturers l\s+LEFT JOIN users u ON u\.id = l\.user_id/.test(text))
		return [{ id: 'GV1', full_name: 'Giảng viên A', user_id: 'U_NEW' }];
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
require('../../src/modules/persons/personService').syncPerson = async () => null;
const lecturerService = require('../../src/modules/training/lecturers/lecturerService');

const actor = (perms, scopes = {}) => ({
	id: 'U_ACTOR',
	permissions: new Set(perms),
	permissionScopes: new Map(Object.entries(scopes)),
});
const lecturersOnly = actor(['lecturers:read', 'lecturers:update']);
const fullAuthority = actor(['lecturers:update', 'courses:update', 'exams:manage'], {
	'courses:update': 'all',
});
const wroteUpdate = (from) => log.slice(from).some((q) => /^\s*UPDATE lecturers SET/.test(q.text));

test.beforeEach(() => {
	Object.assign(state, { user_id: 'U_OLD', assignments: 1, graders: 0, enrolledCourses: [] });
});

test('chỉ có lecturers:update: đổi user_id của GV đang được phân công ⇒ 403, không ghi', async () => {
	const from = log.length;
	await assert.rejects(
		lecturerService.update('GV1', { user_id: 'U_NEW' }, 'U_ACTOR', { actor: lecturersOnly }),
		{ statusCode: 403 },
	);
	assert.equal(wroteUpdate(from), false);
});

test('GV được giao chấm bài (exam_paper_graders) cũng bị chặn; thiếu actor ⇒ từ chối', async () => {
	Object.assign(state, { assignments: 0, graders: 2 });
	await assert.rejects(lecturerService.update('GV1', { user_id: 'U_NEW' }, 'U_ACTOR'), {
		statusCode: 403,
	});
});

test('courses:update phạm vi assigned (chưa đủ all) ⇒ 403', async () => {
	const assigned = actor(['lecturers:update', 'courses:update', 'exams:manage'], {
		'courses:update': 'assigned',
	});
	await assert.rejects(
		lecturerService.update('GV1', { user_id: 'U_NEW' }, 'U_ACTOR', { actor: assigned }),
		{ statusCode: 403 },
	);
});

test('đủ quyền nhưng tài khoản mới đang học khóa GV phụ trách ⇒ 400, không ghi', async () => {
	state.enrolledCourses = ['KH1'];
	const from = log.length;
	await assert.rejects(
		lecturerService.update('GV1', { user_id: 'U_NEW' }, 'U_ACTOR', { actor: fullAuthority }),
		{ statusCode: 400, message: /KH1/ },
	);
	assert.equal(wroteUpdate(from), false);
});

test('đủ quyền, tài khoản mới hợp lệ ⇒ cập nhật', async () => {
	const out = await lecturerService.update('GV1', { user_id: 'U_NEW' }, 'U_ACTOR', {
		actor: fullAuthority,
	});
	assert.equal(out.id, 'GV1');
});

test('GV chưa có phân công / chấm bài, hoặc gỡ liên kết, hoặc giữ nguyên user_id ⇒ chỉ cần lecturers:update', async () => {
	Object.assign(state, { assignments: 0, graders: 0 });
	assert.ok(
		await lecturerService.update('GV1', { user_id: 'U_NEW' }, 'U_ACTOR', { actor: lecturersOnly }),
	);
	Object.assign(state, { assignments: 3, graders: 1 });
	assert.ok(
		await lecturerService.update('GV1', { user_id: '' }, 'U_ACTOR', { actor: lecturersOnly }),
	);
	assert.ok(
		await lecturerService.update(
			'GV1',
			{ user_id: 'U_OLD', full_name: 'Giảng viên A' },
			'U_ACTOR',
			{
				actor: lecturersOnly,
			},
		),
	);
});

test('controller PUT /lecturers/:id truyền req.user xuống service (opts.actor)', async () => {
	const ctrl = require('../../src/modules/training/lecturers/lecturerController');
	const res = {
		statusCode: 200,
		status(c) {
			this.statusCode = c;
			return this;
		},
		json(b) {
			this.body = b;
			return this;
		},
	};
	let err = null;
	await ctrl.updateOne(
		{ params: { id: 'GV1' }, body: { user_id: 'U_NEW' }, user: lecturersOnly, formCustom: {} },
		res,
		(e) => {
			err = e;
		},
	);
	assert.equal(err?.statusCode, 403);
});
