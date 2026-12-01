// POST /topics/:id/members/grant-accounts tạo / mở lại / nâng quyền tài khoản thành viên và
// TRẢ MẬT KHẨU TẠM cho người gọi ⇒ chỉ quản trị / quản lý NCKH (users:create + topics:update
// phạm vi khác 'own'). Trước đây route chỉ đòi topics:update và router.param kiểm theo phạm vi
// XEM: chủ nhiệm đề tài (topics:update 'own') — kể cả khi chỉ là thành viên thường của đề tài,
// ngoài mọi mốc thời gian — nhận được tên đăng nhập + mật khẩu tạm của đồng nghiệp.
// Chạy qua router /topics THẬT với vai trò mẫu (database/seed/system-roles.json), CSDL giả;
// chỉ bỏ qua authenticate và chính việc cấp tài khoản (ghi lại lời gọi).
process.env.JWT_SECRET = 'test-secret';
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { install } = require('../auth/fakeDb');
const TEMPLATES = require('../../database/seed/system-roles.json');

// Đề tài đã duyệt, khoa K1. LEADX chủ nhiệm, PLAINX thành viên thường (cả hai giữ vai trò topic_leader)
const MEMBERSHIP = { LEADX: 'leader', PLAINX: 'member' };
install(async (text, inputs) => {
	if (/SELECT t\.department_id,\s+CASE WHEN EXISTS/.test(text))
		return inputs.id === 'TVX1'
			? [{ department_id: 'K1', is_member: MEMBERSHIP[inputs.uid] ? 1 : 0 }]
			: [];
	return [];
});
require('../../src/modules/events/eventService').broadcast = () => {};
const topicService = require('../../src/modules/topics/topicService');
topicService.getById = async (id) => ({ id, status: 'approved', is_legacy: 0 });
const topicMemberService = require('../../src/modules/topics/topicMemberService');
const grantCalls = [];
topicMemberService.grantAccounts = async (...a) => {
	grantCalls.push(a);
	return {
		credentials: [{ member_id: 'MVX9', username: 'DC_4242', password_plain: 'Tam#123456' }],
	};
};

const auth = require('../../src/middlewares/auth');
let currentUser = null;
auth.authenticate = (req, _res, next) => {
	req.user = currentUser;
	next();
};
const router = require('../../src/modules/topics/topics.routes');
const { computeAllowedActions } = require('../../src/modules/topics/topicPolicy');

const app = express();
app.use(express.json());
app.use('/topics', router);
app.use((err, _req, res, _next) =>
	res.status(err.statusCode || err.status || 500).json({ success: false, message: err.message }),
);
let server;
test.before(async () => {
	await new Promise((resolve) => {
		server = app.listen(0, resolve);
	});
});
test.after(() => server.close());

const grant = async (user) => {
	currentUser = user;
	grantCalls.length = 0;
	const res = await fetch(
		`http://127.0.0.1:${server.address().port}/topics/TVX1/members/grant-accounts`,
		{ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' },
	);
	const body = await res.json().catch(() => null);
	return { status: res.status, body, called: grantCalls.length };
};

/** Người dùng theo vai trò mẫu */
const seedUser = (code, id = `U_${code}`) => {
	const t = TEMPLATES[code];
	const keys = new Set(Object.keys(t.grants));
	if (t.superuser) keys.add('system:manage');
	return {
		id,
		role_id: t.id,
		department_id: 'K1',
		permissions: keys,
		permissionScopes: new Map(Object.entries(t.grants).filter(([, s]) => s)),
	};
};
const customUser = (id, grants) => ({
	id,
	role_id: 'VT_X',
	department_id: 'K1',
	permissions: new Set(Object.keys(grants)),
	permissionScopes: new Map(Object.entries(grants).filter(([, s]) => s)),
});

for (const [label, user] of [
	['topic_leader là thành viên thường', seedUser('topic_leader', 'PLAINX')],
	['topic_leader là chủ nhiệm', seedUser('topic_leader', 'LEADX')],
	['member', seedUser('member', 'PLAINX')],
	['dept_head', seedUser('dept_head')],
	['director', seedUser('director')],
	['trainee', seedUser('trainee')],
]) {
	test(`grant-accounts: ${label} ⇒ 403, không cấp, không lộ mật khẩu tạm`, async () => {
		const r = await grant(user);
		assert.equal(r.status, 403);
		assert.equal(r.called, 0);
		assert.doesNotMatch(JSON.stringify(r.body), /password_plain/);
	});
}

test('grant-accounts: topics:update phạm vi own + users:create vẫn 403 (chặn theo phạm vi ở controller)', async () => {
	const r = await grant(
		customUser('PLAINX', {
			'topics:read': 'own',
			'topics:update': 'own',
			'users:create': 'all',
		}),
	);
	assert.equal(r.status, 403);
	assert.equal(r.called, 0);
});

test('grant-accounts: topics:update toàn viện nhưng thiếu users:create ⇒ 403 ở route', async () => {
	const r = await grant(customUser('U_NOUSR', { 'topics:read': 'all', 'topics:update': 'all' }));
	assert.equal(r.status, 403);
	assert.equal(r.called, 0);
});

for (const code of ['superadmin', 'admin', 'research_manager']) {
	test(`grant-accounts: ${code} ⇒ cấp được (đối chứng)`, async () => {
		const r = await grant(seedUser(code));
		assert.equal(r.status, 200, JSON.stringify(r.body));
		assert.equal(r.called, 1);
	});
}

test('grant-accounts: phạm vi khoa + users:create, đề tài cùng khoa ⇒ cấp được', async () => {
	const r = await grant(
		customUser('U_DEPT', {
			'topics:read': 'department',
			'topics:update': 'department',
			'users:create': 'department',
		}),
	);
	assert.equal(r.status, 200, JSON.stringify(r.body));
});

test('allowedActions: không mời chủ nhiệm đề tài cấp tài khoản; quản trị / quản lý NCKH thì có', () => {
	const topic = { status: 'approved', is_legacy: false };
	assert.ok(!computeAllowedActions(topic, seedUser('topic_leader')).includes('grant_accounts'));
	assert.ok(!computeAllowedActions(topic, seedUser('member')).includes('grant_accounts'));
	assert.ok(computeAllowedActions(topic, seedUser('admin')).includes('grant_accounts'));
	assert.ok(computeAllowedActions(topic, seedUser('research_manager')).includes('grant_accounts'));
	assert.ok(
		!computeAllowedActions({ ...topic, is_legacy: true }, seedUser('admin')).includes(
			'grant_accounts',
		),
	);
});
