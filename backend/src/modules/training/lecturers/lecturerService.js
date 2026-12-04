const {
	getPool,
	sql,
	withActorTransaction,
	boolExpr,
	queryAll,
	nowSql,
	ilike,
	likeCi,
} = require('../../../config/db');
const { randomId } = require('../../../utils/idGenerator');
const { broadcast } = require('../../events/eventService');
const { paging } = require('../../../utils/paging');
const personService = require('../../persons/personService');
const { normalizeGender } = require('../../../utils/gender');
const { ROLE, roleIdOf } = require('../../access/roleCodes');
const { httpError } = require('../../../utils/httpError');
const { hasPermission, scopeOf } = require('../../../permissions/authz');
const logger = require('../../../config/logger');
const formCustomValueService = require('../../forms/formCustomValueService');
const { isUniqueViolation, constraintName } = require('../../../utils/dbErrors');

// license_*: hồ sơ CCHN của tài khoản liên kết (chỉ đọc trên form giảng viên —
// sửa ở màn Chứng chỉ hành nghề hoặc nhập lại file "Danh sách người hành nghề").
const lecturerSelect = `
  SELECT l.*, u.full_name AS user_full_name, u.username, u.staff_number,
         sl.license_no AS license_no, sl.issued_date AS license_issued_date,
         sl.issuing_authority AS license_issuing_authority,
         sl.practice_scope AS license_practice_scope
  FROM lecturers l
  LEFT JOIN users u ON u.id = l.user_id
  LEFT JOIN staff_practice_licenses sl ON sl.user_id = l.user_id
`;

// Giảng viên chỉ là bác sĩ/nhân viên nội viện (users) hoặc chuyên gia ngoài viện —
// không gắn được tài khoản học viên (vai trò trainee — do "Cấp tài khoản học viên" sinh ra).
const assertNotTraineeAccount = async (pool, userId) => {
	if (!userId) return;
	const r = await pool
		.request()
		.input('uid', sql.VarChar(20), userId)
		.query('SELECT role_id FROM users WHERE id = @uid');
	const roleId = r.recordset[0]?.role_id;
	if (roleId && roleId === (await roleIdOf(ROLE.TRAINEE))) {
		throw httpError(400, 'Không thể dùng tài khoản học viên làm giảng viên.');
	}
};

// lecturers.user_id là THỨ TRAO QUYỀN dạy / chấm: cổng /me/teaching (gradebookAccess.teachingAccess,
// PAPER_GRADER_SQL, examGradingService.assertGrader) và phạm vi khóa 'assigned' (coursePolicy) đều
// suy từ lecturer_assignments / exam_paper_graders JOIN lecturers ON user_id = người gọi. Nên đổi
// tài khoản liên kết của GV đang có phân công / được giao chấm bài = chuyển quyền chấm điểm các khóa
// đó sang tài khoản mới → chỉ người có quyền sửa MỌI khóa (courses:update phạm vi all) + quản lý thi
// (exams:manage) được làm, và tài khoản mới phải qua lại kiểm tra như lúc phân công
// (lecturerAssignmentService.assertAssignable — không export, và module đó require file này, nên
// viết truy vấn tương đương ở đây): không là học viên đang học (duyệt / chờ) khóa nào trong số đó.
// Gỡ liên kết (user_id rỗng) chỉ bớt quyền nên không chặn. Chạy trong transaction ghi, khoá dòng GV.
// Người được trao lại quyền dạy / chấm của một GV: sửa được MỌI khóa + quản lý thi.
const holdsCourseAuthority = (actor) =>
	hasPermission(actor, 'courses', 'update') &&
	scopeOf(actor, 'courses', 'update') === 'all' &&
	hasPermission(actor, 'exams', 'manage');

// H096: một tài khoản chỉ gắn 1 hồ sơ giảng viên (uq_lecturers_user_id) — nhiều hồ sơ cùng
// user_id thì teachingAccess / PAPER_GRADER_SQL gộp phân công của tất cả. Kiểm trước để báo
// rõ; UNIQUE index chặn nốt trường hợp hai yêu cầu cùng lúc (mapUniqueUser).
const assertUserNotLinked = async (db, userId, exceptId = null) => {
	if (!userId) return;
	const r = await db
		.request()
		.input('uid', sql.VarChar(20), userId)
		.input('except_id', sql.VarChar(20), exceptId)
		.query(
			'SELECT id FROM lecturers WHERE user_id = @uid AND (@except_id IS NULL OR id <> @except_id)',
		);
	if (r.recordset.length)
		throw httpError(
			409,
			`Tài khoản này đã liên kết với giảng viên ${r.recordset[0].id} — mỗi tài khoản chỉ gắn 1 hồ sơ giảng viên.`,
		);
};
const mapUniqueUser = (err) => {
	if (isUniqueViolation(err) && constraintName(err) === 'uq_lecturers_user_id')
		return httpError(409, 'Tài khoản này đã liên kết với giảng viên khác.');
	return err;
};

// H097: bật lại GV đã xóa mềm / ngừng hoạt động khôi phục MỌI phân công và quyền chấm cũ
// (lecturer_assignments, exam_paper_graders chỉ bị vô hiệu bởi is_active) — nên như đổi tài
// khoản liên kết, nếu GV còn phân công / chấm bài thì chỉ người có quyền sửa mọi khóa + quản
// lý thi được bật lại. GV không còn phân công nào thì lecturers:update là đủ.
const assertReactivateAllowed = async (tx, id, actor) => {
	const r = await tx.request().input('id', sql.VarChar(20), id).query(`
      SELECT l.is_active,
             (SELECT COUNT(*) FROM lecturer_assignments la WHERE la.lecturer_id = l.id) AS assignments,
             (SELECT COUNT(*) FROM exam_paper_graders g WHERE g.lecturer_id = l.id) AS graders
      FROM lecturers l WHERE l.id = @id
      FOR UPDATE`);
	const lec = r.recordset[0];
	if (!lec || lec.is_active === true || lec.is_active === 'true') return;
	if (!Number(lec.assignments) && !Number(lec.graders)) return;
	if (!holdsCourseAuthority(actor))
		throw httpError(
			403,
			'Giảng viên còn phân công giảng dạy / chấm bài cũ — bật lại cần quyền sửa mọi khóa học và quản lý thi.',
		);
};

const assertRelinkAllowed = async (tx, id, newUserId, actor) => {
	if (!newUserId) return;
	const r = await tx.request().input('id', sql.VarChar(20), id).query(`
      SELECT l.user_id,
             (SELECT COUNT(*) FROM lecturer_assignments la WHERE la.lecturer_id = l.id) AS assignments,
             (SELECT COUNT(*) FROM exam_paper_graders g WHERE g.lecturer_id = l.id) AS graders
      FROM lecturers l WHERE l.id = @id
      FOR UPDATE`);
	const lec = r.recordset[0];
	if (!lec || (lec.user_id ?? null) === newUserId) return;
	if (!Number(lec.assignments) && !Number(lec.graders)) return;
	if (!holdsCourseAuthority(actor))
		throw httpError(
			403,
			'Giảng viên đang được phân công giảng dạy / chấm bài — đổi tài khoản liên kết cần quyền sửa mọi khóa học và quản lý thi.',
		);
	const e = await tx
		.request()
		.input('id', sql.VarChar(20), id)
		.input('uid', sql.VarChar(20), newUserId).query(`
      SELECT DISTINCT e.course_id
      FROM course_enrollments e
      JOIN trainees t ON t.id = e.trainee_id
      WHERE e.status IN ('approved', 'waitlisted')
        AND e.course_id IN (
              SELECT la.course_id FROM lecturer_assignments la WHERE la.lecturer_id = @id
              UNION
              SELECT p.course_id FROM exam_paper_graders g JOIN exam_papers p ON p.id = g.paper_id
              WHERE g.lecturer_id = @id)
        AND (t.staff_user_id = @uid OR t.user_id = @uid
             OR EXISTS (SELECT 1 FROM users u WHERE u.id = @uid
                        AND u.person_id IS NOT NULL AND u.person_id = t.person_id)
             OR EXISTS (SELECT 1 FROM lecturers l WHERE l.id = @id
                        AND l.person_id IS NOT NULL AND l.person_id = t.person_id))`);
	if (e.recordset.length)
		throw httpError(
			400,
			`Tài khoản này đang là học viên của khóa ${e.recordset.map((x) => x.course_id).join(', ')} mà giảng viên được phân công — không thể liên kết.`,
		);
};

const getAll = async ({
	page = 1,
	limit = 20,
	search = undefined,
	active_only = undefined,
} = {}) => {
	const pool = await getPool();
	const pg = paging(page, limit, 100);
	const where = ['1=1'];
	const req = pool.request().input('offset', sql.Int, pg.offset).input('limit', sql.Int, pg.limit);

	if (active_only !== 'false') where.push("l.is_active = 'true'");
	if (search) {
		where.push(
			`(${ilike('l.full_name', '@search')} OR ${ilike('l.specialty', '@search')} OR ${likeCi('l.email', '@search')})`,
		);
		req.input('search', sql.NVarChar, `%${search}%`);
	}
	const whereSql = `WHERE ${where.join(' AND ')}`;

	const sets = await queryAll(req, [
		`
    ${lecturerSelect} ${whereSql} ORDER BY l.full_name
    ${pg.fetchClause}
		`,
		`
    SELECT COUNT(*) AS total FROM lecturers l ${whereSql}
		`,
	]);
	return {
		data: sets[0],
		pagination: { page: pg.page, limit: pg.limit, total: sets[1][0].total },
	};
};

const getById = async (id) => {
	const pool = await getPool();
	const result = await pool
		.request()
		.input('id', sql.VarChar(20), id)
		.query(`${lecturerSelect} WHERE l.id = @id`);
	return result.recordset[0] || null;
};

// opts.onWrite(tx, id): ghi thêm (trường tùy chỉnh) trong cùng transaction.
// opts.tx: ghi trong transaction của người gọi (đã withActor) — khi đó chỉ trả { id }, KHÔNG
// syncPerson / broadcast vì chưa commit; người gọi tự làm sau commit (vd. personService.syncPersons).
/** @param {any} data @param {any} actorId @param {{ onWrite?: (tx: any, id: string) => Promise<any>, tx?: any }} [opts] */
const create = async (data, actorId, { onWrite, tx } = {}) => {
	const db = tx ?? (await getPool());
	await assertNotTraineeAccount(db, data.user_id);
	await assertUserNotLinked(db, data.user_id);
	const newId = randomId('GV', 18);
	let personId = null;
	const write = async (/** @type {any} */ t) => {
		await t
			.request()
			.input('actor_id', sql.VarChar(20), actorId)
			.input('user_id', sql.VarChar(20), data.user_id || null)
			.input('full_name', sql.NVarChar(150), data.full_name)
			.input('specialty', sql.NVarChar(150), data.specialty || null)
			.input('is_external', sql.Bit, !!data.is_external)
			.input('phone', sql.VarChar(20), data.phone || null)
			.input('email', sql.VarChar(100), data.email || null)
			.input('academic_degree', sql.NVarChar(50), data.academic_degree || null)
			.input('academic_rank', sql.NVarChar(50), data.academic_rank || null)
			.input('dob', sql.Date, data.dob || null)
			.input('gender', sql.VarChar(10), normalizeGender(data.gender))
			.input('avatar_url', sql.NVarChar(500), data.avatar_url || null)
			.input('new_id', sql.VarChar(20), newId).query(`
      INSERT INTO lecturers (id, user_id, full_name, specialty, is_external, phone, email, academic_degree, academic_rank, dob, gender, avatar_url, created_by)
      VALUES (@new_id, @user_id, @full_name, @specialty, @is_external, @phone, @email, @academic_degree, @academic_rank, @dob, @gender, @avatar_url, @actor_id);
    `);
		if (onWrite) await onWrite(t, newId);
	};
	try {
		if (tx) {
			await write(tx);
			return { id: newId };
		}
		await withActorTransaction(actorId, async (t) => {
			await write(t);
			personId = await personService.syncPersonInTx(t, 'lecturers', newId, { actorId });
		});
	} catch (err) {
		throw mapUniqueUser(err);
	}
	const id = newId;
	await personService.syncPersonIfMissing('lecturers', id, personId, { actorId });
	broadcast('update', { entity: 'lecturer' });
	return getById(id);
};

// Không có giảng viên ⇒ null (không ghi gì). opts.onWrite như create. opts.actor (req.user):
// cần khi đổi user_id của GV đang có phân công / chấm bài (assertRelinkAllowed) — thiếu thì từ chối.
/** @param {any} id @param {any} data @param {any} actorId @param {{ onWrite?: (tx: any, id: string) => Promise<any>, actor?: any }} [opts] */
const update = async (id, data, actorId, { onWrite, actor } = {}) => {
	const pool = await getPool();
	const sets = [`updated_at = ${nowSql}`, 'updated_by = @actor_id'];
	/** @type {any[][]} tham số của câu UPDATE, gắn vào request trong transaction */
	const params = [
		['id', sql.VarChar(20), id],
		['actor_id', sql.VarChar(20), actorId],
	];
	const req = { input: (...a) => params.push(a) };

	if (data.user_id !== undefined) {
		await assertNotTraineeAccount(pool, data.user_id);
		sets.push('user_id = @user_id');
		req.input('user_id', sql.VarChar(20), data.user_id || null);
	}
	if (data.full_name !== undefined) {
		sets.push('full_name = @full_name');
		req.input('full_name', sql.NVarChar(150), data.full_name);
	}
	if (data.specialty !== undefined) {
		sets.push('specialty = @specialty');
		req.input('specialty', sql.NVarChar(150), data.specialty || null);
	}
	if (data.is_external !== undefined) {
		sets.push('is_external = @is_external');
		req.input('is_external', sql.Bit, !!data.is_external);
	}
	if (data.phone !== undefined) {
		sets.push('phone = @phone');
		req.input('phone', sql.VarChar(20), data.phone || null);
	}
	if (data.email !== undefined) {
		sets.push('email = @email');
		req.input('email', sql.VarChar(100), data.email || null);
	}
	if (data.is_active !== undefined) {
		sets.push('is_active = @is_active');
		req.input('is_active', sql.Bit, !!data.is_active);
	}
	if (data.academic_degree !== undefined) {
		sets.push('academic_degree = @academic_degree');
		req.input('academic_degree', sql.NVarChar(50), data.academic_degree || null);
	}
	if (data.academic_rank !== undefined) {
		sets.push('academic_rank = @academic_rank');
		req.input('academic_rank', sql.NVarChar(50), data.academic_rank || null);
	}
	if (data.dob !== undefined) {
		sets.push('dob = @dob');
		req.input('dob', sql.Date, data.dob || null);
	}
	if (data.gender !== undefined) {
		sets.push('gender = @gender');
		req.input('gender', sql.VarChar(10), normalizeGender(data.gender));
	}
	if (data.avatar_url !== undefined) {
		sets.push('avatar_url = @avatar_url');
		req.input('avatar_url', sql.NVarChar(500), data.avatar_url || null);
	}

	const found = await withActorTransaction(actorId, async (tx) => {
		if (data.user_id !== undefined) {
			await assertUserNotLinked(tx, data.user_id || null, id);
			await assertRelinkAllowed(tx, id, data.user_id || null, actor);
		}
		if (data.is_active !== undefined && !!data.is_active)
			await assertReactivateAllowed(tx, id, actor);
		const r = tx.request();
		for (const a of params) r.input(.../** @type {[string, any, any]} */ (a));
		const upd = await r.query(`UPDATE lecturers SET ${sets.join(', ')} WHERE id = @id`);
		if (!upd.rowsAffected?.[0]) return false;
		if (onWrite) await onWrite(tx, id);
		return true;
	}).catch((err) => {
		throw mapUniqueUser(err);
	});
	if (!found) return null;
	await personService.syncPerson('lecturers', id, { actorId });
	broadcast('update', { entity: 'lecturer' });
	return getById(id);
};

/**
 * "Thêm giảng viên từ nhân sự có CCHN": mỗi user_id thành 1 giảng viên nội viện
 * gắn tài khoản — tên / điện thoại / email / ngày sinh / giới tính lấy từ users,
 * chuyên môn từ hồ sơ CCHN. Nhân sự đã là giảng viên thì bỏ qua và báo lại.
 */
const createFromStaff = async (userIds, actorId) => {
	const ids = [...new Set((Array.isArray(userIds) ? userIds : []).filter(Boolean).map(String))];
	if (!ids.length) throw httpError(400, 'Chưa chọn nhân sự');
	if (ids.length > 200) throw httpError(400, 'Tối đa 200 nhân sự mỗi lần');
	const pool = await getPool();
	const req = pool.request();
	ids.forEach((id, i) => req.input(`u${i}`, sql.VarChar(20), id));
	const rs = await req.query(`
    SELECT u.id, u.full_name, u.email, u.phone_number, u.date_of_birth, u.gender,
           sl.primary_specialty,
           ${boolExpr(`EXISTS (SELECT 1 FROM lecturers l WHERE l.user_id = u.id)`)} AS is_lecturer
    FROM users u
    LEFT JOIN staff_practice_licenses sl ON sl.user_id = u.id
    WHERE u.id IN (${ids.map((_, i) => `@u${i}`).join(', ')})`);
	const byId = new Map(rs.recordset.map((u) => [u.id, u]));

	const createdList = [];
	const skipped = [];
	// Lỗi hệ thống ở 1 người không dừng cả lô (trước đây: người phía trước đã thêm, phía sau
	// chưa xử lý mà cả yêu cầu báo lỗi). Gom lại để giao diện báo đúng ai cần thử lại.
	const failed = [];
	for (const id of ids) {
		const u = byId.get(id);
		if (!u) {
			skipped.push({ user_id: id, full_name: null, reason: 'Không tìm thấy nhân sự' });
			continue;
		}
		if (u.is_lecturer) {
			skipped.push({ user_id: id, full_name: u.full_name, reason: 'Đã là giảng viên' });
			continue;
		}
		// Email giữ chỗ (*.local) của tài khoản tạo tự động không phải email thật
		const email = u.email && !/\.local$/i.test(u.email) && u.email.length <= 100 ? u.email : null;
		try {
			createdList.push(
				await create(
					{
						user_id: id,
						full_name: u.full_name,
						specialty: u.primary_specialty ? String(u.primary_specialty).slice(0, 150) : null,
						is_external: false,
						phone: u.phone_number,
						email,
						dob: u.date_of_birth,
						gender: u.gender,
					},
					actorId,
				),
			);
		} catch (err) {
			// assertNotTraineeAccount → 400: lý do nghiệp vụ, thử lại cũng vậy
			if (err.statusCode === 400) {
				skipped.push({ user_id: id, full_name: u.full_name, reason: err.message });
				continue;
			}
			logger.warn(`[lecturer] thêm từ nhân sự ${id} lỗi — ${err?.message ?? err}`);
			failed.push({ user_id: id, full_name: u.full_name, reason: 'Lỗi hệ thống, chưa thêm được' });
		}
	}
	return { created: createdList, skipped, failed };
};

// Xóa cứng nếu chưa từng được phân công; nếu đã có lịch sử phân công (Giai
// đoạn 4: lecturer_assignments), chỉ vô hiệu hóa để giữ tên hiển thị ở lịch sử.
const remove = async (id, actorId) => {
	const pool = await getPool();
	// Lỗi DB ở đây ném ra luôn (trước đây bị nuốt và coi như "chưa dùng" ⇒ DELETE cứng).
	const used = await pool
		.request()
		.input('id', sql.VarChar(20), id)
		.query(
			`SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM lecturer_assignments WHERE lecturer_id = @id)
         OR EXISTS (SELECT 1 FROM class_sessions WHERE lecturer_id = @id)
         OR EXISTS (SELECT 1 FROM session_lecturers WHERE lecturer_id = @id)`,
		);
	if (used.recordset.length) {
		await withActorTransaction(actorId, (tx) =>
			tx
				.request()
				.input('id', sql.VarChar(20), id)
				.input('actor_id', sql.VarChar(20), actorId)
				.query("UPDATE lecturers SET is_active = 'false' WHERE id = @id"),
		);
	} else {
		await withActorTransaction(actorId, (tx) =>
			tx
				.request()
				.input('id', sql.VarChar(20), id)
				.input('actor_id', sql.VarChar(20), actorId)
				.query('DELETE FROM lecturers WHERE id = @id'),
		);
		// Xóa cứng ⇒ bỏ luôn giá trị trường tùy chỉnh (Cấu hình form 'lecturer')
		await formCustomValueService.remove('lecturer', id);
	}
	broadcast('update', { entity: 'lecturer' });
};

module.exports = { getAll, getById, create, createFromStaff, update, remove };
