// Đổi chương trình của lượt ghi danh (updateEnrollment) không lưu dở: UPDATE chương trình +
// chép lại bài học + điền mặc định thực hành cùng 1 giao dịch. Bước chép lỗi ⇒ hồ sơ giữ
// chương trình cũ; lưu lại thì đổi + chép đủ.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../support/txFakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};
const fake = install((text, _inputs, f) => {
	// Chương trình hiện tại = CT2 nếu lần đổi trước đã commit, không thì CT1
	const current = () =>
		f.written(/UPDATE course_enrollments SET[^]*program_id/).length ? 'CT2' : 'CT1';
	if (/SELECT id, course_id, program_id, progress_status FROM course_enrollments/.test(text))
		return [{ id: 'DK1', course_id: 'KH1', program_id: current() }];
	if (/SELECT 1 AS ok FROM course_programs/.test(text)) return [{ ok: 1 }];
	// syncLessons đọc qua chính giao dịch ⇒ thấy chương trình mới
	if (/SELECT program_id FROM course_enrollments/.test(text)) return [{ program_id: 'CT2' }];
	return undefined;
});
require('../../src/modules/training/courses/gradebookService').assertNotLocked = async () => {};
const svc = require('../../src/modules/training/courses/enrollmentProgramService');

test.beforeEach(() => fake.reset());

for (const [step, failing] of [
	['xóa bài ngoài chương trình', /DELETE FROM enrollment_lessons/],
	['chép bài học', /INSERT INTO enrollment_lessons/],
	['tính lại tiến độ bài', /UPDATE enrollment_lessons\s+SET status/],
	['điền mặc định thực hành', /SET professional_field/],
]) {
	test(`đổi chương trình: ${step} lỗi ⇒ giữ chương trình cũ; lưu lại thì đổi + chép đủ`, async () => {
		fake.failOnce(failing);
		await assert.rejects(svc.updateEnrollment('DK1', { program_id: 'CT2' }, 'U1'), /lỗi giả lập/);
		assert.equal(fake.committed.length, 0, 'không ghi gì');

		await svc.updateEnrollment('DK1', { program_id: 'CT2' }, 'U1');
		const [upd] = fake.written(/UPDATE course_enrollments SET/);
		assert.equal(upd.inputs.program_id, 'CT2');
		assert.match(upd.text, /class_id = NULL/);
		assert.equal(fake.written(/DELETE FROM enrollment_lessons/).length, 1);
		assert.equal(fake.written(/INSERT INTO enrollment_lessons/).length, 1);
		assert.equal(fake.written(/SET professional_field/).length, 1);
		assert.equal(fake.commits, 1);
	});
}

test('chỉ sửa trường thực hành (không đổi chương trình) ⇒ 1 câu UPDATE, không chép bài', async () => {
	await svc.updateEnrollment('DK1', { practice_form: 'Toàn thời gian' }, 'U1');
	assert.equal(fake.written(/UPDATE course_enrollments SET/).length, 1);
	assert.equal(fake.written(/enrollment_lessons/).length, 0);
});

test('trùng mã thực hành ⇒ 409 như cũ, không ghi gì', async () => {
	fake.failOnce(
		/UPDATE course_enrollments SET/,
		Object.assign(new Error('duplicate key value violates unique constraint "uq_practice_code"'), {
			code: '23505',
			severity: 'ERROR',
		}),
	);
	await assert.rejects(
		svc.updateEnrollment('DK1', { practice_code: 'X' }, 'U1'),
		(e) => e.statusCode === 409 && /Mã thực hành/.test(e.message),
	);
	assert.equal(fake.committed.length, 0);
});
