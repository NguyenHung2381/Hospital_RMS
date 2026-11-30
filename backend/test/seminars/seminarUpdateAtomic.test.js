// Sửa hội nghị không lưu dở: thông tin hội nghị + danh sách khoa bắt buộc cùng 1 giao dịch.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../support/txFakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};
const fake = install((text) => (/SELECT s\.\*/.test(text) ? [{ id: 'HT1' }] : undefined));
const svc = require('../../src/modules/seminars/seminarService');

test.beforeEach(() => fake.reset());

const input = { title: 'Hội nghị mới', required_department_ids: ['K1', 'K2'] };

test('ghi khoa bắt buộc lỗi ⇒ thông tin hội nghị cũng không đổi', async () => {
	fake.failOnce(/INSERT INTO seminar_required_departments/);
	await assert.rejects(svc.update('HT1', input, 'U1'), /lỗi giả lập/);
	assert.equal(fake.written(/UPDATE seminars SET/).length, 0);
	assert.equal(fake.written(/seminar_required_departments/).length, 0);
	assert.equal(fake.rollbacks, 1);
});

test('lưu lại ⇒ cả thông tin lẫn khoa bắt buộc, trong 1 giao dịch', async () => {
	await svc.update('HT1', input, 'U1');
	const [upd] = fake.written(/UPDATE seminars SET/);
	assert.equal(upd.inputs.title, 'Hội nghị mới');
	assert.equal(upd.inputs.actor_id, 'U1');
	assert.equal(fake.written(/DELETE FROM seminar_required_departments/).length, 1);
	const [ins] = fake.written(/INSERT INTO seminar_required_departments/);
	assert.deepEqual([ins.inputs.d0, ins.inputs.d1], ['K1', 'K2']);
	assert.equal(fake.commits, 1);
	const scopes = new Set(
		fake.log
			.filter((l) => /UPDATE seminars SET|(DELETE FROM|INSERT INTO) seminar_required/.test(l.text))
			.map((l) => l.scope),
	);
	assert.equal(scopes.size, 1);
});

test('giờ sai ⇒ 400 trước khi mở giao dịch, không ghi gì', async () => {
	await assert.rejects(
		svc.update('HT1', { start_time: '25:99' }, 'U1'),
		(e) => e.statusCode === 400,
	);
	assert.equal(fake.committed.length, 0);
	assert.equal(fake.commits + fake.rollbacks, 0);
});
