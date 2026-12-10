// Cấp tài khoản cho hồ sơ vào lớp không qua courseController (nhập Excel có duyệt, kéo từ danh
// sách chờ, chuyển khóa / lớp): cùng luật với duyệt tay — người thực hiện phải có trainees:manage.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const ROLES = { U_OK: 'R_OK', U_ADMIN: 'R_ADMIN', U_NO: 'R_NO' };
const log = install(async (text, inputs) => {
	if (/FROM users WHERE id = @id/.test(text)) {
		if (inputs.id === 'U_OFF') return [{ role_id: 'R_OK', is_active: false }];
		const role_id = ROLES[inputs.id];
		return role_id ? [{ role_id, is_active: true }] : [];
	}
	if (/FROM permissions p/.test(text)) {
		if (inputs.role_id === 'R_OK') return [{ resource: 'trainees', action: 'manage', scope: null }];
		if (inputs.role_id === 'R_ADMIN')
			return [{ resource: 'system', action: 'manage', scope: null }];
		return [{ resource: 'courses', action: 'approve', scope: null }];
	}
	if (/FROM course_enrollments e/.test(text)) return [{ trainee_id: 'T1' }];
	// Danh sách hồ sơ đủ điều kiện cấp (grantAfterApproval): rỗng ⇒ dừng trước khi tạo tài khoản
	return [];
});

const svc = require('../../src/modules/training/trainees/traineeAccountService');

const eligibleQueries = () => log.filter((l) => /SELECT t\.id FROM trainees t/.test(l.text));

test('người thực hiện có trainees:manage ⇒ tra học viên của hồ sơ rồi cấp', async () => {
	log.length = 0;
	await svc.grantForEnrollments(['E1', 'E1', null], 'U_OK');
	const enr = log.find((l) => /FROM course_enrollments e/.test(l.text));
	assert.deepEqual(JSON.parse(enr.inputs.ids), ['E1']);
	assert.match(enr.text, /status = 'approved'/);
	assert.equal(eligibleQueries().length, 1);
	assert.deepEqual(JSON.parse(eligibleQueries()[0].inputs.ids), ['T1']);
});

test('quản trị (system:manage) ⇒ cấp', async () => {
	log.length = 0;
	await svc.grantForEnrollments(['E1'], 'U_ADMIN');
	assert.equal(eligibleQueries().length, 1);
});

test('thiếu trainees:manage ⇒ không cấp', async () => {
	log.length = 0;
	assert.deepEqual(await svc.grantForEnrollments(['E1'], 'U_NO'), []);
	assert.equal(eligibleQueries().length, 0);
});

test('tài khoản người thực hiện đã khóa / không có ⇒ không cấp', async () => {
	for (const actor of ['U_OFF', 'U_GONE', null]) {
		log.length = 0;
		assert.deepEqual(await svc.grantForEnrollments(['E1'], actor), []);
		assert.equal(eligibleQueries().length, 0);
	}
});

test('không có hồ sơ ⇒ không truy vấn gì', async () => {
	log.length = 0;
	assert.deepEqual(await svc.grantForEnrollments([], 'U_OK'), []);
	assert.equal(log.length, 0);
});
