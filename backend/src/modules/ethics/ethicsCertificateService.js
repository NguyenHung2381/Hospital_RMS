// Danh mục Giấy chứng nhận Hội đồng Đạo đức (bảng ethics_certificates — 2027-02-18_hoi_dong_dao_duc.sql):
// ngày họp hội đồng, biên bản (tên, file), số giấy chứng nhận, mã đề tài, nội dung đề tài được
// chứng nhận, file giấy chứng nhận, file hồ sơ nghiên cứu. topic_id = liên kết tùy chọn tới đề
// tài trong hệ thống. Cột minutes_date (Ngày biên bản) thôi dùng từ 2027-03-05_hoi_dong_dao_duc_bo_sung.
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
const { notFound, badRequest } = require('../../utils/httpError');
const {
	notify,
	cleanFields,
	toText,
	assertUniqueNo,
	attachFile,
	detachFile,
	removeFiles,
	fileInfo,
	searchPattern,
	unaccentLike,
	dateOnly,
} = require('./ethicsShared');

const NOT_FOUND = 'Không tìm thấy giấy chứng nhận';

/** @type {Array<[string, 'text'|'date', any, string, number?, boolean?]>} */
const FIELDS = [
	['meeting_date', 'date', sql.Date, 'Ngày họp hội đồng'],
	['minutes_title', 'text', sql.NVarChar(500), 'Tên biên bản', 500],
	['certificate_no', 'text', sql.NVarChar(100), 'Số giấy chứng nhận', 100],
	['topic_code', 'text', sql.NVarChar(50), 'Mã đề tài', 50],
	['topic_content', 'text', sql.NVarChar(sql.MAX), 'Nội dung đề tài chứng nhận', 4000, true],
	['note', 'text', sql.NVarChar(1000), 'Ghi chú', 1000],
];
const ALL_COLS = [...FIELDS.map(([f]) => f), 'topic_id'];

// Năm của giấy chứng nhận = năm họp hội đồng
const YEAR_SQL = (alias) => `EXTRACT(YEAR FROM ${alias}meeting_date)::int`;

const UNIQUE = {
	table: 'ethics_certificates',
	noCol: 'certificate_no',
	yearExpr: YEAR_SQL(''),
	label: 'Số giấy chứng nhận',
};
/** @type {Record<'minutes'|'certificate'|'research', { table: string, column: string, fileType: string, notFoundMsg: string }>} */
const FILES = {
	minutes: {
		table: 'ethics_certificates',
		column: 'minutes_file_id',
		fileType: 'ethics_minutes',
		notFoundMsg: NOT_FOUND,
	},
	certificate: {
		table: 'ethics_certificates',
		column: 'certificate_file_id',
		fileType: 'ethics_certificate',
		notFoundMsg: NOT_FOUND,
	},
	research: {
		table: 'ethics_certificates',
		column: 'research_file_id',
		fileType: 'ethics_research',
		notFoundMsg: NOT_FOUND,
	},
};

const SELECT = `
  SELECT c.id, c.meeting_date, c.minutes_title, c.certificate_no, c.topic_code, c.topic_content,
         c.topic_id, t.title AS topic_title, c.note, c.created_at, c.updated_at,
         mf.id AS minutes_file_id, mf.file_name AS minutes_file_name, mf.file_url AS minutes_file_url,
         cf.id AS cert_file_id, cf.file_name AS cert_file_name, cf.file_url AS cert_file_url,
         rf.id AS research_file_id, rf.file_name AS research_file_name, rf.file_url AS research_file_url
  FROM ethics_certificates c
  LEFT JOIN topics t ON t.id = c.topic_id
  LEFT JOIN training_files mf ON mf.id = c.minutes_file_id AND mf.is_deleted = 'false'
  LEFT JOIN training_files cf ON cf.id = c.certificate_file_id AND cf.is_deleted = 'false'
  LEFT JOIN training_files rf ON rf.id = c.research_file_id AND rf.is_deleted = 'false'
`;
const FROM_FOR_COUNT = `
  FROM ethics_certificates c
  LEFT JOIN topics t ON t.id = c.topic_id
  LEFT JOIN training_files mf ON mf.id = c.minutes_file_id AND mf.is_deleted = 'false'
  LEFT JOIN training_files cf ON cf.id = c.certificate_file_id AND cf.is_deleted = 'false'
  LEFT JOIN training_files rf ON rf.id = c.research_file_id AND rf.is_deleted = 'false'
`;

const shape = (row) => {
	if (!row) return null;
	const {
		minutes_file_id,
		minutes_file_name,
		minutes_file_url,
		cert_file_id,
		cert_file_name,
		cert_file_url,
		research_file_id,
		research_file_name,
		research_file_url,
		...rest
	} = row;
	const pick = (id, name, url) => fileInfo({ f_id: id, f_name: name, f_url: url }, 'f');
	return {
		...rest,
		minutes_file: pick(minutes_file_id, minutes_file_name, minutes_file_url),
		certificate_file: pick(cert_file_id, cert_file_name, cert_file_url),
		research_file: pick(research_file_id, research_file_name, research_file_url),
	};
};

/**
 * @param {{ page?: any, limit?: any, search?: string, year?: any, file?: string }} [q]
 *   file = 'missing' ⇒ chỉ giấy còn thiếu file biên bản, giấy chứng nhận hoặc hồ sơ nghiên cứu.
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
			`(${[
				'c.certificate_no',
				'c.topic_code',
				'c.minutes_title',
				'c.topic_content',
				't.title',
				'c.note',
			]
				.map(unaccentLike)
				.join(' OR ')})`,
		);
		req.input('q', sql.NVarChar(210), q);
	}
	const y = Number(year);
	if (Number.isInteger(y) && y > 1900 && y < 2200) {
		where.push(`${YEAR_SQL('c.')} = @year`);
		req.input('year', sql.Int, y);
	}
	if (file === 'missing') where.push('(mf.id IS NULL OR cf.id IS NULL OR rf.id IS NULL)');
	const whereSql = `WHERE ${where.join(' AND ')}`;

	const sets = await queryAll(req, [
		`${SELECT} ${whereSql}
		 ORDER BY c.meeting_date DESC NULLS LAST, c.created_at DESC, c.id
		 ${pg.fetchClause}`,
		`SELECT COUNT(*)::int AS total ${FROM_FOR_COUNT} ${whereSql}`,
		`SELECT DISTINCT ${YEAR_SQL('')} AS year FROM ethics_certificates
		 WHERE meeting_date IS NOT NULL ORDER BY year DESC`,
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
		.query(`${SELECT} WHERE c.id = @id`);
	return shape(r.recordset[0]);
};

const exists = async (id) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), id)
		.query('SELECT 1 AS ok FROM ethics_certificates WHERE id = @id');
	return r.recordset.length > 0;
};

/** topic_id gửi lên: rỗng → null; có giá trị thì đề tài phải tồn tại. */
const cleanTopicId = async (value) => {
	const id = toText(value, 'Đề tài', 15);
	if (!id) return null;
	const pool = await getPool();
	const r = await pool
		.request()
		.input('topic_id', sql.VarChar(15), id)
		.query('SELECT id FROM topics WHERE id = @topic_id');
	if (!r.recordset.length) throw badRequest('Đề tài liên kết không tồn tại');
	return id;
};

const create = async (data, actorId) => {
	const v = cleanFields(data, FIELDS);
	v.topic_id = await cleanTopicId(data.topic_id);
	await assertUniqueNo(UNIQUE, v.certificate_no, v.meeting_date);
	const newId = randomId('GCN', 17);
	const req = actorRequest(actorId)
		.input('new_id', sql.VarChar(20), newId)
		.input('actor_id', sql.VarChar(20), actorId)
		.input('topic_id', sql.VarChar(15), v.topic_id);
	for (const [field, , type] of FIELDS) req.input(field, type, v[field]);
	await req.query(`
		INSERT INTO ethics_certificates (id, ${ALL_COLS.join(', ')}, created_by)
		VALUES (@new_id, ${ALL_COLS.map((f) => `@${f}`).join(', ')}, @actor_id)`);
	notify();
	return getById(newId);
};

const update = async (id, data, actorId) => {
	const current = await getById(id);
	if (!current) throw notFound(NOT_FOUND);
	const v = cleanFields(data, FIELDS, { partial: true });
	if (data.topic_id !== undefined) v.topic_id = await cleanTopicId(data.topic_id);

	if (v.certificate_no !== undefined || v.meeting_date !== undefined) {
		const no = v.certificate_no !== undefined ? v.certificate_no : current.certificate_no;
		const date = v.meeting_date !== undefined ? v.meeting_date : dateOnly(current.meeting_date);
		await assertUniqueNo(UNIQUE, no, date, id);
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
	if (v.topic_id !== undefined) {
		sets.push('topic_id = @topic_id');
		req.input('topic_id', sql.VarChar(15), v.topic_id);
	}
	await req.query(`UPDATE ethics_certificates SET ${sets.join(', ')} WHERE id = @id`);
	notify();
	return getById(id);
};

const remove = async (id, actorId) => {
	const r = await actorRequest(actorId)
		.input('id', sql.VarChar(20), id)
		.query(
			deleteReturning(
				'DELETE FROM ethics_certificates',
				'id = @id',
				'minutes_file_id, certificate_file_id, research_file_id',
			),
		);
	if (!r.recordset.length) throw notFound(NOT_FOUND);
	const row = r.recordset[0];
	await removeFiles([row.minutes_file_id, row.certificate_file_id, row.research_file_id], actorId);
	notify();
};

/** @param {'minutes'|'certificate'|'research'} kind */
const setFile = async (id, kind, file, actorId) => {
	await attachFile(FILES[kind], id, file, actorId);
	return getById(id);
};

/** @param {'minutes'|'certificate'|'research'} kind */
const clearFile = async (id, kind, actorId) => {
	await detachFile(FILES[kind], id, actorId);
	return getById(id);
};

/**
 * Gợi ý đề tài để liên kết (mã / tên, không dấu) — tối đa 20. Không đòi topics:read: chỉ
 * trả mã + tên, đủ để chọn.
 */
const topicOptions = async (search) => {
	const q = searchPattern(search);
	if (!q) return [];
	const pool = await getPool();
	const r = await pool.request().input('q', sql.NVarChar(210), q).query(`
		SELECT t.id, t.title
		FROM topics t
		WHERE ${unaccentLike('t.title')} OR ${unaccentLike('t.id')}
		ORDER BY t.created_at DESC
		LIMIT 20`);
	return r.recordset;
};

module.exports = {
	getAll,
	getById,
	exists,
	create,
	update,
	remove,
	setFile,
	clearFile,
	topicOptions,
	FIELDS,
};
