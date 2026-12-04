// Tài khoản học viên (yêu cầu 2026-12-04): tên đăng nhập = số CCCD, mật khẩu mặc định "CDT@2026"
// lưu dạng băm bcrypt, vẫn buộc đổi ở lần đăng nhập đầu. Thiếu / sai CCCD ⇒ bỏ qua có lý do;
// CCCD đã là tên đăng nhập của tài khoản khác ⇒ bỏ qua, không ghi đè.
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const { install } = require('../auth/fakeDb');

const world = { trainees: [], taken: new Set() };
const log = install(async (text, inputs) => {
	if (/FROM trainees t/.test(text)) return world.trainees;
	if (/FROM roles/.test(text)) return [{ id: 'VT09', code: 'trainee' }];
	if (/FROM users WHERE username = @username/.test(text))
		return world.taken.has(inputs.username) ? [{ x: 1 }] : [];
	if (/UPDATE trainees/.test(text)) return [{ x: 1 }];
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
const personService = require('../../src/modules/persons/personService');
personService.syncPersonInTx = async () => null;
personService.syncPerson = async () => null;
const svc = require('../../src/modules/training/trainees/traineeAccountService');

const T = (o) => ({
	id: 'HV20270001',
	full_name: '[TEST] Nguyễn Văn A',
	email: null,
	phone: null,
	national_id: '040201010437',
	is_active: true,
	hidden_at: null,
	account_granted: false,
	...o,
});
const insertUser = () => log.find((q) => /INSERT INTO users/.test(q.text));

test('traineeLoginOf: 12 số / 9 số (CMND cũ), bỏ khoảng trắng; còn lại ⇒ null', () => {
	assert.equal(svc.traineeLoginOf('040201010437'), '040201010437');
	assert.equal(svc.traineeLoginOf(' 040 201 010 437 '), '040201010437');
	assert.equal(svc.traineeLoginOf('186543210'), '186543210');
	assert.equal(svc.traineeLoginOf('04020101043'), null);
	assert.equal(svc.traineeLoginOf('A40201010437'), null);
	assert.equal(svc.traineeLoginOf(null), null);
	assert.equal(svc.DEFAULT_TRAINEE_PASSWORD, 'CDT@2026');
});

test('cấp: tên đăng nhập = CCCD, mật khẩu CDT@2026 băm bcrypt, buộc đổi mật khẩu', async () => {
	log.length = 0;
	world.trainees = [T({})];
	world.taken = new Set();
	const r = await svc.grantAccounts(['HV20270001'], 'ADMIN');
	assert.equal(r.skipped.length, 0);
	assert.equal(r.credentials.length, 1);
	assert.equal(r.credentials[0].username, '040201010437');
	const ins = insertUser();
	assert.equal(ins.inputs.username, '040201010437');
	assert.notEqual(ins.inputs.password, 'CDT@2026', 'không lưu mật khẩu dạng văn bản thuần');
	assert.match(ins.inputs.password, /^\$2[aby]\$12\$/);
	assert.equal(await bcrypt.compare('CDT@2026', ins.inputs.password), true);
	assert.match(ins.text, /must_change_password/);
	assert.ok(log.some((q) => q.text === 'COMMIT'));
});

test('thiếu CCCD / CCCD sai định dạng ⇒ bỏ qua có lý do, không tạo tài khoản', async () => {
	log.length = 0;
	world.trainees = [
		T({ id: 'HV1', national_id: null }),
		T({ id: 'HV2', national_id: '  ' }),
		T({ id: 'HV3', national_id: '12345' }),
	];
	const r = await svc.grantAccounts(['HV1', 'HV2', 'HV3'], 'ADMIN');
	assert.equal(r.credentials.length, 0);
	assert.deepEqual(
		r.skipped.map((s) => s.trainee_id),
		['HV1', 'HV2', 'HV3'],
	);
	assert.match(r.skipped[0].reason, /chưa có số CCCD/);
	assert.match(r.skipped[1].reason, /chưa có số CCCD/);
	assert.match(r.skipped[2].reason, /không hợp lệ/);
	assert.equal(insertUser(), undefined);
});

test('CCCD đã là tên đăng nhập của tài khoản khác ⇒ bỏ qua, ROLLBACK, không ghi đè', async () => {
	log.length = 0;
	world.trainees = [T({})];
	world.taken = new Set(['040201010437']);
	const r = await svc.grantAccounts(['HV20270001'], 'ADMIN');
	assert.equal(r.credentials.length, 0);
	assert.equal(r.skipped.length, 1);
	assert.match(r.skipped[0].reason, /040201010437 đã là tên đăng nhập của một tài khoản khác/);
	assert.equal(insertUser(), undefined);
	assert.ok(log.some((q) => q.text === 'ROLLBACK'));
});

test('trùng username lọt qua kiểm tra (cấp song song) ⇒ lý do rõ ràng, không lộ tên ràng buộc', async () => {
	log.length = 0;
	world.trainees = [T({})];
	world.taken = new Set();
	install(async (text) => {
		if (/INSERT INTO users/.test(text))
			throw Object.assign(
				new Error('duplicate key value violates unique constraint "uq_users_username"'),
				{
					code: '23505',
					severity: 'ERROR',
					constraint: 'uq_users_username',
				},
			);
		if (/FROM trainees t/.test(text)) return world.trainees;
		if (/FROM roles/.test(text)) return [{ id: 'VT09', code: 'trainee' }];
		return [];
	});
	const r = await svc.grantAccounts(['HV20270001'], 'ADMIN');
	assert.equal(r.credentials.length, 0);
	assert.match(r.skipped[0].reason, /đã là tên đăng nhập của một tài khoản khác/);
	assert.doesNotMatch(r.skipped[0].reason, /uq_users_username|violates/);
});
