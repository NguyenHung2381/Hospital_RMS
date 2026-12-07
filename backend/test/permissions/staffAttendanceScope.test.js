// Phạm vi khoa của điểm danh học viên (staff_attendance): khoa trưởng,
// điều dưỡng trưởng chỉ thấy học viên khoa mình (trainees.department_id); lượt cấp quyền có
// từ trước khi resource có phạm vi (scope NULL) giữ hiệu lực toàn viện, không bị thu hẹp.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

// Hồ sơ học viên theo khoa, đang học khóa KH1 (U3 chưa có tài khoản đăng nhập)
const USERS = [
	{ id: 'U1', full_name: 'A', department_id: 'K1' },
	{ id: 'U2', full_name: 'B', department_id: 'K1' },
	{ id: 'U3', full_name: 'C', department_id: 'K2' },
];
const isTrainee = (id, dept) =>
	USERS.some((u) => u.id === id && (!dept || u.department_id === dept));

const log = install(async (text, inputs) => {
	if (/FROM course_enrollments e/.test(text)) {
		return USERS.filter((u) => !inputs.dept || u.department_id === inputs.dept).map((u) => ({
			user_id: u.id === 'U3' ? null : `ACC${u.id}`,
			trainee_id: u.id,
			full_name: u.full_name,
			department_id: u.department_id,
			course_id: 'KH1',
			course_name: 'Khóa 1',
			shift_pattern_id: null,
			start_date: '2026-11-01',
			end_date: null,
		}));
	}
	if (/SELECT j\.value AS id FROM/.test(text)) {
		return JSON.parse(inputs.ids)
			.filter((id) => !isTrainee(id, inputs.dept))
			.map((id) => ({ id }));
	}
	if (/FROM work_shifts/.test(text)) return [{ id: 1, is_active: true }];
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
const staffAttendanceService = require('../../src/modules/attendance/staffAttendanceService');
const { RESOURCE_SCOPES, nullScopeFill } = require('../../src/permissions/scopes');

const actor = (id, departmentId, grants) => ({
	id,
	department_id: departmentId,
	permissions: new Set(Object.keys(grants)),
	permissionScopes: new Map(Object.entries(grants).filter(([, s]) => s)),
});
const HEAD_K1 = actor('TK1', 'K1', {
	'staff_attendance:read': 'department',
	'staff_attendance:roster': 'department',
});
const HR = actor('NS1', 'K9', { 'staff_attendance:read': 'all', 'staff_attendance:roster': 'all' });
// Lượt cấp cũ còn scope NULL (cấp trước khi resource có phạm vi) — không bị thu hẹp
const LEGACY = actor('NS2', 'K9', {
	'staff_attendance:read': null,
	'staff_attendance:roster': null,
});
const SU = actor('ADMIN', null, { 'system:manage': null });
const NO_DEPT = actor('TK0', null, {
	'staff_attendance:roster': 'department',
	'staff_attendance:read': 'department',
});

test('staff_attendance có phạm vi Trong khoa / Toàn viện', () => {
	assert.deepEqual(RESOURCE_SCOPES.staff_attendance, ['department', 'all']);
});

test('lượt cấp scope NULL: staff_attendance giữ toàn viện, resource khác vẫn hẹp nhất', () => {
	assert.equal(nullScopeFill('staff_attendance'), 'all');
	assert.equal(nullScopeFill('topics'), 'own');
	assert.equal(nullScopeFill('users'), 'department');
});

test('bảng điểm danh phạm vi khoa: lọc theo khoa của người xem', async () => {
	let n = log.length;
	await staffAttendanceService.getByDate('2026-11-02', HEAD_K1);
	const att = log.slice(n).find((q) => /FROM staff_attendance a/.test(q.text));
	assert.match(att.text, /t\.department_id = @dept/);
	assert.equal(att.inputs.dept, 'K1');
	assert.equal(
		log.slice(n).find((q) => /FROM course_enrollments e/.test(q.text)).inputs.dept,
		'K1',
	);

	for (const a of [HR, LEGACY, SU]) {
		n = log.length;
		await staffAttendanceService.getByDate('2026-11-02', a);
		assert.doesNotMatch(
			log.slice(n).find((q) => /FROM staff_attendance a/.test(q.text)).text,
			/@dept/,
		);
	}
	assert.deepEqual(await staffAttendanceService.getByDate('2026-11-02', NO_DEPT), []);
});
