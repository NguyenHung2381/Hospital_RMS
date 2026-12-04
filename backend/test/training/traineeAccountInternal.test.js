// Học viên NỘI VIỆN không được cấp tài khoản học viên riêng (quyết định 2026-12-04): đăng nhập bằng
// tài khoản nhân viên. Hồ sơ đã gắn nhân viên ⇒ staff_accounts; hồ sơ "Là nhân viên bệnh viện"
// chưa gắn ⇒ tìm tài khoản nhân viên (cùng danh tính, hoặc họ tên + ngày sinh) rồi gắn.
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../../src/config/db');
const { install } = require('../auth/fakeDb');

const world = { trainees: [], byPerson: [], sameDob: [], other: [], updated: true };
const handler = async (text) => {
	if (/FROM trainees t/.test(text)) return world.trainees;
	if (/FROM roles/.test(text)) return [{ id: 'VT09', code: 'trainee' }];
	if (/u\.person_id = @pid/.test(text)) return world.byPerson;
	if (/u\.date_of_birth = /.test(text)) return world.sameDob;
	if (/WHERE staff_user_id = @uid/.test(text)) return world.other;
	if (/UPDATE trainees SET staff_user_id/.test(text)) return world.updated ? [{ x: 1 }] : [];
	if (/UPDATE trainees/.test(text)) return [{ x: 1 }];
	return [];
};
const log = install(handler);
db.lockResource = async () => true;
require('../../src/modules/events/eventService').broadcast = () => {};
const personService = require('../../src/modules/persons/personService');
personService.syncPersonInTx = async () => null;
personService.syncPerson = async () => null;
const svc = require('../../src/modules/training/trainees/traineeAccountService');

const T = (o) => ({
	id: 'HV1',
	full_name: '[TEST] Hoàng Trần Thuỷ',
	email: null,
	phone: null,
	national_id: '040198025414',
	is_active: true,
	hidden_at: null,
	account_granted: false,
	is_employee: false,
	staff_user_id: null,
	staff_username: null,
	dob: '1998-07-15',
	person_id: null,
	...o,
});
const reset = (o) => {
	log.length = 0;
	Object.assign(world, { trainees: [], byPerson: [], sameDob: [], other: [], updated: true }, o);
};
const has = (re) => log.some((q) => re.test(q.text));
const linkUpdate = () => log.find((q) => /UPDATE trainees SET staff_user_id/.test(q.text));

test('hồ sơ đã gắn nhân viên ⇒ không cấp tài khoản học viên, trả tài khoản nhân viên', async () => {
	reset({ trainees: [T({ is_employee: true, staff_user_id: 'NV01', staff_username: 'thuy.ht' })] });
	const r = await svc.grantAccounts(['HV1'], 'ADMIN');
	assert.equal(r.credentials.length, 0);
	assert.equal(r.skipped.length, 0);
	assert.deepEqual(r.staff_accounts, [
		{
			trainee_id: 'HV1',
			full_name: '[TEST] Hoàng Trần Thuỷ',
			user_id: 'NV01',
			username: 'thuy.ht',
			newly_linked: false,
		},
	]);
	assert.equal(has(/INSERT INTO users/), false);
	assert.equal(linkUpdate(), undefined);
});

test('nội viện chưa gắn, cùng danh tính (person) ⇒ gắn tài khoản nhân viên, không cần CCCD', async () => {
	reset({
		trainees: [T({ is_employee: true, person_id: 'P1', national_id: null })],
		byPerson: [{ id: 'NV01', username: 'thuy.ht', full_name: 'Hoàng Trần Thủy' }],
	});
	const r = await svc.grantAccounts(['HV1'], 'ADMIN');
	assert.equal(r.credentials.length, 0);
	assert.equal(r.skipped.length, 0);
	assert.equal(r.staff_accounts.length, 1);
	assert.equal(r.staff_accounts[0].user_id, 'NV01');
	assert.equal(r.staff_accounts[0].newly_linked, true);
	const upd = linkUpdate();
	assert.equal(upd.inputs.uid, 'NV01');
	assert.equal(upd.inputs.tid, 'HV1');
	assert.match(upd.text, /staff_user_id IS NULL/);
	assert.ok(has(/^COMMIT$/));
	assert.equal(has(/INSERT INTO users/), false);
});

test('không có danh tính ⇒ khớp họ tên (không dấu, Thuỷ = Thủy) + ngày sinh', async () => {
	reset({
		trainees: [T({ is_employee: true })],
		sameDob: [
			{ id: 'NV02', username: 'khac', full_name: 'Nguyễn Văn B' },
			{ id: 'NV01', username: 'thuy.ht', full_name: '[TEST]  Hoàng Trần Thủy' },
		],
	});
	const r = await svc.grantAccounts(['HV1'], 'ADMIN');
	assert.equal(r.staff_accounts[0]?.user_id, 'NV01');
	assert.equal(linkUpdate().inputs.uid, 'NV01');
});

test('không tìm được / thiếu ngày sinh / nhiều người ⇒ bỏ qua có lý do, KHÔNG cấp tài khoản học viên', async () => {
	reset({ trainees: [T({ is_employee: true })] });
	let r = await svc.grantAccounts(['HV1'], 'ADMIN');
	assert.match(r.skipped[0].reason, /không tìm thấy tài khoản nhân viên/);
	assert.equal(r.staff_accounts.length, 0);

	reset({ trainees: [T({ is_employee: true, dob: null })] });
	r = await svc.grantAccounts(['HV1'], 'ADMIN');
	assert.match(r.skipped[0].reason, /chưa có ngày sinh/);

	reset({
		trainees: [T({ is_employee: true })],
		sameDob: [
			{ id: 'NV01', username: 'a', full_name: '[TEST] Hoàng Trần Thuỷ' },
			{ id: 'NV03', username: 'b', full_name: '[TEST] Hoàng Trần Thuỷ' },
		],
	});
	r = await svc.grantAccounts(['HV1'], 'ADMIN');
	assert.match(r.skipped[0].reason, /nhiều tài khoản nhân viên/);
	assert.equal(has(/INSERT INTO users/), false);
	assert.equal(linkUpdate(), undefined);
});

test('nhân viên đã có hồ sơ học viên khác ⇒ không gắn, ROLLBACK, hướng dẫn gộp', async () => {
	reset({
		trainees: [T({ is_employee: true })],
		sameDob: [{ id: 'NV01', username: 'thuy.ht', full_name: '[TEST] Hoàng Trần Thuỷ' }],
		other: [{ id: 'HV9' }],
	});
	const r = await svc.grantAccounts(['HV1'], 'ADMIN');
	assert.match(r.skipped[0].reason, /đã có hồ sơ học viên khác.*Gộp học viên/);
	assert.equal(linkUpdate(), undefined);
	assert.ok(has(/^ROLLBACK$/));
});

test('hồ sơ vừa bị gắn tài khoản khác (UPDATE 0 dòng) ⇒ bỏ qua, ROLLBACK', async () => {
	reset({
		trainees: [T({ is_employee: true })],
		sameDob: [{ id: 'NV01', username: 'thuy.ht', full_name: '[TEST] Hoàng Trần Thuỷ' }],
		updated: false,
	});
	const r = await svc.grantAccounts(['HV1'], 'ADMIN');
	assert.equal(r.staff_accounts.length, 0);
	assert.match(r.skipped[0].reason, /vừa được gắn tài khoản khác/);
	assert.ok(has(/^ROLLBACK$/));
});

test('chọn lẫn ngoại viện + nội viện ⇒ ngoại viện cấp tài khoản học viên, nội viện dùng tài khoản nhân viên', async () => {
	reset({
		trainees: [
			T({ id: 'HV1', is_employee: true, staff_user_id: 'NV01', staff_username: 'thuy.ht' }),
			T({ id: 'HV2', full_name: '[TEST] Ngoại Viện', national_id: '040201010437' }),
		],
	});
	const r = await svc.grantAccounts(['HV1', 'HV2'], 'ADMIN');
	assert.deepEqual(
		r.credentials.map((c) => c.trainee_id),
		['HV2'],
	);
	assert.deepEqual(
		r.staff_accounts.map((s) => s.trainee_id),
		['HV1'],
	);
});

test('đã có tài khoản học viên riêng (cấp trước đây) ⇒ giữ nguyên, báo "đã có tài khoản"', async () => {
	reset({ trainees: [T({ is_employee: true, staff_user_id: 'NV01', account_granted: true })] });
	const r = await svc.grantAccounts(['HV1'], 'ADMIN');
	assert.equal(r.staff_accounts.length, 0);
	assert.match(r.skipped[0].reason, /đã có tài khoản/);
});
