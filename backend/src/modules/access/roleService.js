const {
	getPool,
	sql,
	withActorTransaction,
	queryAll,
	crossApply,
	ilike,
} = require('../../config/db');
const { createCrudService } = require('../../shared/crudService');
const { broadcast } = require('../events/eventService');
const { paging } = require('../../utils/paging');
const { remember, invalidate } = require('../../utils/cache');
const permCache = require('../../permissions/permissionCache');
const { httpError } = require('../../utils/httpError');
const { genSeq2Id } = require('../../utils/idGenerator');

// Cùng prefix `lookup:roles:` mà createCrudService('roles', ...) tự invalidate
// sau update/remove — getAll/create ở dưới bị override nên tự quản cache riêng.
const CACHE_PREFIX = 'lookup:roles:';

const base = createCrudService('roles', 4, '', [
	{ table: 'users', column: 'role_id', label: 'tài khoản' },
]);

// Override getAll để kèm user_count (số tài khoản đang gán vai trò) và
// permission_count (số quyền đã gán cho vai trò) — crudService mặc định chỉ
// SELECT * FROM roles nên cột "Người dùng" và "Quyền" luôn hiện 0 / "Chưa xem".
const getAll = async ({ page = 1, limit = 100, search = undefined } = {}) => {
	// Key theo page/limit ĐÃ chuẩn hoá + search đã mã hoá: chuỗi thô nối bằng ':' thì các bộ
	// tham số khác nhau có thể trùng key (vd page='1:100' với search chứa ':') — H022.
	const pg = paging(page, limit, 100);
	const key = `${CACHE_PREFIX}all:${pg.page}:${pg.limit}:${encodeURIComponent(search || '')}`;
	return remember(key, 300, async () => {
		const pool = await getPool();
		let where = 'WHERE 1=1';
		const req = pool
			.request()
			.input('offset', sql.Int, pg.offset)
			.input('limit', sql.Int, pg.limit);

		if (search) {
			where += ` AND (${ilike('r.name', '@search')} OR ${ilike('r.description', '@search')})`;
			req.input('search', sql.NVarChar, `%${search}%`);
		}

		const sets = await queryAll(req, [
			`
      SELECT r.*,
             (SELECT COUNT(*) FROM users u WHERE u.role_id = r.id) AS user_count,
             (SELECT COUNT(*) FROM role_permissions rp WHERE rp.role_id = r.id) AS permission_count
      FROM roles r ${where} ORDER BY r.created_at DESC
      ${pg.fetchClause}
			`,
			`
      SELECT COUNT(*) AS total FROM roles r ${where}
			`,
			`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN uc.user_count > 0 THEN 1 ELSE 0 END) AS with_users,
             SUM(uc.user_count) AS total_users
      FROM roles r
      ${crossApply(`SELECT COUNT(*) AS user_count FROM users u WHERE u.role_id = r.id`, 'uc')}
			`,
		]);
		const statsRow = sets[2][0];
		return {
			data: sets[0],
			pagination: {
				page: pg.page,
				limit: pg.limit,
				total: sets[1][0].total,
			},
			// Tổng quan toàn bộ vai trò, bỏ qua search/phân trang (server tính, tránh
			// lệch khi client chỉ còn giữ 1 trang dữ liệu).
			stats: {
				total: statsRow.total,
				withUsers: statsRow.with_users ?? 0,
				totalUsers: statsRow.total_users ?? 0,
			},
		};
	});
};

const create = async (data, actorId) => {
	const row = await withActorTransaction(actorId, async (tx) => {
		const newId = await genSeq2Id(tx, 'roles', 'VT', 'Đã đạt giới hạn 99 vai trò');
		await tx
			.request()
			.input('id', sql.VarChar(20), newId)
			.input('actor_id', sql.VarChar(20), actorId)
			.input('name', sql.NVarChar(500), data.name)
			.input('description', sql.NVarChar(sql.MAX), data.description || null)
			.query(
				'INSERT INTO roles (id, name, description, created_by) VALUES (@id, @name, @description, @actor_id)',
			);
		return (
			await tx
				.request()
				.input('id', sql.VarChar(20), newId)
				.query('SELECT * FROM roles WHERE id = @id')
		).recordset[0];
	});
	await invalidate(CACHE_PREFIX);
	broadcast('update', { entity: 'role' });
	return row;
};

// Vai trò hệ thống (roles.is_system — 8 vai trò gốc, code nghiệp vụ tham chiếu
// qua roles.code) không được xóa: xóa đi thì cấp tài khoản chủ nhiệm / học viên,
// lọc tài khoản khoa... lỗi ngay. Sửa tên / mô tả / quyền vẫn được.
const remove = async (id, actorId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), id)
		.query('SELECT is_system FROM roles WHERE id = @id');
	if (r.recordset[0]?.is_system) {
		throw httpError(409, 'Không thể xóa vai trò hệ thống');
	}
	await base.remove(id, actorId);
	permCache.clear(id);
};

module.exports = { ...base, getAll, create, remove };
