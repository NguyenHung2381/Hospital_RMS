// Học viên đang học / chờ ở khóa khác chưa kết thúc thì không ghi danh khóa mới (mọi đường
// ghi danh đi qua registerTrainee) — luôn áp, không còn cấu hình TRAINING_ALLOW_MULTI_PROGRAM.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let busyRow = null;
const log = install(async (text) => {
	if (/INSERT INTO course_enrollments/.test(text)) return [{ id: 'DK1' }];
	if (/e\.course_id <> @course_id/.test(text)) return busyRow ? [busyRow] : [];
	return [];
});
const courseService = require('../../src/modules/training/courses/courseService');
courseService.getById = async () => ({ id: 'KH2', enrollment_open: true, program_ids: [] });
const svc = require('../../src/modules/training/courses/courseEnrollmentService');

const inserted = () => log.some((l) => /INSERT INTO course_enrollments/.test(l.text));

test('đang học khóa khác chưa kết thúc ⇒ 409, không INSERT', async () => {
	busyRow = { course_name: 'Khóa A' };
	log.length = 0;
	await assert.rejects(
		svc.registerTrainee('KH2', 'HV1', 'QL1', { bypassWindow: true }),
		(e) => e.statusCode === 409 && e.code === 'STUDYING_ELSEWHERE' && /Khóa A/.test(e.message),
	);
	assert.equal(inserted(), false);
	// Câu kiểm tra loại chính khóa đang ghi danh, tính cả chờ duyệt / danh sách chờ, bỏ hồ sơ đã kết thúc
	const check = log.find((l) => /e\.course_id <> @course_id/.test(l.text));
	assert.equal(check.inputs.course_id, 'KH2');
	assert.equal(check.inputs.trainee_id, 'HV1');
	assert.match(check.text, /'pending', 'approved', 'waitlisted'/);
	assert.match(check.text, /progress_status, 'in_progress'\) = 'in_progress'/);
});

test('không học khóa nào khác ⇒ ghi danh được', async () => {
	busyRow = null;
	log.length = 0;
	await svc.registerTrainee('KH2', 'HV1', 'QL1');
	assert.equal(inserted(), true);
});
