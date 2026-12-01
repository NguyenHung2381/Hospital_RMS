// Hardening H014 / H015 (security-audit run-1) cho chốt chặn leo thang quyền
// (modules/access/privilegeGuard.js). Quyền của vai trò đích lấy từ permissionCache,
// ở đây thay bằng dữ liệu giả (không cần DB).
const test = require('node:test');
const assert = require('node:assert/strict');
const permCache = require('../../src/permissions/permissionCache');

// grants: { key: scope } — scope null/undefined ⇒ không có trong Map (như permissionCache)
const perms = (grants) => ({
	keys: new Set(Object.keys(grants)),
	scopes: new Map(Object.entries(grants).filter(([, s]) => s)),
});
const ROLES = {
	SUPER: perms({ 'system:manage': null }),
	// Quản trị được ủy quyền (không phải superuser)
	ADMIN: perms({
		'roles:manage': null,
		'users:read': 'all',
		'users:update': 'all',
		'topics:read': 'all',
		'topics:approve': 'all',
	}),
	// Cùng tập quyền với ADMIN nhưng là vai trò khác
	ADMIN_TWIN: perms({
		'roles:manage': null,
		'users:read': 'all',
		'users:update': 'all',
		'topics:read': 'all',
		'topics:approve': 'all',
	}),
	// Quản trị hẹp hơn ADMIN (thiếu topics:approve)
	ADMIN_LITE: perms({
		'roles:manage': null,
		'users:read': 'all',
		'users:update': 'all',
		'topics:read': 'all',
	}),
	TK: perms({
		'users:read': 'department',
		'users:update': 'department',
		'topics:read': 'department',
		'roles:manage': null,
	}),
	MEM: perms({ 'topics:read': 'own' }),
	// Dòng cũ / sửa tay: topics:read không có scope (NULL) — lúc chạy thành rộng nhất
	LEGACY_NULL: perms({ 'topics:read': null }),
	// Scope không hợp lệ
	LEGACY_BAD: { keys: new Set(['topics:read']), scopes: new Map([['topics:read', 'everything']]) },
};
permCache.load = async (id) => ROLES[id] ?? perms({});
const g = require('../../src/modules/access/privilegeGuard');

const actor = (role, dept = 'K1') => ({
	id: `u-${role}`,
	role_id: role,
	department_id: dept,
	permissions: ROLES[role].keys,
	permissionScopes: ROLES[role].scopes,
});
const forbidden = (fn) => assert.rejects(fn, (e) => e.statusCode === 403);

test('H014: lượt cấp đích có scope NULL / không hợp lệ được coi là phạm vi rộng nhất', async () => {
	const tk = actor('TK'); // topics:read chỉ trong khoa
	// Nhân bản vai trò (cloneRole gọi assertCanChangeGrants(actor, [], grants)) mang dòng NULL
	await forbidden(async () =>
		g.assertCanChangeGrants(tk, [], [{ key: 'topics:read', scope: null }]),
	);
	await forbidden(async () =>
		g.assertCanChangeGrants(tk, [], [{ key: 'topics:read', scope: 'everything' }]),
	);
	// Gán vai trò mang dòng đó cũng bị chặn
	await forbidden(() => g.assertCanAssignRole(tk, 'LEGACY_NULL'));
	await forbidden(() => g.assertCanAssignRole(tk, 'LEGACY_BAD'));
	// Người có phạm vi toàn viện vẫn làm được (không chặn nhầm)
	const admin = actor('ADMIN');
	g.assertCanChangeGrants(admin, [], [{ key: 'topics:read', scope: null }]);
	await g.assertCanAssignRole(admin, 'LEGACY_NULL');
	// Resource không có phạm vi: scope NULL vẫn bình thường
	g.assertCanChangeGrants(tk, [], [{ key: 'roles:manage', scope: null }]);
});

test('H014: scope không hợp lệ của CHÍNH actor là hẹp nhất (fail-closed)', async () => {
	const weird = {
		id: 'u-weird',
		role_id: 'X',
		department_id: 'K1',
		permissions: new Set(['topics:read']),
		permissionScopes: new Map([['topics:read', 'everything']]),
	};
	await forbidden(async () =>
		g.assertCanChangeGrants(weird, [], [{ key: 'topics:read', scope: 'own' }]),
	);
});

test('H015: đặt lại mật khẩu tài khoản quản trị ngang quyền bị từ chối', async () => {
	const admin = actor('ADMIN');
	const reset = { resetPassword: true };
	// Cùng vai trò
	await forbidden(() =>
		g.assertCanManageUser(admin, { department_id: 'K2', role_id: 'ADMIN' }, 'update', reset),
	);
	// Vai trò khác nhưng cùng tập quyền
	await forbidden(() =>
		g.assertCanManageUser(admin, { department_id: 'K2', role_id: 'ADMIN_TWIN' }, 'update', reset),
	);
	// Sửa thông tin (không phải đặt lại mật khẩu) vẫn theo luật cũ: ngang quyền được phép
	await g.assertCanManageUser(admin, { department_id: 'K2', role_id: 'ADMIN_TWIN' }, 'update');
});

test('H015: rộng hơn hẳn, tài khoản không có quyền quản trị, hoặc superuser thì được', async () => {
	const reset = { resetPassword: true };
	await g.assertCanManageUser(
		actor('ADMIN'),
		{ department_id: 'K2', role_id: 'ADMIN_LITE' },
		'update',
		reset,
	);
	await g.assertCanManageUser(
		actor('ADMIN'),
		{ department_id: 'K2', role_id: 'MEM' },
		'update',
		reset,
	);
	await g.assertCanManageUser(
		actor('TK'),
		{ department_id: 'K1', role_id: 'MEM' },
		'update',
		reset,
	);
	await g.assertCanManageUser(
		actor('SUPER'),
		{ department_id: 'K2', role_id: 'ADMIN' },
		'update',
		reset,
	);
	// Tài khoản chưa gán vai trò
	await g.assertCanManageUser(
		actor('ADMIN'),
		{ department_id: 'K2', role_id: null },
		'update',
		reset,
	);
});

test('H015: route đặt lại mật khẩu (userController) truyền resetPassword cho chốt chặn', () => {
	const src = require('fs').readFileSync(
		require.resolve('../../src/modules/users/userController.js'),
		'utf8',
	);
	const body = src.slice(src.indexOf('const resetPassword = asyncHandler'));
	assert.match(body.slice(0, 400), /resetPassword: true/);
});
