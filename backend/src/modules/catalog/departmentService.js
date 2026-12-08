const {
	getPool,
	sql,
	withActorTransaction,
	actorRequest,
	queryAll,
	nowSql,
	ilike,
	likeCi,
} = require('../../config/db');
const { genDeptId } = require('../../utils/idGenerator');
const { broadcast } = require('../events/eventService');
const { paging } = require('../../utils/paging');
const { remember, invalidate } = require('../../utils/cache');
const { addSets } = require('../../utils/sqlUpdate');
const { httpError } = require('../../utils/httpError');

const CACHE_PREFIX = 'lookup:departments:';

const departmentSelect = `
  SELECT d.*,
         hu.full_name AS head_full_name,
         COALESCE(uc.user_count, 0) AS user_count,
         COALESCE(tc.topic_count, 0) AS topic_count
  FROM departments d
  LEFT JOIN users hu ON hu.id = d.head_user_id
  LEFT JOIN (
    SELECT department_id, COUNT(*) AS user_count
    FROM users
    WHERE department_id IS NOT NULL
    GROUP BY department_id
  ) uc ON uc.department_id = d.id
  LEFT JOIN (
    SELECT department_id, COUNT(*) AS topic_count
    FROM topics
    WHERE department_id IS NOT NULL
    GROUP BY department_id
  ) tc ON tc.department_id = d.id
`;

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
			where += ` AND (${ilike('d.name', '@search')} OR ${likeCi('d.code', '@search')} OR ${ilike('d.abbreviation', '@search')} OR ${ilike('d.description', '@search')})`;
			req.input('search', sql.NVarChar, `%${search}%`);
		}

		const sets = await queryAll(req, [
			`
      ${departmentSelect}
      ${where}
      ORDER BY d.created_at DESC
      ${pg.fetchClause}
			`,
			`
      SELECT COUNT(*) AS total FROM departments d ${where}
			`,
		]);
		return {
			data: sets[0],
			pagination: { page: pg.page, limit: pg.limit, total: sets[1][0].total },
		};
	});
};

const getById = async (id) => {
	return remember(`${CACHE_PREFIX}id:${id}`, 300, async () => {
		const pool = await getPool();
		const result = await pool.request().input('id', sql.VarChar(20), id).query(`
        ${departmentSelect}
        WHERE d.id = @id
      `);
		return result.recordset[0] || null;
	});
};

const create = async (data, actorId) => {
	// Mã DVxxx sinh ở đây (trước là trigger trg_dept_gen_id — INSTEAD OF INSERT bỏ
	// mất mã truyền vào và các cột nó không chép; migration 2026-12-14 đã bỏ trigger).
	const newId = await withActorTransaction(actorId, async (tx) => {
		const id = await genDeptId(tx);
		await tx
			.request()
			.input('actor_id', sql.VarChar(20), actorId)
			.input('id', sql.VarChar(20), id)
			.input('name', sql.NVarChar(255), data.name)
			.input('code', sql.VarChar(20), data.code)
			.input('abbreviation', sql.VarChar(20), data.abbreviation)
			.input('description', sql.NVarChar(sql.MAX), data.description || null)
			.input('specialty_group', sql.NVarChar(100), data.specialty_group || null)
			.input('unit_type', sql.VarChar(20), data.unit_type || 'khoa')
			.input('head_user_id', sql.VarChar(20), data.head_user_id || null)
			.input('phone', sql.VarChar(20), data.phone || null)
			.input('email', sql.VarChar(100), data.email || null)
			.input('bed_count', sql.Int, data.bed_count ?? null).query(`
      INSERT INTO departments (id, name, code, abbreviation, description, specialty_group, unit_type, head_user_id, phone, email, bed_count, created_by)
      VALUES (@id, @name, @code, @abbreviation, @description, @specialty_group, @unit_type, @head_user_id, @phone, @email, @bed_count, @actor_id);
    `);
		return id;
	});
	await invalidate(CACHE_PREFIX);
	const dept = await getById(newId);
	broadcast('update', { entity: 'department' });
	return dept;
};

const update = async (id, data, actorId) => {
	const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
	const req = actorRequest(actorId)
		.input('id', sql.VarChar(20), id)
		.input('actor_id', sql.VarChar(20), actorId);

	addSets(req, sets, data, {
		name: sql.NVarChar(255),
		code: sql.VarChar(20),
		abbreviation: sql.VarChar(20),
		description: sql.NVarChar(sql.MAX),
		specialty_group: [sql.NVarChar(100), { orNull: true }],
		unit_type: sql.VarChar(20),
		head_user_id: [sql.VarChar(20), { orNull: true }],
		phone: [sql.VarChar(20), { orNull: true }],
		email: [sql.VarChar(100), { orNull: true }],
	});
	if (data.bed_count !== undefined) {
		sets.push('bed_count = @bed_count');
		req.input('bed_count', sql.Int, data.bed_count ?? null);
	}

	await req.query(`UPDATE departments SET ${sets.join(', ')} WHERE id = @id`);
	await invalidate(CACHE_PREFIX);
	const dept = await getById(id);
	broadcast('update', { entity: 'department' });
	return dept;
};

// ─── Xóa khoa/phòng ───────────────────────────────────────────────────────────
// Trước đây xóa khoa = âm thầm gỡ (set NULL) users / đề tài khỏi khoa (QA 2026-12-08). Nay:
//  - CHẶN (409) khi còn dữ liệu "thuộc về" khoa — người, học viên, khoa con, hồ sơ NCKH /
//    đào tạo / hội nghị, lịch sử luân khoa: phải chuyển sang khoa khác trước, không mất dấu.
//  - DỌN kèm các bảng chỉ là danh sách liên kết, không có nghĩa khi khoa không còn: đề tài
//    phối hợp, khoa bắt buộc dự sinh hoạt khoa học, bài học gán khoa (CASCADE sẵn).
// `blocks` = chặn xóa. Bảng / cột khớp FK tới departments ở baseline 02_constraints_indexes.
const DEPT_USAGE = [
	{
		key: 'users',
		label: 'tài khoản người dùng',
		blocks: true,
		sql: 'SELECT COUNT(*) FROM users WHERE department_id = @id',
	},
	{
		key: 'trainees',
		label: 'học viên',
		blocks: true,
		sql: 'SELECT COUNT(*) FROM trainees WHERE department_id = @id',
	},
	{
		key: 'child_departments',
		label: 'khoa/phòng trực thuộc',
		blocks: true,
		sql: 'SELECT COUNT(*) FROM departments WHERE parent_id = @id',
	},
	{
		key: 'topics',
		label: 'đề tài chủ trì',
		blocks: true,
		sql: 'SELECT COUNT(*) FROM topics WHERE department_id = @id',
	},
	{
		key: 'topic_members',
		label: 'thành viên đề tài ghi thuộc khoa',
		blocks: true,
		sql: 'SELECT COUNT(*) FROM topic_members WHERE department_id = @id',
	},
	{
		key: 'training_programs',
		label: 'chương trình đào tạo',
		blocks: true,
		sql: 'SELECT COUNT(*) FROM training_programs WHERE department_id = @id',
	},
	{
		key: 'training_plans',
		label: 'kế hoạch đào tạo',
		blocks: true,
		sql: 'SELECT COUNT(*) FROM training_plans WHERE department_id = @id',
	},
	{
		key: 'seminars',
		label: 'sinh hoạt khoa học do khoa tổ chức',
		blocks: true,
		sql: 'SELECT COUNT(*) FROM seminars WHERE organizer_department_id = @id',
	},
	{
		key: 'cme_requirements',
		label: 'yêu cầu CME',
		blocks: true,
		sql: 'SELECT COUNT(*) FROM cme_requirements WHERE department_id = @id',
	},
	{
		key: 'enrollment_rotations',
		label: 'lượt luân khoa của học viên',
		blocks: true,
		sql: 'SELECT COUNT(*) FROM enrollment_rotations WHERE department_id = @id',
	},
	{
		key: 'topic_related_departments',
		label: 'đề tài ghi khoa là đơn vị phối hợp',
		blocks: false,
		sql: 'SELECT COUNT(*) FROM topic_related_departments WHERE department_id = @id',
	},
	{
		key: 'seminar_required_departments',
		label: 'sinh hoạt khoa học yêu cầu khoa tham dự',
		blocks: false,
		sql: 'SELECT COUNT(*) FROM seminar_required_departments WHERE department_id = @id',
	},
	{
		key: 'lesson_departments',
		label: 'bài học gán cho khoa',
		blocks: false,
		sql: 'SELECT COUNT(*) FROM lesson_departments WHERE department_id = @id',
	},
];
const USAGE_SQL = `SELECT ${DEPT_USAGE.map((u) => `(${u.sql}) AS ${u.key}`).join(', ')}`;

// Đếm dữ liệu đang trỏ tới khoa. `tx` (tùy chọn): đếm trong transaction của remove().
// Trả null nếu khoa không tồn tại.
const usage = async (id, tx = null) => {
	const req = tx ? tx.request() : (await getPool()).request();
	const r = await req.input('id', sql.VarChar(20), id).query(`
    SELECT d.id, d.name, u.* FROM departments d CROSS JOIN (${USAGE_SQL}) u WHERE d.id = @id
    ${tx ? 'FOR UPDATE OF d' : ''}`);
	const row = r.recordset[0];
	if (!row) return null;
	const items = DEPT_USAGE.map(({ key, label, blocks }) => ({
		key,
		label,
		blocks,
		count: Number(row[key]) || 0,
	})).filter((it) => it.count > 0);
	return {
		id: row.id,
		name: row.name,
		can_delete: !items.some((it) => it.blocks),
		items,
	};
};

const describeBlockers = (u) =>
	u.items
		.filter((it) => it.blocks)
		.map((it) => `${it.count} ${it.label}`)
		.join(', ');

// Danh sách liên kết dọn kèm (lesson_departments tự CASCADE). Chạy trong 1 transaction cùng
// bước kiểm: câu nào lỗi thì withActorTransaction rollback cả.
const REMOVE_DEPT_SQL = [
	'DELETE FROM topic_related_departments WHERE department_id = @id',
	'DELETE FROM seminar_required_departments WHERE department_id = @id',
	'DELETE FROM departments WHERE id = @id',
];
const remove = async (id, actorId) => {
	await withActorTransaction(actorId, async (tx) => {
		const u = await usage(id, tx);
		if (!u) throw httpError(404, 'Không tìm thấy khoa/phòng');
		if (!u.can_delete)
			throw httpError(
				409,
				`Không thể xóa khoa/phòng "${u.name}" vì còn ${describeBlockers(u)}. Hãy chuyển các dữ liệu này sang khoa/phòng khác trước khi xóa.`,
				{ usage: u },
			);
		for (const text of REMOVE_DEPT_SQL) {
			await tx.request().input('id', sql.VarChar(20), id).query(text);
		}
	});
	await invalidate(CACHE_PREFIX);
	broadcast('update', { entity: 'department' });
};

module.exports = { getAll, getById, create, update, remove, usage };
