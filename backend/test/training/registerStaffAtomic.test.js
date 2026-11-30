// Ghi danh nhân viên nội viện (registerStaff) không lưu dở: hồ sơ học viên tạo từ nhân viên và
// việc gắn staff_user_id cùng 1 giao dịch ⇒ bước gắn lỗi thì không còn hồ sơ mồ côi, thử lại
// không sinh hồ sơ trùng; 2 lượt chạy song song thì lượt sau dùng lại hồ sơ của lượt trước.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../support/txFakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};
// Mô phỏng chạy song song: lượt khác gắn hồ sơ 'HV_KHAC' cho nhân viên trong lúc lượt này
// đang tạo hồ sơ ⇒ lần đọc ngoài giao dịch chưa thấy, lần đọc trong giao dịch (sau khoá) thấy.
let race = false;
const fake = install((text, inputs, f) => {
	if (/SELECT id FROM trainees WHERE staff_user_id/.test(text)) {
		if (race && f.log.at(-1).scope !== 'pool') return [{ id: 'HV_KHAC' }];
		const id = f
			.written(/UPDATE trainees SET staff_user_id/)
			.find((w) => w.inputs.uid === inputs.uid)?.inputs.tid;
		return id ? [{ id }] : [];
	}
	if (/FROM users WHERE id = @uid/.test(text))
		return [{ id: inputs.uid, full_name: 'Nhân viên A', email: 'a@bv.vn', department_id: 'K1' }];
	if (/SELECT @new_id AS id/.test(text)) return [{ id: inputs.new_id }];
	if (/INSERT INTO course_enrollments/.test(text))
		return f
			.written(/INSERT INTO course_enrollments/)
			.some((w) => w.inputs.trainee_id === inputs.trainee_id)
			? []
			: [{}];
	if (/SELECT program_id FROM course_enrollments/.test(text)) return [{ program_id: 'CT1' }];
	return undefined;
});

require('../../src/modules/training/courses/courseService').getById = async () => ({
	id: 'KH1',
	status: 'active',
	enrollment_open: true,
	program_ids: ['CT1'],
});
require('../../src/modules/settings/systemSettingService').getValue = async (_k, fb) => fb;
require('../../src/modules/persons/personService').syncPerson = async () => {};
const eps = require('../../src/modules/training/courses/enrollmentProgramService');
eps.assertProgramInCourse = async () => {};
require('../../src/modules/training/courses/programClassService').assertRoomForTrainee =
	async () => {};
const svc = require('../../src/modules/training/courses/courseEnrollmentService');

test.beforeEach(() => {
	fake.reset();
	race = false;
});

const traineesCreated = () => fake.written(/INSERT INTO trainees/).length;

test('gắn staff_user_id lỗi ⇒ không còn hồ sơ mồ côi; thử lại chỉ 1 hồ sơ, ghi danh đủ', async () => {
	fake.failOnce(/UPDATE trainees SET staff_user_id/);
	await assert.rejects(svc.registerStaff('KH1', 'NV1', 'U1'), /lỗi giả lập/);
	assert.equal(traineesCreated(), 0);

	await svc.registerStaff('KH1', 'NV1', 'U1');
	assert.equal(traineesCreated(), 1);
	const [link] = fake.written(/UPDATE trainees SET staff_user_id/);
	const [enroll] = fake.written(/INSERT INTO course_enrollments/);
	assert.equal(enroll.inputs.trainee_id, link.inputs.tid);
	// Tạo hồ sơ + gắn cùng 1 giao dịch
	const scopes = fake.log
		.filter((l) => /INSERT INTO trainees|UPDATE trainees SET staff_user_id/.test(l.text))
		.slice(-2)
		.map((l) => l.scope);
	assert.equal(new Set(scopes).size, 1);
});

test('ghi danh lỗi sau khi đã có hồ sơ ⇒ thử lại dùng lại hồ sơ đó, không tạo thêm', async () => {
	fake.failOnce(/INSERT INTO enrollment_lessons/);
	await assert.rejects(svc.registerStaff('KH1', 'NV1', 'U1'), /lỗi giả lập/);
	assert.equal(traineesCreated(), 1);
	assert.equal(fake.written(/INSERT INTO course_enrollments/).length, 0);

	await svc.registerStaff('KH1', 'NV1', 'U1');
	assert.equal(traineesCreated(), 1);
	assert.equal(fake.written(/INSERT INTO course_enrollments/).length, 1);
});

test('lượt song song đã gắn hồ sơ (thấy sau khi chờ khoá) ⇒ bỏ hồ sơ vừa tạo, dùng hồ sơ đó', async () => {
	race = true;
	await svc.registerStaff('KH1', 'NV1', 'U1');
	assert.equal(traineesCreated(), 0, 'hồ sơ vừa tạo bị rollback');
	assert.equal(fake.written(/UPDATE trainees SET staff_user_id/).length, 0);
	const [enroll] = fake.written(/INSERT INTO course_enrollments/);
	assert.equal(enroll.inputs.trainee_id, 'HV_KHAC');
});
