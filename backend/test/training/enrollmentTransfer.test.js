// "Chuyển lớp / khóa" 1 hồ sơ (enrollmentTransferService): đổi course_id của chính hồ sơ,
// giữ trạng thái theo chỗ trống lớp đích, chặn khi đã có dữ liệu học tập / trùng hồ sơ,
// gọi người chờ của khóa cũ khi rời chỗ đã duyệt.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let enrollment;
let targetCourse;
let duplicate = false;
let started = {};
let classesByCourse = {};
const log = [];
const dbLog = install(async (text, inputs) => {
	log.push({ text, inputs });
	if (text.includes('FROM course_enrollments e') && text.includes('WHERE e.id = @id'))
		return enrollment ? [enrollment] : [];
	if (text.includes('AS has_program')) return targetCourse ? [targetCourse] : [];
	if (text.includes('SELECT 1 AS x FROM course_enrollments')) return duplicate ? [{ x: 1 }] : [];
	if (text.includes('AS attendance')) return [started];
	if (text.includes('AS program_code, tp.name AS program_name, c.name AS course_name'))
		return classesByCourse[inputs.course_id] ?? [];
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
require('../../src/modules/notifications/mailQueue').enqueue = () => {};
require('../../src/modules/notifications/notificationService').push = async () => {};
const svc = require('../../src/modules/training/courses/enrollmentTransferService');

const userWith = (id, scope) => ({
	id,
	permissions: new Set(['courses:read', 'courses:approve']),
	permissionScopes: new Map([
		['courses:read', scope],
		['courses:approve', scope],
	]),
});
const actor = userWith('U1', 'all');
const cls = (course, no, approved, extra = {}) => ({
	program_id: 'CT1',
	program_code: 'ĐD01',
	program_name: 'Điều dưỡng',
	course_name: course,
	created_by: 'U9',
	started: 0,
	class_id: `${course}_CP${no}`,
	class_no: no,
	class_count: 1,
	class_min: 1,
	class_max: 2,
	class_opened_at: null,
	class_approved: approved,
	class_rule: 1,
	...extra,
});

const reset = (status = 'approved') => {
	enrollment = {
		id: 'DK1',
		course_id: 'KH_A',
		trainee_id: 'T1',
		program_id: 'CT1',
		class_id: null,
		status,
		trainee_name: 'Nguyễn A',
		course_name: 'Đợt 1',
	};
	targetCourse = { id: 'KH_B', name: 'Đợt 2', open: true, has_program: true };
	duplicate = false;
	started = {};
	classesByCourse = { KH_A: [cls('KH_A', 1, 2)], KH_B: [cls('KH_B', 1, 0)] };
	log.length = 0;
	dbLog.length = 0;
};
const updateOf = () =>
	log.find((x) => x.text.includes('UPDATE course_enrollments') && x.inputs.id === 'DK1');

test('đã duyệt ⇒ sang khóa khác, vào lớp còn chỗ, giữ đã duyệt; khóa cũ gọi người chờ', async () => {
	reset('approved');
	const r = await svc.transfer('DK1', { courseId: 'KH_B' }, actor);
	assert.deepEqual(r, { course_id: 'KH_B', course_name: 'Đợt 2', class_no: 1, status: 'approved' });
	const upd = updateOf();
	assert.equal(upd.inputs.course_id, 'KH_B');
	assert.equal(upd.inputs.class_id, null); // lớp 1 ghi NULL
	assert.equal(upd.inputs.status, 'approved');
	assert.ok(dbLog.some((x) => x.text === 'LOCK course-class-waitlist'));
	// fillFromWaitlist(KH_A) chạy sau giao dịch
	assert.ok(log.some((x) => x.text.includes('AS program_code') && x.inputs.course_id === 'KH_A'));
});

test('chọn lớp 2 của khóa đích ⇒ ghi class_id lớp 2', async () => {
	reset('approved');
	classesByCourse.KH_B = [
		cls('KH_B', 1, 2, { class_count: 2 }),
		cls('KH_B', 2, 0, { class_count: 2 }),
	];
	const r = await svc.transfer('DK1', { courseId: 'KH_B', classId: 'KH_B_CP2' }, actor);
	assert.equal(r.class_no, 2);
	assert.equal(updateOf().inputs.class_id, 'KH_B_CP2');
});

test('đã duyệt mà lớp đích đầy ⇒ 409, không ghi', async () => {
	reset('approved');
	classesByCourse.KH_B = [cls('KH_B', 1, 2)];
	await assert.rejects(svc.transfer('DK1', { courseId: 'KH_B' }, actor), { statusCode: 409 });
	assert.equal(updateOf(), undefined);
	assert.ok(dbLog.some((x) => x.text === 'ROLLBACK'));
});

test('đang chờ, khóa đích hết chỗ ⇒ vẫn chờ ở khóa đích; còn chỗ ⇒ vào lớp', async () => {
	reset('waitlisted');
	classesByCourse.KH_B = [cls('KH_B', 1, 2)];
	let r = await svc.transfer('DK1', { courseId: 'KH_B' }, actor);
	assert.equal(r.status, 'waitlisted');
	assert.equal(r.class_no, null);
	reset('waitlisted');
	r = await svc.transfer('DK1', { courseId: 'KH_B' }, actor);
	assert.equal(r.status, 'approved');
});

test('chờ duyệt ⇒ giữ chờ duyệt, không xếp lớp', async () => {
	reset('pending');
	const r = await svc.transfer('DK1', { courseId: 'KH_B' }, actor);
	assert.equal(r.status, 'pending');
	assert.equal(updateOf().inputs.class_id, null);
});

test('đã có điểm danh / điểm ở khóa cũ ⇒ 409 nêu rõ lý do', async () => {
	reset('approved');
	started = { attendance: 3, grades: 1 };
	await assert.rejects(svc.transfer('DK1', { courseId: 'KH_B' }, actor), (err) => {
		assert.equal(err.statusCode, 409);
		assert.match(err.message, /điểm danh, điểm/);
		return true;
	});
	assert.equal(updateOf(), undefined);
});

test('đã có hồ sơ cùng chương trình ở khóa đích ⇒ 409', async () => {
	reset('approved');
	duplicate = true;
	await assert.rejects(svc.transfer('DK1', { courseId: 'KH_B' }, actor), { statusCode: 409 });
});

test('khóa đích đã kết thúc / thiếu chương trình / hồ sơ bị từ chối ⇒ 409', async () => {
	reset('approved');
	targetCourse.open = false;
	await assert.rejects(svc.transfer('DK1', { courseId: 'KH_B' }, actor), { statusCode: 409 });
	reset('approved');
	targetCourse.has_program = false;
	await assert.rejects(svc.transfer('DK1', { courseId: 'KH_B' }, actor), { statusCode: 409 });
	reset('rejected');
	await assert.rejects(svc.transfer('DK1', { courseId: 'KH_B' }, actor), { statusCode: 409 });
});

test('khóa đích không xét sĩ số ⇒ người chờ thành đã duyệt, không gắn lớp', async () => {
	reset('waitlisted');
	classesByCourse.KH_B = [cls('KH_B', 1, 0, { class_rule: 0, class_max: null })];
	const r = await svc.transfer('DK1', { courseId: 'KH_B' }, actor);
	assert.equal(r.status, 'approved');
	assert.equal(updateOf().inputs.class_id, null);
});

test('phạm vi assigned: khóa đích không được phân công ⇒ 403', async () => {
	reset('approved');
	targetCourse.in_scope = false;
	const assigned = userWith('U2', 'assigned');
	await assert.rejects(svc.transfer('DK1', { courseId: 'KH_B' }, assigned), { statusCode: 403 });
	const q = log.find((x) => x.text.includes('AS has_program'));
	assert.match(q.text, /lecturer_assignments/);
});
