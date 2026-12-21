// Gọi db.lockResource lúc chạy để test thay được
const db = require('../../config/db');
const { getPool, sql, nowSql, withTransaction } = db;
const { earnedByUserSql, requiredCreditsSql } = require('./cmeCreditSource');
const { randomId } = require('../../utils/idGenerator');
const { broadcast } = require('../events/eventService');
const { httpError } = require('../../utils/httpError');
const { isDeptAccountSql } = require('../../utils/deptAccount');

// Ngưỡng tín chỉ CME theo năm — toàn viện (department_id NULL) hoặc riêng
// theo khoa/phòng (ghi đè ngưỡng toàn viện cho khoa đó).
const getAll = async ({ year = undefined } = {}) => {
	const pool = await getPool();
	const req = pool.request();
	let where = '1=1';
	if (year) {
		where += ' AND r.year = @year';
		req.input('year', sql.Int, Number(year));
	}
	const result = await req.query(`
    SELECT r.*, d.name AS department_name
    FROM cme_requirements r
    LEFT JOIN departments d ON d.id = r.department_id
    WHERE ${where}
    ORDER BY r.year DESC, d.name
  `);
	return result.recordset;
};

const create = async (data, actorId) => {
	const newId = randomId('CR', 18);
	await withTransaction(async (tx) => {
		if (!(await db.lockResource(tx, `cme_requirement:${Number(data.year)}`)))
			throw httpError(409, 'Ngưỡng của năm này đang được lưu, vui lòng thử lại.');
		const r = await tx
			.request()
			.input('actor_id', sql.VarChar(20), actorId)
			.input('year', sql.Int, Number(data.year))
			.input('required_credits', sql.Decimal(6, 2), Number(data.required_credits))
			.input('department_id', sql.VarChar(20), data.department_id || null)
			.input('note', sql.NVarChar(255), data.note || null)
			.input('new_id', sql.VarChar(20), newId).query(`
      INSERT INTO cme_requirements (id, year, required_credits, department_id, note, created_by)
      SELECT CAST(@new_id AS varchar), CAST(@year AS int), CAST(@required_credits AS numeric),
             CAST(@department_id AS varchar), CAST(@note AS varchar), CAST(@actor_id AS varchar)
      WHERE NOT EXISTS (SELECT 1 FROM cme_requirements r
                        WHERE r.year = @year AND r.department_id IS NOT DISTINCT FROM CAST(@department_id AS varchar))`);
		if (!r.rowsAffected[0])
			throw httpError(
				409,
				'Năm này đã có ngưỡng cho khoa/phòng (hoặc toàn viện) đó — hãy sửa ngưỡng đã có.',
			);
	});
	broadcast('update', { entity: 'cme_requirement' });
	return { id: newId };
};

const update = async (id, data, actorId) => {
	const pool = await getPool();
	const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
	const req = pool
		.request()
		.input('id', sql.VarChar(20), id)
		.input('actor_id', sql.VarChar(20), actorId);

	if (data.required_credits !== undefined) {
		sets.push('required_credits = @required_credits');
		req.input('required_credits', sql.Decimal(6, 2), Number(data.required_credits));
	}
	if (data.note !== undefined) {
		sets.push('note = @note');
		req.input('note', sql.NVarChar(255), data.note || null);
	}
	await req.query(`UPDATE cme_requirements SET ${sets.join(', ')} WHERE id = @id`);
	broadcast('update', { entity: 'cme_requirement' });
};

const remove = async (id) => {
	const pool = await getPool();
	await pool
		.request()
		.input('id', sql.VarChar(20), id)
		.query('DELETE FROM cme_requirements WHERE id = @id');
	broadcast('update', { entity: 'cme_requirement' });
};

// Danh sách nhân sự CHƯA đạt ngưỡng tín chỉ CME của năm — ngưỡng tra bằng
// cmeCreditSource.requiredCreditsSql (riêng khoa/phòng, không có thì toàn viện). Nhân sự
// không có ngưỡng nào áp dụng thì bỏ qua, không tính "chưa đạt".
// earned_credits = tổng giờ đã được tính trong năm (cme_year / cme_records.year) từ nguồn chung
// cmeCreditSource.js — cùng số với báo cáo Excel và trang CME cá nhân.
const getComplianceReport = async (year) => {
	const pool = await getPool();
	const result = await pool.request().input('year', sql.Int, Number(year)).query(`
    SELECT t.* FROM (
      SELECT u.id, u.full_name, u.department_id, d.name AS department_name,
             ${requiredCreditsSql('u.department_id', '@year')} AS required_credits,
             COALESCE(e.earned, 0) AS earned_credits
      FROM users u
      LEFT JOIN departments d ON d.id = u.department_id
      LEFT JOIN ${earnedByUserSql('x.year = @year')} e ON e.user_id = u.id
      WHERE u.is_active = 'true'
        -- Bỏ tài khoản khoa/phòng: tài khoản dùng chung, không phải nhân sự
        AND NOT ${isDeptAccountSql('u')}
    ) t
    WHERE t.required_credits IS NOT NULL AND t.earned_credits < t.required_credits
    ORDER BY t.department_name, t.full_name
  `);
	return result.recordset;
};

// Thông tin đầu phiếu CME cá nhân: nhân sự + hồ sơ CCHN (nếu có). null nếu không tồn tại.
const getPersonProfile = async (userId) => {
	const pool = await getPool();
	const result = await pool.request().input('uid', sql.VarChar(20), userId).query(`
    SELECT u.id, u.full_name, u.staff_number, d.name AS department_name,
           sl.license_no, sl.issued_date AS license_issued_date, sl.title, sl.qualification,
           sl.primary_specialty, sl.cme_specialty
    FROM users u
    LEFT JOIN departments d ON d.id = u.department_id
    LEFT JOIN staff_practice_licenses sl ON sl.user_id = u.id
    WHERE u.id = @uid
  `);
	return result.recordset[0] ?? null;
};

module.exports = {
	getAll,
	create,
	update,
	remove,
	getComplianceReport,
	getPersonProfile,
};
