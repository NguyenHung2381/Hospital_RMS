// Khuôn chung cho các danh mục Hội đồng Đạo đức chỉ có 1 file đính kèm (cột file_id):
// Quyết định Hội đồng, Thư mời họp, Quy trình. Mỗi service chỉ khai báo bảng, trường,
// cột tìm kiếm, biểu thức năm và luật chặn trùng; danh sách / thêm / sửa / xoá / gắn file
// đi qua đây. Giấy chứng nhận (3 file, liên kết đề tài) vẫn viết riêng.
const {
	getPool,
	sql,
	actorRequest,
	queryAll,
	nowSql,
	deleteReturning,
} = require('../../config/db');
const { randomId } = require('../../utils/idGenerator');
const { paging } = require('../../utils/paging');
const { notFound } = require('../../utils/httpError');
const {
	notify,
	cleanFields,
	attachFile,
	detachFile,
	removeFiles,
	fileInfo,
	searchPattern,
	unaccentLike,
	dateOnly,
} = require('./ethicsShared');

/**
 * @typedef {Array<[string, 'text'|'date'|'time', any, string, number?, boolean?]>} Fields
 * @param {{
 *   table: string,
 *   alias: string,
 *   idPrefix: string,
 *   idLength: number,
 *   notFoundMsg: string,
 *   fileType: string,
 *   fields: Fields,
 *   searchCols: string[],
 *   yearCol: string,
 *   orderBy: string,
 *   uniqueOn: string[],
 *   assertUnique: (values: Record<string, any>, excludeId: string | null) => Promise<void>,
 * }} spec
 *   searchCols: cột (không kèm alias) để tìm không dấu. yearCol: cột DATE cho lọc năm.
 *   orderBy: ORDER BY (có alias). uniqueOn: trường mà khi sửa đổi thì phải so trùng lại.
 */
const createEthicsCatalog = (spec) => {
	const { table, alias: a, fields, notFoundMsg } = spec;
	const cols = fields.map(([f]) => f);
	const fileSpec = { table, column: 'file_id', fileType: spec.fileType, notFoundMsg };

	const SELECT = `
  SELECT ${cols.map((c) => `${a}.${c}`).join(', ')}, ${a}.id, ${a}.created_at, ${a}.updated_at,
         f.id AS file_id, f.file_name, f.file_url
  FROM ${table} ${a}
  LEFT JOIN training_files f ON f.id = ${a}.file_id AND f.is_deleted = 'false'
`;

	const shape = (row) => {
		if (!row) return null;
		const { file_id, file_name, file_url, ...rest } = row;
		return { ...rest, file: fileInfo({ file_id, file_name, file_url }, 'file') };
	};

	/**
	 * @param {{ page?: any, limit?: any, search?: string, year?: any, file?: string }} [q]
	 *   file = 'missing' ⇒ chỉ bản ghi chưa có file đính kèm.
	 */
	const getAll = async ({
		page = 1,
		limit = 20,
		search = undefined,
		year = undefined,
		file = undefined,
	} = {}) => {
		const pool = await getPool();
		const pg = paging(page, limit, 20);
		const where = ['1=1'];
		const req = pool
			.request()
			.input('offset', sql.Int, pg.offset)
			.input('limit', sql.Int, pg.limit);

		const q = searchPattern(search);
		if (q) {
			where.push(`(${spec.searchCols.map((c) => unaccentLike(`${a}.${c}`)).join(' OR ')})`);
			req.input('q', sql.NVarChar(210), q);
		}
		const y = Number(year);
		if (Number.isInteger(y) && y > 1900 && y < 2200) {
			where.push(`EXTRACT(YEAR FROM ${a}.${spec.yearCol})::int = @year`);
			req.input('year', sql.Int, y);
		}
		if (file === 'missing') where.push('f.id IS NULL');
		const whereSql = `WHERE ${where.join(' AND ')}`;

		const sets = await queryAll(req, [
			`${SELECT} ${whereSql}
			 ORDER BY ${spec.orderBy}, ${a}.created_at DESC, ${a}.id
			 ${pg.fetchClause}`,
			`SELECT COUNT(*)::int AS total FROM ${table} ${a}
			 LEFT JOIN training_files f ON f.id = ${a}.file_id AND f.is_deleted = 'false' ${whereSql}`,
			`SELECT DISTINCT EXTRACT(YEAR FROM ${spec.yearCol})::int AS year FROM ${table}
			 WHERE ${spec.yearCol} IS NOT NULL ORDER BY year DESC`,
		]);
		return {
			data: sets[0].map(shape),
			pagination: { page: pg.page, limit: pg.limit, total: Number(sets[1][0].total) },
			years: sets[2].map((r) => Number(r.year)),
		};
	};

	const getById = async (id) => {
		const pool = await getPool();
		const r = await pool
			.request()
			.input('id', sql.VarChar(20), id)
			.query(`${SELECT} WHERE ${a}.id = @id`);
		return shape(r.recordset[0]);
	};

	const exists = async (id) => {
		const pool = await getPool();
		const r = await pool
			.request()
			.input('id', sql.VarChar(20), id)
			.query(`SELECT 1 AS ok FROM ${table} WHERE id = @id`);
		return r.recordset.length > 0;
	};

	const create = async (data, actorId) => {
		const v = cleanFields(data, fields);
		await spec.assertUnique(v, null);
		const newId = randomId(spec.idPrefix, spec.idLength);
		const req = actorRequest(actorId)
			.input('new_id', sql.VarChar(20), newId)
			.input('actor_id', sql.VarChar(20), actorId);
		for (const [field, , type] of fields) req.input(field, type, v[field]);
		await req.query(`
		INSERT INTO ${table} (id, ${cols.join(', ')}, created_by)
		VALUES (@new_id, ${cols.map((f) => `@${f}`).join(', ')}, @actor_id)`);
		notify();
		return getById(newId);
	};

	const update = async (id, data, actorId) => {
		const current = await getById(id);
		if (!current) throw notFound(notFoundMsg);
		const v = cleanFields(data, fields, { partial: true });
		if (spec.uniqueOn.some((f) => v[f] !== undefined)) {
			/** @type {Record<string, any>} */
			const merged = {};
			for (const [f, kind] of fields)
				merged[f] = v[f] !== undefined ? v[f] : kind === 'date' ? dateOnly(current[f]) : current[f];
			await spec.assertUnique(merged, id);
		}
		const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
		const req = actorRequest(actorId)
			.input('id', sql.VarChar(20), id)
			.input('actor_id', sql.VarChar(20), actorId);
		for (const [field, , type] of fields) {
			if (v[field] === undefined) continue;
			sets.push(`${field} = @${field}`);
			req.input(field, type, v[field]);
		}
		await req.query(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = @id`);
		notify();
		return getById(id);
	};

	const remove = async (id, actorId) => {
		const r = await actorRequest(actorId)
			.input('id', sql.VarChar(20), id)
			.query(deleteReturning(`DELETE FROM ${table}`, 'id = @id', 'file_id'));
		if (!r.recordset.length) throw notFound(notFoundMsg);
		await removeFiles([r.recordset[0].file_id], actorId);
		notify();
	};

	const setFile = async (id, file, actorId) => {
		await attachFile(fileSpec, id, file, actorId);
		return getById(id);
	};

	const clearFile = async (id, actorId) => {
		await detachFile(fileSpec, id, actorId);
		return getById(id);
	};

	return { getAll, getById, exists, create, update, remove, setFile, clearFile, FIELDS: fields };
};

module.exports = { createEthicsCatalog };
