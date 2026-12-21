// Ghi danh không lưu dở: lượt ghi danh + chép bài học + điền mặc định thực hành cùng 1 giao
// dịch. Bước sau lỗi ⇒ không còn lượt ghi danh nào; gửi lại thì ghi danh đủ (không bị 409).
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../support/txFakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};
// Lượt ghi danh đã commit ⇒ INSERT … WHERE NOT EXISTS không thêm (mô phỏng kiểm trùng của DB)
const fake = install((text, _inputs, f) => {
	if (/INSERT INTO course_enrollments/.test(text))
		return f.written(/INSERT INTO course_enrollments/).length ? [] : [{}];
	if (/SELECT program_id FROM course_enrollments/.test(text)) return [{ program_id: 'CT1' }];
	return undefined;
});

const courseService = require('../../src/modules/training/courses/courseService');
courseService.getById = async () => ({
	id: 'KH1',
	status: 'active',
	enrollment_open: true,
	program_ids: ['CT1'],
});
require('../../src/modules/settings/systemSettingService').getValue = async (_k, fb) => fb;
const enrollmentProgramService = require('../../src/modules/training/courses/enrollmentProgramService');
enrollmentProgramService.assertProgramInCourse = async () => {};
let full = false;
require('../../src/modules/training/courses/programClassService').assertRoomForTrainee =
	async () => {
		if (full) throw Object.assign(new Error('Lớp đã đủ sĩ số'), { statusCode: 409 });
	};
const svc = require('../../src/modules/training/courses/courseEnrollmentService');

test.beforeEach(() => fake.reset());

for (const [step, failing] of [
	['chép bài học', /INSERT INTO enrollment_lessons/],
	['tính lại tiến độ bài', /UPDATE enrollment_lessons\s+SET status/],
	['điền mặc định thực hành', /SET professional_field/],
]) {
	test(`${step} lỗi ⇒ rollback cả lượt ghi danh; gửi lại thì ghi danh đủ`, async () => {
		fake.failOnce(failing);
		await assert.rejects(svc.registerTrainee('KH1', 'HV1', 'U1'), /lỗi giả lập/);
		assert.equal(fake.written(/INSERT INTO course_enrollments/).length, 0, 'không còn lượt dở');
		assert.equal(fake.committed.length, 0, 'không ghi gì ngoài giao dịch');

		const out = await svc.registerTrainee('KH1', 'HV1', 'U1');
		assert.match(out.id, /^DK/);
		assert.equal(fake.written(/INSERT INTO course_enrollments/).length, 1);
		assert.equal(fake.written(/INSERT INTO enrollment_lessons/).length, 1);
		assert.equal(fake.written(/SET professional_field/).length, 1);
	});
}

test('các bước sau đọc / ghi qua chính giao dịch ghi danh (thấy được lượt chưa commit)', async () => {
	await svc.registerTrainee('KH1', 'HV1', 'U1');
	const insert = fake.log.find((l) => /INSERT INTO course_enrollments/.test(l.text));
	const follow = fake.log.filter((l) =>
		/enrollment_lessons|SELECT program_id FROM course_enrollments|SET professional_field/.test(
			l.text,
		),
	);
	assert.ok(follow.length >= 4);
	for (const l of follow) assert.equal(l.scope, insert.scope, l.text.slice(0, 60));
	assert.equal(fake.commits, 1);
});

test('đã ghi danh đủ rồi ⇒ vẫn 409 như cũ', async () => {
	await svc.registerTrainee('KH1', 'HV1', 'U1');
	await assert.rejects(svc.registerTrainee('KH1', 'HV1', 'U1'), (e) => e.statusCode === 409);
});

test('assertCanRegisterNew: lớp đầy / khóa đóng bị chặn trước khi có hồ sơ học viên, không ghi gì', async (t) => {
	await svc.assertCanRegisterNew('KH1', null); // khóa 1 chương trình tự chọn
	full = true;
	t.after(() => (full = false));
	await assert.rejects(svc.assertCanRegisterNew('KH1', 'CT1'), (e) => e.statusCode === 409);
	assert.equal(fake.committed.length, 0);
});
