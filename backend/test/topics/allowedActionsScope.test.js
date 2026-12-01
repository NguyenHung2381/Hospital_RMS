// allowed_actions (topicPolicy.computeAllowedActions) phải khớp chốt phạm vi của route ghi
// (topicScoped — H079/H080): vai trò xem 'all' nhưng duyệt 'department' / sửa 'own' không
// được mời duyệt / nộp / cấp tài khoản cho đề tài ngoài phạm vi. Thấy khi thử trên trình
// duyệt: "Việc của tôi" liệt kê đề tài khoa khác là "chờ bạn duyệt", bấm duyệt thì 403.
const test = require('node:test');
const assert = require('node:assert/strict');
const TEMPLATES = require('../../database/seed/system-roles.json');
const { computeAllowedActions } = require('../../src/modules/topics/topicPolicy');

const user = (grants, id = 'U1') => ({
	id,
	department_id: 'K1',
	permissions: new Set(Object.keys(grants)),
	permissionScopes: new Map(Object.entries(grants).filter(([, s]) => s)),
});
const seedUser = (code) => {
	const t = TEMPLATES[code];
	const keys = new Set(Object.keys(t.grants));
	if (t.superuser) keys.add('system:manage');
	return {
		id: `U_${code}`,
		department_id: 'K1',
		permissions: keys,
		permissionScopes: new Map(Object.entries(t.grants).filter(([, s]) => s)),
	};
};
// Xem mọi đề tài; sửa đề tài mình tham gia; duyệt đề tài cùng khoa; cấp tài khoản
const MIX = user({
	'topics:read': 'all',
	'topics:update': 'own',
	'topics:approve': 'department',
	'users:create': 'all',
});
const topic = (status, department_id, extra = {}) => ({
	id: 'DT',
	status,
	department_id,
	...extra,
});

test('duyệt phạm vi khoa: đề tài khoa khác KHÔNG có approve; cùng khoa thì có', () => {
	assert.deepEqual(computeAllowedActions(topic('submitted', 'K2', { is_member: 0 }), MIX), []);
	assert.deepEqual(computeAllowedActions(topic('submitted', 'K1', { is_member: 0 }), MIX), [
		'approve',
		'reject',
		'request_supplement',
	]);
});

test('sửa phạm vi own: chỉ mời nộp lại đề tài mình tham gia (is_member ở danh sách / members ở chi tiết)', () => {
	assert.ok(
		!computeAllowedActions(topic('supplement', 'K1', { is_member: 0 }), MIX).includes('submit'),
	);
	assert.ok(
		computeAllowedActions(topic('supplement', 'K1', { is_member: 1 }), MIX).includes('submit'),
	);
	assert.ok(
		computeAllowedActions(
			topic('supplement', 'K2', { members: [{ user_id: 'U1' }] }),
			MIX,
		).includes('submit'),
	);
	assert.ok(
		!computeAllowedActions(
			topic('supplement', 'K1', { members: [{ user_id: 'U9' }] }),
			MIX,
		).includes('submit'),
	);
	// thiếu thông tin thành viên ⇒ không mời (fail closed)
	assert.ok(!computeAllowedActions(topic('supplement', 'K1'), MIX).includes('submit'));
});

test('cấp tài khoản phạm vi khoa: đề tài khoa khác không có grant_accounts', () => {
	const DEPT = user({
		'topics:read': 'all',
		'topics:update': 'department',
		'users:create': 'department',
	});
	assert.ok(!computeAllowedActions(topic('approved', 'K2'), DEPT).includes('grant_accounts'));
	assert.ok(computeAllowedActions(topic('approved', 'K1'), DEPT).includes('grant_accounts'));
});

test('vai trò mẫu (một phạm vi mỗi quyền): hành vi như cũ', () => {
	const other = topic('submitted', 'K2', { is_member: 0 });
	for (const code of ['admin', 'director', 'review_council'])
		assert.ok(computeAllowedActions(other, seedUser(code)).includes('approve'), code);
	assert.ok(
		computeAllowedActions(topic('approved', 'K2'), seedUser('admin')).includes('grant_accounts'),
	);
	// chủ nhiệm (sửa own) nộp lại đề tài mình tham gia, không phải đề tài người khác
	const leader = seedUser('topic_leader');
	assert.ok(
		computeAllowedActions(topic('supplement', 'K2', { is_member: 1 }), leader).includes('submit'),
	);
	assert.ok(
		!computeAllowedActions(topic('supplement', 'K2', { is_member: 0 }), leader).includes('submit'),
	);
});
