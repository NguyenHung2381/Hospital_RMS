// Điểm danh buổi học của khóa đào tạo (courses/courseAttendanceService) với CSDL giả:
// học viên phải thuộc lớp của buổi, điểm đã khóa thì không đổi trạng thái.
require('../../scripts/lib/static-check-env');
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};

const S = {};
const log = install(async (text, inputs) => {
	if (/^SELECT e\.id\s+FROM class_sessions/.test(text.trim()))
		return S.roster.map((id) => ({ id }));
	if (text.includes('SELECT status, method, checked_in_at FROM attendance'))
		return S.existing[inputs.enrollment_id] ? [S.existing[inputs.enrollment_id]] : [];
	if (text.includes('SELECT enrollment_id, status FROM attendance')) return S.currentStatus;
	return [];
});

const gradebook = require('../../src/modules/training/courses/gradebookService');
gradebook.lockedEnrollmentIds = async (ids) => new Set(ids.filter((id) => S.locked.includes(id)));
const progress = require('../../src/modules/training/courses/lessonProgressService');
const recomputed = [];
progress.recompute = async (arg) => {
	recomputed.push(arg);
	return 0;
};

const svc = require('../../src/modules/training/courses/courseAttendanceService');

const reset = (over = {}) => {
	Object.assign(S, {
		roster: ['GD1', 'GD2'],
		existing: {}, // enrollment_id → dòng điểm danh đã có { status, method, checked_in_at }
		currentStatus: [],
		locked: [],
		...over,
	});
	log.length = 0;
	recomputed.length = 0;
};
const writes = () => log.filter((l) => /^\s*(INSERT INTO|UPDATE) attendance/.test(l.text));
test('bulkSetAttendance: có học viên ngoài lớp ⇒ 400 trước khi ghi', async () => {
	reset();
	await assert.rejects(
		svc.bulkSetAttendance(
			'BH1',
			[
				{ enrollment_id: 'GD1', status: 'present' },
				{ enrollment_id: 'GD9', status: 'absent' },
			],
			'GV',
		),
		{ statusCode: 400 },
	);
	assert.equal(writes().length, 0);
});

test('bulkSetAttendance: điểm đã khóa mà đổi trạng thái ⇒ 409 cho cả lô; giữ nguyên trạng thái (chỉ sửa ghi chú) thì được', async () => {
	reset({ locked: ['GD2'], currentStatus: [{ enrollment_id: 'GD2', status: 'absent' }] });
	await assert.rejects(
		svc.bulkSetAttendance(
			'BH1',
			[
				{ enrollment_id: 'GD1', status: 'present' },
				{ enrollment_id: 'GD2', status: 'present' },
			],
			'GV',
		),
		{ statusCode: 409 },
	);
	assert.equal(writes().length, 0, 'không ghi dòng nào của lô');

	reset({
		locked: ['GD2'],
		currentStatus: [{ enrollment_id: 'GD2', status: 'absent' }],
		existing: { GD2: { status: 'absent', method: 'manual', checked_in_at: null } },
	});
	await svc.bulkSetAttendance(
		'BH1',
		[
			{ enrollment_id: 'GD1', status: 'present' },
			{ enrollment_id: 'GD2', status: 'absent', note: 'Có giấy' },
		],
		'GV',
	);
	assert.equal(writes().length, 2);
	assert.deepEqual(recomputed, [{ sessionId: 'BH1' }], 'tính lại tiến độ 1 lần sau cả lô');
});

test('setAttendance: chưa có ⇒ INSERT với mã sinh mới; đã có ⇒ UPDATE; ghi chú rỗng ⇒ NULL', async () => {
	reset();
	await svc.setAttendance('BH1', 'GD1', 'late', '', 'GV');
	const [ins] = writes();
	assert.match(ins.text, /INSERT INTO attendance/);
	assert.match(ins.inputs.new_id, /^DD/);
	assert.deepEqual([ins.inputs.status, ins.inputs.note, ins.inputs.actor_id], ['late', null, 'GV']);
	assert.ok(log.some((l) => l.text === 'COMMIT'));
	assert.deepEqual(recomputed, [{ sessionId: 'BH1' }]);

	reset({ existing: { GD1: { status: 'present', method: 'manual', checked_in_at: null } } });
	await svc.setAttendance('BH1', 'GD1', 'absent', 'Ốm', 'GV', { recompute: false });
	assert.match(writes()[0].text, /UPDATE attendance SET status = @status/);
	assert.equal(recomputed.length, 0);
});
