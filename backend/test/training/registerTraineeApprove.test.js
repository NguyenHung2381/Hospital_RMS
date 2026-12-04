// L-10: ghi danh hộ chỉ tự duyệt khi người gọi có courses:approve.
// Duyệt xong cấp tài khoản học viên luôn — chỉ khi người gọi có thêm trainees:manage.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');
install(async () => []);

const svc = require('../../src/modules/training/courses/courseEnrollmentService');
const decided = [];
svc.registerTrainee = async () => ({ id: 'E1', status: 'pending' });
svc.registerStaff = svc.registerTrainee;
svc.decideEnrollment = async (id, status) => {
	decided.push([id, status]);
	return { id, trainee_id: 'T1', status, waitlist_position: null };
};
const grantCalls = [];
require('../../src/modules/training/trainees/traineeAccountService').grantAfterApproval = async (
	ids,
	actorId,
) => {
	grantCalls.push([ids, actorId]);
	return [{ trainee_id: 'T1', user_id: 'HV000001', username: 'NVA_0001', password_plain: 'x' }];
};
require('../../src/modules/forms/formCustomValueService').save = async () => {};
const ctrl = require('../../src/modules/training/courses/courseController');

const mk = (...perms) => ({
	id: 'U1',
	permissions: new Set(perms),
	permissionScopes: new Map(),
});
const run = (user) =>
	new Promise((resolve) => {
		const req = { params: { id: 'KH1' }, body: { trainee_id: 'T1' }, user };
		const res = { status: () => res, json: (b) => resolve(b) };
		ctrl.registerTrainee(req, res, (e) => resolve(e));
	});

test('chỉ courses:create ⇒ đăng ký giữ pending, không gọi decideEnrollment', async () => {
	const out = await run(mk('courses:create'));
	assert.equal(decided.length, 0);
	assert.equal((out.data ?? out).status, 'pending');
});

test('có courses:approve ⇒ duyệt như cũ', async () => {
	const out = await run(mk('courses:create', 'courses:approve'));
	assert.deepEqual(decided, [['E1', 'approved']]);
	assert.equal((out.data ?? out).status, 'approved');
});

test('duyệt nhưng thiếu trainees:manage ⇒ không cấp tài khoản', async () => {
	grantCalls.length = 0;
	const out = await run(mk('courses:create', 'courses:approve'));
	assert.equal(grantCalls.length, 0);
	assert.deepEqual((out.data ?? out).granted_accounts, []);
});

test('duyệt + có trainees:manage ⇒ cấp tài khoản, trả mật khẩu tạm cho người duyệt', async () => {
	grantCalls.length = 0;
	const out = await run(mk('courses:create', 'courses:approve', 'trainees:manage'));
	assert.deepEqual(grantCalls, [[['T1'], 'U1']]);
	assert.equal((out.data ?? out).granted_accounts[0].username, 'NVA_0001');
});

test('chưa duyệt (pending) ⇒ không cấp dù có trainees:manage', async () => {
	grantCalls.length = 0;
	await run(mk('courses:create', 'trainees:manage'));
	assert.equal(grantCalls.length, 0);
});

test('PUT decide: duyệt ⇒ cấp; từ chối ⇒ không cấp', async () => {
	const decide = (status) =>
		new Promise((resolve) => {
			const req = {
				params: { enrollmentId: 'E1' },
				body: { status },
				user: mk('courses:approve', 'trainees:manage'),
			};
			const res = { status: () => res, json: (b) => resolve(b) };
			ctrl.decideEnrollment(req, res, (e) => resolve(e));
		});
	grantCalls.length = 0;
	const ok = await decide('approved');
	assert.equal(grantCalls.length, 1);
	assert.equal((ok.data ?? ok).granted_accounts.length, 1);
	grantCalls.length = 0;
	const no = await decide('rejected');
	assert.equal(grantCalls.length, 0);
	assert.deepEqual((no.data ?? no).granted_accounts, []);
});
