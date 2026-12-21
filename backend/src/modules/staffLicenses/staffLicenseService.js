const {
	getPool,
	sql,
	withActorTransaction,
	actorRequest,
	queryAll,
	nowSql,
	ilike,
	updateReturning,
} = require('../../config/db');
const { randomId } = require('../../utils/idGenerator');
const { broadcast } = require('../events/eventService');
const { paging } = require('../../utils/paging');
const { httpError } = require('../../utils/httpError');

// Hồ sơ chứng chỉ hành nghề (CCHN) — 1 user 1 hồ sơ hiện hành (xem
// 2026-09-14_staff_practice_licenses.sql). Không tách bảng lịch sử, cập nhật
// tại chỗ giống pattern lecturers/trainees.
// Người hướng dẫn thực hành (NHD) ở bảng riêng practice_mentors (2027-03-16) — is_mentor chỉ để
// hiện nhãn; cột cũ sl.mentor_eligible / experience_years không dùng nữa (giữ cho image cũ).
// field_ids: lĩnh vực chuyên môn trong phạm vi hành nghề (staff_license_fields) — đối chiếu
// nội dung CME với phạm vi hành nghề (khoản 1 Điều 22 Luật KBCB 2023)
const licenseSelect = `
  SELECT sl.*, u.full_name AS user_full_name, u.staff_number, u.department_id, d.name AS department_name,
         COALESCE((SELECT STRING_AGG(f.field_id, ',' ORDER BY f.field_id)
                   FROM staff_license_fields f WHERE f.user_id = sl.user_id), '') AS field_ids_csv,
         EXISTS (SELECT 1 FROM practice_mentors pm WHERE pm.user_id = sl.user_id) AS is_mentor
  FROM staff_practice_licenses sl
  JOIN users u ON u.id = sl.user_id
  LEFT JOIN departments d ON d.id = u.department_id
`;

const getAll = async ({
	page = 1,
	limit = 20,
	search = undefined,
	department_id = undefined,
	has_license = undefined,
	is_mentor = undefined,
	practitioner_title = undefined,
} = {}) => {
	const pool = await getPool();
	const pg = paging(page, limit, 100);
	const where = ['1=1'];
	const req = pool.request().input('offset', sql.Int, pg.offset).input('limit', sql.Int, pg.limit);

	if (search) {
		where.push(
			`(${ilike('u.full_name', '@search')} OR ${ilike('sl.license_no', '@search')} OR ${ilike('sl.practice_scope', '@search')} OR CAST(u.staff_number AS VARCHAR(20)) = @search_exact)`,
		);
		req.input('search_exact', sql.VarChar(20), String(search).trim());
		req.input('search', sql.NVarChar, `%${search}%`);
	}
	if (department_id) {
		where.push('u.department_id = @department_id');
		req.input('department_id', sql.VarChar(20), department_id);
	}
	if (has_license === '1') where.push('sl.license_no IS NOT NULL');
	if (has_license === '0') where.push('sl.license_no IS NULL');
	if (practitioner_title === 'none') where.push('sl.practitioner_title IS NULL');
	else if (practitioner_title) {
		where.push('sl.practitioner_title = @practitioner_title');
		req.input('practitioner_title', sql.VarChar(20), practitioner_title);
	}
	const mentorExists = 'EXISTS (SELECT 1 FROM practice_mentors pm WHERE pm.user_id = sl.user_id)';
	if (is_mentor === '1') where.push(mentorExists);
	if (is_mentor === '0') where.push(`NOT ${mentorExists}`);
	const whereSql = `WHERE ${where.join(' AND ')}`;

	const sets = await queryAll(req, [
		`
    ${licenseSelect} ${whereSql} ORDER BY u.full_name
    ${pg.fetchClause}
		`,
		`
    SELECT COUNT(*) AS total FROM staff_practice_licenses sl JOIN users u ON u.id = sl.user_id ${whereSql}
		`,
	]);
	return {
		data: sets[0].map(withFields),
		pagination: { page: pg.page, limit: pg.limit, total: sets[1][0].total },
	};
};

const withFields = (row) => {
	if (!row) return row;
	const { field_ids_csv: csv, ...rest } = row;
	return { ...rest, field_ids: csv ? String(csv).split(',') : [] };
};

/** Kiểm lĩnh vực trước khi ghi hồ sơ — mã sai thì báo 400, không để hồ sơ ghi xong một nửa. */
const assertFieldIds = async (ids) => {
	if (!Array.isArray(ids)) return;
	const list = [...new Set(ids.filter((x) => typeof x === 'string' && x).map(String))];
	if (!list.length) return;
	const pool = await getPool();
	const req = pool.request();
	const inIds = list
		.map((id, i) => {
			req.input(`f${i}`, sql.VarChar(20), id);
			return `@f${i}`;
		})
		.join(', ');
	const r = await req.query(`SELECT id FROM professional_fields WHERE id IN (${inIds})`);
	const found = new Set(r.recordset.map((x) => String(x.id)));
	if (list.some((id) => !found.has(id)))
		throw httpError(400, 'Lĩnh vực hành nghề không hợp lệ — vui lòng chọn lại từ danh mục.');
};

/**
 * Ghi đè lĩnh vực chuyên môn của người (undefined = không đổi). Mỗi câu 1 lệnh (PG không nhận
 * nhiều câu trong 1 prepared statement).
 * @param {string} userId @param {unknown} ids @param {string} actorId
 */
const setFields = async (userId, ids, actorId) => {
	if (!Array.isArray(ids)) return;
	const list = [...new Set(ids.filter((x) => typeof x === 'string' && x).map(String))];
	await withActorTransaction(actorId, async (tx) => {
		await tx
			.request()
			.input('uid', sql.VarChar(20), userId)
			.query('DELETE FROM staff_license_fields WHERE user_id = @uid');
		if (!list.length) return;
		const req = tx
			.request()
			.input('uid', sql.VarChar(20), userId)
			.input('actor_id', sql.VarChar(20), actorId);
		const values = list
			.map((id, i) => {
				req.input(`f${i}`, sql.VarChar(20), id);
				return `(@uid, @f${i}, @actor_id)`;
			})
			.join(', ');
		await req.query(
			`INSERT INTO staff_license_fields (user_id, field_id, created_by) VALUES ${values}`,
		);
	});
};

const getById = async (id) => {
	const pool = await getPool();
	const result = await pool
		.request()
		.input('id', sql.VarChar(20), id)
		.query(`${licenseSelect} WHERE sl.id = @id`);
	return withFields(result.recordset[0] || null);
};

const getByUserId = async (userId) => {
	const pool = await getPool();
	const result = await pool
		.request()
		.input('user_id', sql.VarChar(20), userId)
		.query(`${licenseSelect} WHERE sl.user_id = @user_id`);
	return withFields(result.recordset[0] || null);
};

/** @type {Array<[string, any]>} [cột, kiểu SQL] */
const fieldDefs = [
	['license_no', sql.NVarChar(50)], // NVARCHAR từ 2026-11-09: số CCHN có chữ "Đ"
	['issued_date', sql.Date],
	['issuing_authority', sql.NVarChar(255)],
	['practice_scope', sql.NVarChar(500)],
	['primary_specialty', sql.NVarChar(255)],
	['cme_specialty', sql.NVarChar(300)],
	['qualification', sql.NVarChar(150)],
	['title', sql.NVarChar(150)],
	['notes', sql.NVarChar(500)],
	['scope_decision_no', sql.NVarChar(100)],
	['adjusted_scope', sql.NVarChar(500)],
	['scope_adjusted_date', sql.Date],
	['scope_code', sql.NVarChar(50)], // mã hóa phạm vi theo QĐ 2148 (BHXH)
	// 1 trong 8 chức danh phải cập nhật kiến thức y khoa (khoản 1 Điều 22 Luật KBCB 2023)
	['practitioner_title', sql.VarChar(20)],
];

/** Mã → tên 8 chức danh hành nghề phải cập nhật kiến thức y khoa liên tục */
const PRACTITIONER_TITLES = {
	bac_si: 'Bác sĩ',
	y_si: 'Y sĩ',
	dieu_duong: 'Điều dưỡng',
	ho_sinh: 'Hộ sinh',
	ky_thuat_y: 'Kỹ thuật y',
	dinh_duong: 'Dinh dưỡng lâm sàng',
	cap_cuu_ngoai_vien: 'Cấp cứu viên ngoại viện',
	tam_ly_lam_sang: 'Tâm lý lâm sàng',
	// Có giấy phép nhưng không thuộc diện Điều 22 (vd dược sĩ) — không tính tuân thủ CME
	not_required: 'Không thuộc diện',
};

/** Giá trị ghi DB của 1 trường: chức danh theo danh mục; trường chữ rỗng ⇒ NULL như cũ. */
const dbValue = (field, v) => {
	if (field === 'practitioner_title') {
		if (v === '' || v == null) return null;
		if (!Object.hasOwn(PRACTITIONER_TITLES, v))
			throw httpError(400, 'Chức danh hành nghề không hợp lệ');
		return v;
	}
	return v || null;
};

/**
 * Tìm người hướng dẫn thực hành (NHD) — nhân sự (có MNV) đang hoạt động, gõ MNV
 * / tên / số CCHN. Trả đủ trường để chụp lại thông tin NHD trên hồ sơ thực hành
 * (Phiếu nhận xét: ông/bà, ngày sinh, trình độ, số CCHN, ngày cấp, phạm vi).
 * NHD đủ điều kiện (practice_mentors) xếp trước, rồi người có CCHN; licensed_only=1 thì chỉ lấy
 * người có CCHN; eligible_only=1 thì chỉ lấy NHD đủ điều kiện. department_id lọc theo KHOA HƯỚNG
 * DẪN (practice_mentors.department_id, trống thì khoa nhân sự); department_* trả về cũng là khoa đó.
 */
const getMentors = async ({
	search = undefined,
	department_id = undefined,
	licensed_only = undefined,
	eligible_only = undefined,
	limit = 20,
} = {}) => {
	const pool = await getPool();
	const where = ['u.staff_number IS NOT NULL', "u.is_active = 'true'"];
	const req = pool
		.request()
		.input('limit', sql.Int, Math.min(Math.max(parseInt(String(limit), 10) || 20, 1), 50));
	const q = String(search ?? '').trim();
	if (q) {
		where.push(
			`(${ilike('u.full_name', '@search')} OR ${ilike('sl.license_no', '@search')} OR CAST(u.staff_number AS VARCHAR(20)) = @search_exact)`,
		);
		req.input('search', sql.NVarChar, `%${q}%`);
		req.input('search_exact', sql.VarChar(20), q);
	}
	if (department_id) {
		where.push('COALESCE(pm.department_id, u.department_id) = @department_id');
		req.input('department_id', sql.VarChar(20), department_id);
	}
	if (licensed_only === '1' || licensed_only === true) where.push('sl.license_no IS NOT NULL');
	if (eligible_only === '1' || eligible_only === true) where.push('pm.user_id IS NOT NULL');

	const result = await req.query(`
    SELECT u.id AS user_id, u.staff_number, u.full_name,
           COALESCE(sl.qualification, q.name) AS qualification,
           sl.license_no, sl.issued_date, sl.issuing_authority, sl.practice_scope, sl.scope_code,
           (pm.user_id IS NOT NULL) AS mentor_eligible, pm.experience_years,
           COALESCE(pm.department_id, u.department_id) AS department_id, d.name AS department_name
    FROM users u
    LEFT JOIN practice_mentors pm ON pm.user_id = u.id
    LEFT JOIN staff_practice_licenses sl ON sl.user_id = u.id
    LEFT JOIN departments d ON d.id = COALESCE(pm.department_id, u.department_id)
    LEFT JOIN qualifications q ON q.id = u.qualification_id
    WHERE ${where.join(' AND ')}
    ORDER BY CASE WHEN pm.user_id IS NOT NULL THEN 0 ELSE 1 END,
             CASE WHEN sl.license_no IS NULL THEN 1 ELSE 0 END, u.full_name OFFSET 0 ROWS FETCH NEXT @limit ROWS ONLY`);
	return result.recordset;
};

const create = async (data, actorId) => {
	if (!data.user_id) {
		throw httpError(400, 'Thiếu user_id');
	}
	await assertFieldIds(data.field_ids);
	const req = actorRequest(actorId)
		.input('actor_id', sql.VarChar(20), actorId)
		.input('user_id', sql.VarChar(20), data.user_id);
	for (const [field, type] of fieldDefs) req.input(field, type, dbValue(field, data[field]));

	const cols = ['id', 'user_id', ...fieldDefs.map(([f]) => f), 'created_by'];
	const vals = ['@new_id', '@user_id', ...fieldDefs.map(([f]) => `@${f}`), '@actor_id'];

	const newId = randomId('LIC', 17);
	await req.input('new_id', sql.VarChar(20), newId).query(`
      INSERT INTO staff_practice_licenses (${cols.join(', ')})
      VALUES (${vals.join(', ')});
    `);
	await setFields(data.user_id, data.field_ids, actorId);
	broadcast('update', { entity: 'staff_license' });
	return getById(newId);
};

const update = async (id, data, actorId) => {
	await assertFieldIds(data.field_ids);
	const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
	const req = actorRequest(actorId)
		.input('id', sql.VarChar(20), id)
		.input('actor_id', sql.VarChar(20), actorId);

	for (const [field, type] of fieldDefs) {
		if (data[field] !== undefined) {
			sets.push(`${field} = @${field}`);
			req.input(field, type, dbValue(field, data[field]));
		}
	}

	const upd = await req.query(
		updateReturning(`UPDATE staff_practice_licenses SET ${sets.join(', ')}`, 'id = @id', 'user_id'),
	);
	const cur = upd.recordset?.[0];
	if (data.field_ids !== undefined && cur) await setFields(cur.user_id, data.field_ids, actorId);
	broadcast('update', { entity: 'staff_license' });
	return getById(id);
};

const remove = async (id, actorId) => {
	await withActorTransaction(actorId, (tx) =>
		tx
			.request()
			.input('id', sql.VarChar(20), id)
			.input('actor_id', sql.VarChar(20), actorId)
			.query('DELETE FROM staff_practice_licenses WHERE id = @id'),
	);
	broadcast('update', { entity: 'staff_license' });
};

module.exports = {
	getAll,
	getById,
	getByUserId,
	getMentors,
	create,
	update,
	remove,
	fieldDefs,
};
