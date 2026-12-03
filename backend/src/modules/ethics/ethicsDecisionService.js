// Danh mục Quyết định Hội đồng Đạo đức (bảng ethics_decisions — 2027-02-18_hoi_dong_dao_duc.sql):
// số QĐ, tên QĐ, ngày cấp, file QĐ (training_files, entity_type ethics_decision).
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
	assertUniqueNo,
	attachFile,
	detachFile,
	removeFiles,
	fileInfo,
	searchPattern,
	unaccentLike,
	dateOnly,
} = require('./ethicsShared');

const NOT_FOUND = 'Không tìm thấy quyết định';

/** @type {Array<[string, 'text'|'date', any, string, number?, boolean?]>} */
const FIELDS = [
	['decision_no', 'text', sql.NVarChar(100), 'Số quyết định', 100, true],
	['title', 'text', sql.NVarChar(500), 'Tên quyết định', 500, true],
	['issue_date', 'date', sql.Date, 'Ngày cấp'],
	['note', 'text', sql.NVarChar(1000), 'Ghi chú', 1000],
];

const UNIQUE = {
	table: 'ethics_decisions',
	noCol: 'decision_no',
	yearExpr: 'EXTRACT(YEAR FROM issue_date)::int',
	label: 'Số quyết định',
};
const FILE = {
	table: 'ethics_decisions',
	column: 'file_id',
	fileType: 'ethics_decision',
	notFoundMsg: NOT_FOUND,
};

const SELECT = `
  SELECT d.id, d.decision_no, d.title, d.issue_date, d.note, d.created_at, d.updated_at,
         f.id AS file_id, f.file_name, f.file_url
  FROM ethics_decisions d
  LEFT JOIN training_files f ON f.id = d.file_id AND f.is_deleted = 'false'
`;

const shape = (row) => {
	if (!row) return null;
	const { file_id, file_name, file_url, ...rest } = row;
	return { ...rest, file: fileInfo({ file_id, file_name, file_url }, 'file') };
};

/**
 * @param {{ page?: any, limit?: any, search?: string, year?: any, file?: string }} [q]
 *   file = 'missing' ⇒ chỉ quyết định chưa có file đính kèm.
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
	const req = pool.request().input('offset', sql.Int, pg.offset).input('limit', sql.Int, pg.limit);

	const q = searchPattern(search);
	if (q) {
		where.push(
			`(${unaccentLike('d.decision_no')} OR ${unaccentLike('d.title')} OR ${unaccentLike('d.note')})`,
		);
		req.input('q', sql.NVarChar(210), q);
	}
	const y = Number(year);
	if (Number.isInteger(y) && y > 1900 && y < 2200) {
		where.push('EXTRACT(YEAR FROM d.issue_date)::int = @year');
		req.input('year', sql.Int, y);
	}
	if (file === 'missing') where.push('f.id IS NULL');
	const whereSql = `WHERE ${where.join(' AND ')}`;

	const sets = await queryAll(req, [
		`${SELECT} ${whereSql}
		 ORDER BY d.issue_date DESC NULLS LAST, d.created_at DESC, d.id
		 ${pg.fetchClause}`,
		`SELECT COUNT(*)::int AS total FROM ethics_decisions d
		 LEFT JOIN training_files f ON f.id = d.file_id AND f.is_deleted = 'false' ${whereSql}`,
		`SELECT DISTINCT EXTRACT(YEAR FROM issue_date)::int AS year FROM ethics_decisions
		 WHERE issue_date IS NOT NULL ORDER BY year DESC`,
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
		.query(`${SELECT} WHERE d.id = @id`);
	return shape(r.recordset[0]);
};

const exists = async (id) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), id)
		.query('SELECT 1 AS ok FROM ethics_decisions WHERE id = @id');
	return r.recordset.length > 0;
};

const create = async (data, actorId) => {
	const v = cleanFields(data, FIELDS);
	await assertUniqueNo(UNIQUE, v.decision_no, v.issue_date);
	const newId = randomId('QD', 18);
	const req = actorRequest(actorId)
		.input('new_id', sql.VarChar(20), newId)
		.input('actor_id', sql.VarChar(20), actorId);
	for (const [field, , type] of FIELDS) req.input(field, type, v[field]);
	await req.query(`
		INSERT INTO ethics_decisions (id, ${FIELDS.map(([f]) => f).join(', ')}, created_by)
		VALUES (@new_id, ${FIELDS.map(([f]) => `@${f}`).join(', ')}, @actor_id)`);
	notify();
	return getById(newId);
};

const update = async (id, data, actorId) => {
	const current = await getById(id);
	if (!current) throw notFound(NOT_FOUND);
	const v = cleanFields(data, FIELDS, { partial: true });
	if (v.decision_no !== undefined || v.issue_date !== undefined) {
		const no = v.decision_no !== undefined ? v.decision_no : current.decision_no;
		const date = v.issue_date !== undefined ? v.issue_date : current.issue_date;
		await assertUniqueNo(UNIQUE, no, dateOnly(date), id);
	}
	const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
	const req = actorRequest(actorId)
		.input('id', sql.VarChar(20), id)
		.input('actor_id', sql.VarChar(20), actorId);
	for (const [field, , type] of FIELDS) {
		if (v[field] === undefined) continue;
		sets.push(`${field} = @${field}`);
		req.input(field, type, v[field]);
	}
	await req.query(`UPDATE ethics_decisions SET ${sets.join(', ')} WHERE id = @id`);
	notify();
	return getById(id);
};

const remove = async (id, actorId) => {
	const r = await actorRequest(actorId)
		.input('id', sql.VarChar(20), id)
		.query(deleteReturning('DELETE FROM ethics_decisions', 'id = @id', 'file_id'));
	if (!r.recordset.length) throw notFound(NOT_FOUND);
	await removeFiles([r.recordset[0].file_id], actorId);
	notify();
};

const setFile = async (id, file, actorId) => {
	await attachFile(FILE, id, file, actorId);
	return getById(id);
};

const clearFile = async (id, actorId) => {
	await detachFile(FILE, id, actorId);
	return getById(id);
};

module.exports = { getAll, getById, exists, create, update, remove, setFile, clearFile, FIELDS };
