/**
 * practiceMentorService.js — Danh sách người hướng dẫn thực hành (NHD) đủ điều kiện
 * (bảng practice_mentors, migration 2027-03-16): tab "Người hướng dẫn thực hành" ở màn Giảng viên.
 *
 * 1 dòng = 1 nhân sự (users). department_id là KHOA HƯỚNG DẪN theo Phụ lục 1, có thể khác khoa
 * nhân sự; NULL = theo khoa nhân sự (MENTOR_DEPT). Vòng thực hành GPHN chỉ chọn được người có
 * trong bảng này khi cấu hình PRACTICE_MENTOR_ELIGIBLE_ONLY bật (rotationMentorService).
 */
const {
	getPool,
	sql,
	withActorTransaction,
	queryAll,
	nowSql,
	vnTodaySql,
	ilike,
} = require('../../../config/db');
const { paging } = require('../../../utils/paging');
const { httpError } = require('../../../utils/httpError');
const { broadcast } = require('../../events/eventService');
const { maxMentorLoad } = require('../courses/rotationMentorService');

// Khoa hướng dẫn hiệu lực của 1 NHD (pm = practice_mentors, u = users)
const MENTOR_DEPT = 'COALESCE(pm.department_id, u.department_id)';

// Số học viên NHD đang kèm hôm nay: vòng chưa có kết quả, hôm nay nằm trong khoảng ngày của vòng,
// hồ sơ không bị từ chối / nghỉ học (cùng điều kiện với rotationMentorService.mentorBusy).
const LOAD_TODAY = `(
    SELECT COUNT(*) FROM enrollment_rotations r
    JOIN course_enrollments ce ON ce.id = r.enrollment_id
    WHERE r.mentor_user_id = pm.user_id AND r.result = 'pending'
      AND r.start_date <= ${vnTodaySql} AND r.end_date >= ${vnTodaySql}
      AND ce.status <> 'rejected' AND COALESCE(ce.progress_status, 'in_progress') <> 'dropped')`;

const mentorSelect = `
  SELECT pm.user_id, u.staff_number, u.full_name, u.is_active,
         pm.department_id AS mentor_department_id, ${MENTOR_DEPT} AS department_id,
         md.name AS department_name,
         u.department_id AS staff_department_id, sd.name AS staff_department_name,
         pm.experience_years, pm.note,
         COALESCE(sl.qualification, q.name) AS qualification,
         sl.license_no, sl.issued_date, sl.practice_scope, sl.adjusted_scope,
         ${LOAD_TODAY} AS load_today,
         pm.created_at, pm.updated_at
  FROM practice_mentors pm
  JOIN users u ON u.id = pm.user_id
  LEFT JOIN departments md ON md.id = ${MENTOR_DEPT}
  LEFT JOIN departments sd ON sd.id = u.department_id
  LEFT JOIN staff_practice_licenses sl ON sl.user_id = pm.user_id
  LEFT JOIN qualifications q ON q.id = u.qualification_id
`;

/**
 * @param {{ page?: any, limit?: any, search?: string, department_id?: string, issue?: string }} q
 *   issue: 'dept_diff' khoa hướng dẫn khác khoa nhân sự · 'inactive' tài khoản đã khoá ·
 *   'no_license' chưa có số CCHN trong hồ sơ hành nghề.
 */
const getAll = async ({
	page = 1,
	limit = 20,
	search = undefined,
	department_id = undefined,
	issue = undefined,
} = {}) => {
	const pool = await getPool();
	const pg = paging(page, limit);
	const where = ['1=1'];
	const req = pool.request().input('offset', sql.Int, pg.offset).input('limit', sql.Int, pg.limit);
	const q = String(search ?? '').trim();
	if (q) {
		where.push(
			`(${ilike('u.full_name', '@search')} OR ${ilike('sl.license_no', '@search')} OR CAST(u.staff_number AS VARCHAR(20)) = @search_exact)`,
		);
		req.input('search', sql.NVarChar, `%${q}%`);
		req.input('search_exact', sql.VarChar(20), q);
	}
	if (department_id) {
		where.push(`${MENTOR_DEPT} = @department_id`);
		req.input('department_id', sql.VarChar(20), department_id);
	}
	if (issue === 'dept_diff')
		where.push(
			'pm.department_id IS NOT NULL AND pm.department_id IS DISTINCT FROM u.department_id',
		);
	else if (issue === 'inactive') where.push("u.is_active = 'false'");
	else if (issue === 'no_license') where.push('sl.license_no IS NULL');
	const whereSql = `WHERE ${where.join(' AND ')}`;

	const sets = await queryAll(req, [
		`${mentorSelect} ${whereSql} ORDER BY md.name NULLS LAST, u.full_name ${pg.fetchClause}`,
		`SELECT COUNT(*) AS total FROM practice_mentors pm
     JOIN users u ON u.id = pm.user_id
     LEFT JOIN staff_practice_licenses sl ON sl.user_id = pm.user_id ${whereSql}`,
	]);
	return {
		data: sets[0],
		pagination: { page: pg.page, limit: pg.limit, total: sets[1][0].total },
		// Số học viên tối đa 1 NHD kèm cùng lúc (PRACTICE_MENTOR_MAX_TRAINEES) — cột "Đang kèm"
		max_load: await maxMentorLoad(),
	};
};

const getById = async (userId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), userId)
		.query(`${mentorSelect} WHERE pm.user_id = @id`);
	return r.recordset[0] ?? null;
};

/** Số năm kinh nghiệm: số nguyên 0–80, rỗng ⇒ NULL. */
const experienceValue = (v) => {
	if (v === '' || v == null) return null;
	const n = Number(v);
	if (!Number.isInteger(n) || n < 0 || n > 80)
		throw httpError(400, 'Số năm kinh nghiệm phải là số nguyên từ 0 đến 80');
	return n;
};

const noteValue = (v) => {
	const s = String(v ?? '').trim();
	if (s.length > 500) throw httpError(400, 'Ghi chú tối đa 500 ký tự');
	return s || null;
};

const assertDepartment = async (pool, id) => {
	if (!id) return;
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), id)
		.query('SELECT 1 AS ok FROM departments WHERE id = @id');
	if (!r.recordset.length)
		throw httpError(400, 'Khoa hướng dẫn không hợp lệ — chọn lại từ danh sách.');
};

/**
 * Thêm nhân sự vào danh sách NHD. department_id rỗng ⇒ theo khoa nhân sự.
 * @param {{ user_id: string, department_id?: string|null, experience_years?: any, note?: string }} data
 */
const create = async (data, actorId) => {
	const pool = await getPool();
	const user = (
		await pool.request().input('id', sql.VarChar(20), data.user_id)
			.query(`SELECT u.full_name, u.staff_number, u.department_id,
                     (SELECT 1 FROM practice_mentors pm WHERE pm.user_id = u.id) AS existed
              FROM users u WHERE u.id = @id`)
	).recordset[0];
	if (!user) throw httpError(404, 'Không tìm thấy nhân sự.');
	if (user.staff_number == null)
		throw httpError(
			400,
			`${user.full_name} chưa có mã nhân viên (MNV) — chỉ nhân sự nội viện làm NHD.`,
		);
	if (user.existed)
		throw httpError(409, `${user.full_name} đã có trong danh sách người hướng dẫn.`);
	const deptId = data.department_id || null;
	await assertDepartment(pool, deptId);
	await withActorTransaction(actorId, (tx) =>
		tx
			.request()
			.input('user_id', sql.VarChar(20), data.user_id)
			// Khoa trùng khoa nhân sự ⇒ để NULL (đổi khoa nhân sự thì khoa hướng dẫn đổi theo)
			.input('department_id', sql.VarChar(20), deptId === user.department_id ? null : deptId)
			.input('experience_years', sql.Int, experienceValue(data.experience_years))
			.input('note', sql.NVarChar(500), noteValue(data.note))
			.input('actor_id', sql.VarChar(20), actorId)
			.query(`INSERT INTO practice_mentors (user_id, department_id, experience_years, note, created_by)
              VALUES (@user_id, @department_id, @experience_years, @note, @actor_id)`),
	);
	broadcast('update', { entity: 'practice_mentor' });
	return getById(data.user_id);
};

/** Sửa khoa hướng dẫn / số năm kinh nghiệm / ghi chú — trường undefined giữ nguyên. */
const update = async (userId, data, actorId) => {
	const pool = await getPool();
	const cur = (
		await pool.request().input('id', sql.VarChar(20), userId)
			.query(`SELECT u.department_id FROM practice_mentors pm JOIN users u ON u.id = pm.user_id
              WHERE pm.user_id = @id`)
	).recordset[0];
	if (!cur) return null;
	const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
	const run = async (tx) => {
		const req = tx
			.request()
			.input('id', sql.VarChar(20), userId)
			.input('actor_id', sql.VarChar(20), actorId);
		if (data.department_id !== undefined) {
			const deptId = data.department_id || null;
			await assertDepartment(pool, deptId);
			sets.push('department_id = @department_id');
			req.input('department_id', sql.VarChar(20), deptId === cur.department_id ? null : deptId);
		}
		if (data.experience_years !== undefined) {
			sets.push('experience_years = @experience_years');
			req.input('experience_years', sql.Int, experienceValue(data.experience_years));
		}
		if (data.note !== undefined) {
			sets.push('note = @note');
			req.input('note', sql.NVarChar(500), noteValue(data.note));
		}
		await req.query(`UPDATE practice_mentors SET ${sets.join(', ')} WHERE user_id = @id`);
	};
	await withActorTransaction(actorId, run);
	broadcast('update', { entity: 'practice_mentor' });
	return getById(userId);
};

/**
 * Bỏ khỏi danh sách NHD. Vòng thực hành đã gán người này giữ nguyên (enrollment_rotations trỏ
 * users, không trỏ bảng này); chỉ là từ nay không chọn mới được khi bật "chỉ NHD đủ điều kiện".
 */
const remove = async (userId, actorId) => {
	await withActorTransaction(actorId, (tx) =>
		tx
			.request()
			.input('id', sql.VarChar(20), userId)
			.query('DELETE FROM practice_mentors WHERE user_id = @id'),
	);
	broadcast('update', { entity: 'practice_mentor' });
};

module.exports = { getAll, getById, create, update, remove, MENTOR_DEPT };
