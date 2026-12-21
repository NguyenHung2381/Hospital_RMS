const { getPool, sql, withActorTransaction, queryAll, nowSql, ilike } = require('../config/db');
const { randomId } = require('../utils/idGenerator');
const { broadcast } = require('../modules/events/eventService');
const { paging } = require('../utils/paging');
const { remember, invalidate } = require('../utils/cache');
const { httpError } = require('../utils/httpError');

// Factory for simple lookup tables: departments, categories, levels, roles, round_types, research_rounds
// idPrefix: fixed prefix prepended to the random portion of the generated ID
// deleteGuards: [{ table, column, label }] — trước khi xóa sẽ đếm số dòng con đang
//   tham chiếu tới id này; nếu còn thì trả lỗi 409 thay vì để DB ném lỗi khoá ngoại (23503).
// extraFields: [{ column, sqlType }] — cột phụ ngoài name/description (vd:
//   cme_credit_categories.group_id/conversion_method/conversion_value/unit_label)
//   được set/update cùng lúc, giá trị mặc định NULL nếu không truyền.
// options.allowCustomId: cho phép client tự đặt mã (data.id, vd DT_KHOAHOC của
//   danh mục quy đổi CME); bỏ trống thì vẫn sinh ngẫu nhiên như cũ. Trùng mã ⇒
//   lỗi trùng khoá 23505, errorHandler trả 409.
const createCrudService = (
	tableName,
	idLength = 20,
	idPrefix = '',
	deleteGuards = [],
	extraFields = [],
	options = {},
) => {
	// Thực thể để phát tín hiệu (vd: roles -> role, categories -> category).
	// Trước đây chỉ cắt 's' cuối → categories thành 'categorie', trang danh mục
	// nghe 'category' nên sửa/xóa lĩnh vực không tự cập nhật.
	const entity = tableName.endsWith('ies')
		? `${tableName.slice(0, -3)}y`
		: tableName.endsWith('s')
			? tableName.slice(0, -1)
			: tableName;
	// Prefix cache riêng theo bảng — invalidate(cachePrefix) sau mỗi lần ghi sẽ
	// xóa sạch mọi key getAll (mọi trang/search) lẫn getById của bảng này.
	const cachePrefix = `lookup:${tableName}:`;

	const getAll = async ({ page = 1, limit = 100, search = undefined } = {}) => {
		// Key theo page/limit ĐÃ chuẩn hoá + search đã mã hoá: chuỗi thô nối bằng ':' thì các bộ
		// tham số khác nhau có thể trùng key (vd page='1:100' với search chứa ':') — H022.
		const pg = paging(page, limit, 100);
		const key = `${cachePrefix}all:${pg.page}:${pg.limit}:${encodeURIComponent(search || '')}`;
		return remember(key, 300, async () => {
			const pool = await getPool();
			let where = 'WHERE 1=1';
			const req = pool
				.request()
				.input('offset', sql.Int, pg.offset)
				.input('limit', sql.Int, pg.limit);

			if (search) {
				where += ` AND (${ilike('name', '@search')} OR ${ilike('description', '@search')})`;
				req.input('search', sql.NVarChar, `%${search}%`);
			}

			const sets = await queryAll(req, [
				`
        SELECT * FROM ${tableName} ${where} ORDER BY created_at DESC
        ${pg.fetchClause}
				`,
				`
        SELECT COUNT(*) AS total FROM ${tableName} ${where}
				`,
			]);
			return {
				data: sets[0],
				pagination: { page: pg.page, limit: pg.limit, total: sets[1][0].total },
			};
		});
	};

	const getById = async (id) => {
		return remember(`${cachePrefix}id:${id}`, 300, async () => {
			const pool = await getPool();
			const result = await pool
				.request()
				.input('id', sql.VarChar(idLength), id)
				.query(`SELECT * FROM ${tableName} WHERE id = @id`);
			return result.recordset[0] || null;
		});
	};

	const create = async (data, actorId) => {
		const suffixLen = idLength - idPrefix.length;
		const customId = options.allowCustomId && data.id ? String(data.id).trim() : '';
		const newId = customId || randomId(idPrefix || '', idPrefix ? suffixLen : idLength);
		const extraCols = extraFields.map((f) => f.column);
		const insertCols = ['id', 'name', 'description', ...extraCols, 'created_by'].join(', ');
		const insertVals = [
			'@new_id',
			'@name',
			'@description',
			...extraCols.map((c) => `@${c}`),
			'@actor_id',
		].join(', ');

		const result = await withActorTransaction(actorId, async (tx) => {
			const req = tx
				.request()
				.input('new_id', sql.VarChar(idLength), newId)
				.input('actor_id', sql.VarChar(20), actorId)
				.input('name', sql.NVarChar(500), data.name)
				.input('description', sql.NVarChar(sql.MAX), data.description || null);
			for (const f of extraFields) {
				req.input(
					f.column,
					f.sqlType,
					data[f.column] !== undefined ? data[f.column] : (f.default ?? null),
				);
			}
			await req.query(`INSERT INTO ${tableName} (${insertCols}) VALUES (${insertVals})`);
			return tx
				.request()
				.input('id', sql.VarChar(idLength), newId)
				.query(`SELECT * FROM ${tableName} WHERE id = @id`);
		});
		await invalidate(cachePrefix);
		broadcast('update', { entity });
		return result.recordset[0];
	};

	const update = async (id, data, actorId) => {
		await withActorTransaction(actorId, (tx) => {
			const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
			const req = tx
				.request()
				.input('id', sql.VarChar(idLength), id)
				.input('actor_id', sql.VarChar(20), actorId);

			if (data.name !== undefined) {
				sets.push('name = @name');
				req.input('name', sql.NVarChar(500), data.name);
			}
			if (data.description !== undefined) {
				sets.push('description = @description');
				req.input('description', sql.NVarChar(sql.MAX), data.description);
			}
			for (const f of extraFields) {
				if (data[f.column] !== undefined) {
					sets.push(`${f.column} = @${f.column}`);
					req.input(f.column, f.sqlType, data[f.column]);
				}
			}
			return req.query(`UPDATE ${tableName} SET ${sets.join(', ')} WHERE id = @id`);
		});
		// Xóa cache trước khi getById để không trả lại bản ghi cũ vừa cache.
		await invalidate(cachePrefix);
		broadcast('update', { entity });
		return getById(id);
	};

	const remove = async (id, actorId) => {
		const pool = await getPool();

		if (deleteGuards.length) {
			const selects = deleteGuards
				.map((g, i) => `(SELECT COUNT(*) FROM ${g.table} WHERE ${g.column} = @id) AS c${i}`)
				.join(', ');
			const res = await pool
				.request()
				.input('id', sql.VarChar(idLength), id)
				.query(`SELECT ${selects}`);
			const row = res.recordset[0];
			const parts = deleteGuards
				.map((g, i) => (row[`c${i}`] > 0 ? `${row[`c${i}`]} ${g.label}` : null))
				.filter(Boolean);
			if (parts.length) {
				throw httpError(
					409,
					`Không thể xóa vì đang có ${parts.join(', ')} liên kết. Hãy gỡ hoặc chuyển liên kết sang mục khác trước.`,
				);
			}
		}

		await withActorTransaction(actorId, (tx) =>
			tx
				.request()
				.input('id', sql.VarChar(idLength), id)
				.query(`DELETE FROM ${tableName} WHERE id = @id`),
		);
		await invalidate(cachePrefix);
		broadcast('update', { entity });
	};

	return { getAll, getById, create, update, remove };
};

module.exports = { createCrudService };
