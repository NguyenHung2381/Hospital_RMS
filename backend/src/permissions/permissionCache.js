const { getPool, sql, queryAll } = require('../config/db');
const { createLocalCache } = require('./localCache');

// role_id → { keys: Set<"resource:action">, scopes: Map<key, scope> }, giữ 5 phút.
// clear(roleId) xóa 1 vai trò (bỏ trống = tất cả) ở instance này VÀ báo các instance khác.
const { get, set, clear } = createLocalCache('permissions', 5 * 60 * 1000);

// Superuser là cờ roles.is_superuser. Trong bộ quyền nạp vào req.user nó hiện
// dưới dạng key 'system:manage' để mọi chỗ kiểm tra (hasPermission,
// privilegeGuard, frontend) dùng chung một cách hỏi.
// CSDL phải đã nâng cấp — permissions/index.js kiểm tra lúc khởi động.
const SUPERUSER_KEY = 'system:manage';

const load = async (roleId) => {
	const cached = get(roleId);
	if (cached) return cached;

	const pool = await getPool();
	const sets = await queryAll(pool.request().input('role_id', sql.VarChar(20), roleId), [
		`
      SELECT p.resource, p.action, rp.scope
      FROM permissions p
      INNER JOIN role_permissions rp ON rp.permission_id = p.id
      WHERE rp.role_id = @role_id
      ORDER BY p.resource, p.action -- frontend so thứ tự để biết quyền có đổi không
		`,
		`
      SELECT is_superuser FROM roles WHERE id = @role_id
		`,
	]);

	const keys = new Set();
	const scopes = new Map();
	for (const r of sets[0]) {
		const key = `${r.resource}:${r.action}`;
		keys.add(key);
		if (r.scope) scopes.set(key, r.scope);
	}
	if (sets[1][0]?.is_superuser) keys.add(SUPERUSER_KEY);
	const perms = { keys, scopes };
	set(roleId, perms);
	return perms;
};

module.exports = { load, clear };
