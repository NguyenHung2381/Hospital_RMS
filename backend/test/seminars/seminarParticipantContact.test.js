// Đại biểu ngoại viện: ban tổ chức nhập SĐT + địa chỉ nhận CME (cột phone có sẵn,
// cme_mailing_address — migration 2027-03-11). Thêm và sửa đều ghi; sửa không gửi trường
// (nội viện — form bỏ hẳn) thì giữ nguyên; route kiểm SĐT cùng mẫu form đăng ký công khai (seminarParticipantValidators).
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { validationResult } = require('express-validator');
const { install } = require('../support/txFakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};
const personService = require('../../src/modules/persons/personService');
personService.syncPerson = async () => {};

const state = { issued: null };
const fake = install((text) => {
	if (/SELECT cme_seq, cme_credits, user_id/.test(text)) return state.issued ? [state.issued] : [];
	if (/SELECT id, event_year, cme_default_credits FROM seminars/.test(text)) return [{ id: 'HN1' }];
	if (/SELECT \* FROM seminar_participants/.test(text)) return [{ id: 'P1' }];
	return undefined;
});
const svc = require('../../src/modules/seminars/seminarParticipantService');

test.beforeEach(() => {
	fake.reset();
	state.issued = null;
});

test('thêm đại biểu ngoại viện: ghi SĐT và địa chỉ nhận CME', async () => {
	await svc.add(
		'HN1',
		{
			full_name: 'Lê Thị Thanh Huyền',
			source: 'external',
			phone: '0912 345 678',
			cme_mailing_address: 'Khoa Nội, BV Đa khoa Cửa Đông, TP Vinh',
		},
		'U1',
	);
	const [ins] = fake.written(/INSERT INTO seminar_participants/);
	assert.match(ins.text, /cme_mailing_address/);
	assert.match(ins.text, /@cme_mailing_address/);
	assert.equal(ins.inputs.phone, '0912 345 678');
	assert.equal(ins.inputs.cme_mailing_address, 'Khoa Nội, BV Đa khoa Cửa Đông, TP Vinh');
});

test('thêm không có địa chỉ ⇒ NULL', async () => {
	await svc.add('HN1', { full_name: 'Trần Văn A', source: 'external' }, 'U1');
	const [ins] = fake.written(/INSERT INTO seminar_participants/);
	assert.equal(ins.inputs.cme_mailing_address, null);
	assert.equal(ins.inputs.phone, null);
});

test('sửa: ghi SĐT / địa chỉ khi gửi, chuỗi rỗng ⇒ NULL', async () => {
	await svc.update('HN1', 'P1', { phone: '0987654321', cme_mailing_address: '' }, 'U1', {
		canCme: true,
	});
	const [upd] = fake.written(/UPDATE seminar_participants SET/);
	assert.match(upd.text, /phone = @phone/);
	assert.match(upd.text, /cme_mailing_address = @cme_mailing_address/);
	assert.equal(upd.inputs.phone, '0987654321');
	assert.equal(upd.inputs.cme_mailing_address, null);
});

test('sửa không gửi 2 trường (nội viện) ⇒ không đụng tới', async () => {
	await svc.update('HN1', 'P1', { full_name: 'Nguyễn Văn B', source: 'internal' }, 'U1', {
		canCme: true,
	});
	const [upd] = fake.written(/UPDATE seminar_participants SET/);
	assert.doesNotMatch(upd.text, /phone =|cme_mailing_address =/);
});

test('dòng đã có số CME: người không có quyền cấp CME vẫn sửa được liên hệ', async () => {
	state.issued = { cme_seq: 12, cme_credits: 3, user_id: null, full_name: 'Lê C' };
	await svc.update('HN1', 'P1', { phone: '0912000111', cme_mailing_address: 'Số 1 Lê Lợi' }, 'U1');
	const [upd] = fake.written(/UPDATE seminar_participants SET/);
	assert.equal(upd.inputs.phone, '0912000111');
	assert.equal(upd.inputs.cme_mailing_address, 'Số 1 Lê Lợi');
	assert.doesNotMatch(upd.text, /cme_seq IS NULL/);
});

// ─── Route: kiểm hợp lệ ─────────────────────────────────────────────────────
const router = require('../../src/modules/seminars/seminars.routes');
const chainsOf = (path, method) => {
	const layer = router.stack.find((l) => l.route?.path === path && l.route.methods[method]);
	assert.ok(layer, `${method} ${path}`);
	return layer.route.stack.map((s) => s.handle).filter((h) => h?.builder);
};
const errorsFor = async (path, method, body) => {
	const req = { body: { ...body }, params: {}, query: {}, headers: {} };
	for (const chain of chainsOf(path, method)) await chain.run(req);
	return validationResult(req)
		.array()
		.map((e) => e.path);
};

for (const [path, method, base] of [
	['/:id/participants', 'post', { full_name: 'Lê D' }],
	['/:id/participants/:pid', 'put', {}],
]) {
	test(`${method.toUpperCase()} ${path}: SĐT sai mẫu ⇒ lỗi; trống / hợp lệ ⇒ qua`, async () => {
		assert.deepEqual(await errorsFor(path, method, { ...base, phone: 'abc' }), ['phone']);
		assert.deepEqual(await errorsFor(path, method, { ...base, phone: '0912' }), ['phone']);
		assert.deepEqual(await errorsFor(path, method, { ...base, phone: '' }), []);
		assert.deepEqual(await errorsFor(path, method, { ...base, phone: null }), []);
		assert.deepEqual(await errorsFor(path, method, { ...base, phone: '+84 912.345-678' }), []);
	});
	test(`${method.toUpperCase()} ${path}: địa chỉ nhận CME tối đa 255 ký tự`, async () => {
		assert.deepEqual(
			await errorsFor(path, method, { ...base, cme_mailing_address: 'x'.repeat(256) }),
			['cme_mailing_address'],
		);
		assert.deepEqual(
			await errorsFor(path, method, { ...base, cme_mailing_address: 'Số 1 Lê Lợi, Vinh' }),
			[],
		);
	});
}
