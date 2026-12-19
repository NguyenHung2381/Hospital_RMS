const { hashPassword } = require('../auth/credentialService');
const {
	getPool,
	sql,
	withTransaction,
	withActorTransaction,
	actorRequest,
	withActor,
	boolExpr,
	queryAll,
	nowSql,
	utcNowSql,
	dateDiff,
	likeCi,
	ilike,
	queryBatch,
} = require('../../config/db');
const { broadcast } = require('../events/eventService');
const personService = require('../persons/personService');
const securityEvents = require('../audit/securityEventService');
const userStatusCache = require('../../permissions/userStatusCache');
const { bumpTokenVersion } = require('../auth/sessionVersion');
const { paging } = require('../../utils/paging');
// department_id/role_id nhận danh sách phân tách bởi dấu phẩy (multi-select trên UI)
const { splitList, inClause } = require('../../utils/sqlFilters');
const {
	isDeptAccountSql,
	deptAccountJoinSql,
	isDeptAccountJoinedSql,
} = require('../../utils/deptAccount');
const { ROLE, requireRoleId, roleIdOf, inputRoleId } = require('../access/roleCodes');
const { defaultPassword, PASSWORD_MAX_AGE_DAYS } = require('../../utils/passwordPolicy');
const { maskEmail } = require('../../utils/maskEmail');
const { httpError } = require('../../utils/httpError');
const { addSets } = require('../../utils/sqlUpdate');

// ─── Cache thống kê toàn bảng (global_stats) ─────────────────────────────────
// global_stats không phụ thuộc filter/phân trang nên trước đây bị quét lại toàn
// bảng users ở MỌI request (kể cả khi chỉ bấm chuyển trang). Cache 30s trong bộ
// nhớ process; xóa ngay khi có thay đổi user (create/update/remove/reset pass).
const STATS_TTL_MS = 30 * 1000;
let _statsCache = null; // { data, ts }

// Tài khoản học viên cấp riêng (mã 'HV', vai trò Học viên — xem
// traineeAccountService.grantAccounts), KHÔNG thuộc tài khoản nội viện: bị loại khỏi
// danh sách / thống kê / tìm kiếm ở đây và quản lý tại hồ sơ học viên.
// Dùng kèm inputRoleId(req, 'trainee_role', ROLE.TRAINEE).
const notTraineeSql = (alias) => `(${alias}.role_id IS NULL OR ${alias}.role_id <> @trainee_role)`;

// Chặn gộp hai loại tài khoản qua đổi vai trò: không gán vai trò Học viên cho
// tài khoản nội viện, cũng không chuyển tài khoản học viên thành nội viện.
const assertNotTraineeRole = async (roleId, currentRoleId = undefined) => {
	const traineeRole = await roleIdOf(ROLE.TRAINEE);
	if (!traineeRole) return;
	if (roleId === traineeRole) {
		throw httpError(
			400,
			'Tài khoản học viên được cấp riêng tại mục Học viên, không gán vai trò Học viên cho tài khoản nội viện',
		);
	}
	if (currentRoleId === traineeRole && roleId !== undefined) {
		throw httpError(400, 'Không đổi vai trò của tài khoản học viên — quản lý tại hồ sơ học viên');
	}
};

const invalidateStatsCache = () => {
	_statsCache = null;
};

const getGlobalStats = async (pool) => {
	if (_statsCache && Date.now() - _statsCache.ts < STATS_TTL_MS) {
		return _statsCache.data;
	}
	// pwd_warn: cùng tập với job nhắc đổi mật khẩu (jobs/accountMaintenanceJob.js) — không
	// đếm password_changed_at NULL (trước đây tài khoản vừa tạo bị tính là "mật khẩu cũ").
	const r = await (
		await inputRoleId(pool.request(), 'trainee_role', ROLE.TRAINEE)
	).input('pwd_max_age', sql.Int, PASSWORD_MAX_AGE_DAYS).query(`
    SELECT
      COUNT(*) AS total,
      SUM(CASE WHEN is_active = 'true' THEN 1 ELSE 0 END) AS active,
      SUM(CASE WHEN is_active = 'false' THEN 1 ELSE 0 END) AS inactive,
      SUM(CASE WHEN is_active = 'true' AND password_changed_at IS NOT NULL
                AND ${dateDiff('DAY', 'password_changed_at', nowSql)} >= @pwd_max_age
          THEN 1 ELSE 0 END) AS pwd_warn
    FROM users u
    WHERE ${notTraineeSql('u')};
  `);
	const row = r.recordset[0];
	_statsCache = {
		ts: Date.now(),
		data: {
			total: row.total,
			active: row.active,
			inactive: row.inactive,
			pwd_warn: row.pwd_warn,
		},
	};
	return _statsCache.data;
};

/**
 * @param {{ page?: number|string, limit?: number|string, search?: string, department_id?: string, role_id?: string, is_active?: any, meta?: string|number|boolean, fields?: string }} filters
 * @param {{ limitDepartment?: string|null }} [opts] limitDepartment: khoa mà người gọi
 *   bị giới hạn (quyền users:read phạm vi khoa). Khác bộ lọc department_id: áp cho
 *   cả danh sách lẫn mọi facet, và bỏ global_stats (số liệu toàn viện).
 */
const getAll = async (
	{
		page = 1,
		limit = 20,
		search,
		department_id,
		role_id,
		is_active,
		// meta=0 -> chỉ trả danh sách + tổng số (phục vụ chuyển trang/đổi sort);
		// bỏ qua global_stats + facet counts. Mặc định bật để tương thích client cũ.
		meta = '1',
		// fields=lite -> chỉ cột cho ô chọn người (id, tên đăng nhập, tên, mã NV, mã khoa, cờ tài khoản khoa),
		// không facet. Dropdown lấy cả viện (limit=0, ~1.900 người) trước đây nhận đủ 17 cột.
		fields,
	},
	{ limitDepartment = null } = {},
) => {
	const pool = await getPool();
	const pg = paging(page, limit);
	const deptIds = splitList(department_id);
	const roleIds = splitList(role_id);
	const lite = fields === 'lite';
	const withMeta = !lite && meta !== '0' && meta !== 0 && meta !== 'false' && meta !== false;

	const req = pool.request().input('offset', sql.Int, pg.offset).input('limit', sql.Int, pg.limit);

	// Mệnh đề dùng chung (search/is_active) — không phụ thuộc dept/vai trò.
	// Tài khoản học viên chỉ hiện khi lọc đích danh vai trò Học viên (vd danh
	// sách người dùng của vai trò ở trang Phân quyền).
	const baseClauses = ['1=1'];
	const traineeRole = await roleIdOf(ROLE.TRAINEE);
	if (traineeRole && !roleIds.includes(traineeRole)) {
		req.input('trainee_role', sql.VarChar(20), traineeRole);
		baseClauses.push(notTraineeSql('u'));
	}
	if (search) {
		const term = String(search).trim();
		// username/email là cột varchar (non-unicode) -> dùng tham số VarChar để
		// tránh SQL Server ép kiểu cả cột sang NVARCHAR (hủy index, tốn CPU).
		// full_name là nvarchar -> tham số NVarChar riêng.
		const orParts = [
			likeCi('u.username', '@search'),
			ilike('u.full_name', '@search_n'),
			likeCi('u.email', '@search'),
		];
		req.input('search', sql.VarChar(120), `%${term}%`);
		req.input('search_n', sql.NVarChar(220), `%${term}%`);
		// Chỉ ép kiểu staff_number khi chuỗi tìm là số — bỏ CAST khỏi nhánh phổ
		// biến (tìm theo tên), nơi nó vô hiệu hóa mọi index.
		if (/^\d+$/.test(term)) {
			orParts.push(ilike('CAST(u.staff_number AS VARCHAR(20))', '@search'));
		}
		baseClauses.push(`(${orParts.join(' OR ')})`);
	}
	if (is_active !== undefined) {
		baseClauses.push('u.is_active = @is_active');
		req.input('is_active', sql.Bit, is_active);
	}
	// Giới hạn khoa bắt buộc nằm trong baseClauses để MỌI câu (danh sách, tổng,
	// facet vai trò, facet khoa) đều giao với nó. Nếu chỉ dựa vào deptClause thì
	// facet khoa (cố ý bỏ deptClause) lộ số người khoa khác khớp search/vai trò.
	if (limitDepartment) {
		baseClauses.push('u.department_id = @limit_dept');
		req.input('limit_dept', sql.VarChar(20), limitDepartment);
	}

	const deptClause = inClause(req, 'u.department_id', 'dept', deptIds, sql.VarChar(20));
	const roleClause = inClause(req, 'u.role_id', 'rid', roleIds, sql.VarChar(6));

	const whereAll = [
		'WHERE',
		[...baseClauses, deptClause, roleClause].filter(Boolean).join(' AND '),
	].join(' ');
	// Đếm theo vai trò: bỏ qua bộ lọc vai trò (để hiện số lượng nếu chọn thêm vai trò khác)
	const whereForRoleFacet = [
		'WHERE',
		[...baseClauses, deptClause].filter(Boolean).join(' AND '),
	].join(' ');
	// Đếm theo khoa/phòng: bỏ qua bộ lọc khoa/phòng
	const whereForDeptFacet = [
		'WHERE',
		[...baseClauses, roleClause].filter(Boolean).join(' AND '),
	].join(' ');

	// Đo trên DB dev (1.860 users):
	// - limit=0 (dropdown chọn người): EXISTS dept_account_id quét lại departments cho
	//   từng dòng (7.176 reads) + COUNT(*) OVER() spool 4.006 reads ⇒ ~17ms. Dùng dạng
	//   JOIN và lấy total = số dòng ⇒ 98 reads, ~5ms.
	// - Có phân trang: EXISTS chỉ tính cho trang hiện tại nên giữ; COUNT(*) OVER()
	//   vẫn spool toàn bộ ⇒ đếm bằng câu riêng nhanh hơn (4,9 → 1,8ms; có tìm kiếm 3,7 → 3,5ms).
	const paged = Boolean(pg.fetchClause);
	const statements = [
		`
    SELECT u.id, u.username, u.staff_number, u.full_name, u.is_active, u.department_id,${
			lite
				? ''
				: `
           d.name AS department_name, u.email, u.role_id, r.name AS role_name, r.code AS role_code,
           u.can_sit_council, u.can_chair_council,
           u.password_changed_at, u.created_at, u.updated_at,`
		}
           ${boolExpr(`${paged ? isDeptAccountSql('u') : isDeptAccountJoinedSql('u')}`)} AS is_dept_account
    FROM users u
    LEFT JOIN departments d ON d.id = u.department_id
    LEFT JOIN roles r ON r.id = u.role_id
    ${paged ? '' : deptAccountJoinSql('u')}
    ${whereAll}
    ORDER BY CASE WHEN u.staff_number IS NULL THEN 1 ELSE 0 END, u.staff_number
    ${pg.fetchClause}`,
	];

	// JOIN departments/roles là LEFT JOIN theo khóa chính ⇒ không đổi số dòng, đếm trên users là đủ.
	if (paged) statements.push(`SELECT COUNT(*) AS total FROM users u ${whereAll}`);

	if (withMeta) {
		statements.push(
			`SELECT u.role_id, COUNT(*) AS count FROM users u ${whereForRoleFacet} GROUP BY u.role_id`,
			`SELECT u.department_id, COUNT(*) AS count FROM users u ${whereForDeptFacet}
       GROUP BY u.department_id`,
		);
	}

	const [rows, ...rest] = await queryAll(req, statements);
	const total = paged ? rest.shift()[0].total : rows.length;

	const out = {
		data: rows,
		pagination: { page: pg.page, limit: pg.limit, total },
	};

	if (withMeta) {
		const [roleCountRows, deptCountRows] = rest;
		// global_stats là số liệu toàn viện ⇒ không trả cho người bị giới hạn theo khoa.
		if (!limitDepartment) out.global_stats = await getGlobalStats(pool);
		out.role_counts = Object.fromEntries(
			roleCountRows.filter((r) => r.role_id).map((r) => [r.role_id, r.count]),
		);
		out.dept_counts = Object.fromEntries(
			deptCountRows.filter((r) => r.department_id).map((r) => [r.department_id, r.count]),
		);
	}

	return out;
};

const getById = async (id) => {
	const pool = await getPool();
	const result = await pool.request().input('id', sql.VarChar(20), id).query(`
      SELECT u.id, u.username, u.staff_number, u.full_name, u.email, u.is_active,
             u.department_id, d.name AS department_name,
             u.role_id, r.name AS role_name, r.code AS role_code,
             u.can_sit_council, u.can_chair_council,
             u.password_changed_at, u.created_at, u.updated_at
      FROM users u
      LEFT JOIN departments d ON d.id = u.department_id
      LEFT JOIN roles r ON r.id = u.role_id
      WHERE u.id = @id
    `);
	return result.recordset[0] || null;
};

const create = async (data, actorId) => {
	if (data.role_id) await assertNotTraineeRole(data.role_id);
	const pool = await getPool();
	// Không truyền mật khẩu ⇒ mật khẩu = tên đăng nhập (passwordPolicy.defaultPassword), trả về trong
	// temporary_password cho người tạo (bắt đổi ở lần đăng nhập đầu)
	const generated = data.password ? null : defaultPassword(data.username);
	const hashed = await hashPassword(data.password || generated);
	// require muộn: topicMemberService nạp nhiều service khác
	const { genUserIdInTx } = require('../topics/topicMemberService');
	const roleId = data.role_id || (await requireRoleId(ROLE.MEMBER));

	// Mã người dùng 'NV' + mã khoa + NNNN như các luồng cấp tài khoản khác (genUserId).
	// genUserId giữ khoá sinh mã tới khi commit ⇒ transaction ngắn: sinh mã → INSERT → commit.
	const { id: newId, personId } = await withTransaction(async (tx) => {
		const dept = data.department_id
			? (
					await new sql.Request(tx)
						.input('dept', sql.VarChar(20), data.department_id)
						.query('SELECT code FROM departments WHERE id = @dept')
				).recordset[0]
			: null;
		const id = await genUserIdInTx(tx, dept?.code || '');
		if (!id) throw new Error('Không sinh được mã nhân viên mới');
		await withActor(tx, actorId);
		await new sql.Request(tx)
			.input('new_id', sql.VarChar(20), id)
			.input('actor_id', sql.VarChar(20), actorId)
			.input('username', sql.VarChar(50), data.username)
			.input('password', sql.VarChar(255), hashed)
			.input(
				'staff_number',
				sql.Int,
				data.staff_number != null && data.staff_number !== ''
					? parseInt(String(data.staff_number), 10)
					: null,
			)
			.input('full_name', sql.NVarChar(200), data.full_name)
			.input('email', sql.VarChar(100), data.email?.trim() || null)
			.input('department_id', sql.VarChar(20), data.department_id || null)
			.input('role_id', sql.VarChar(20), roleId).query(`
      -- Mật khẩu do quản trị đặt ⇒ người dùng phải tự đổi ở lần đăng nhập đầu
      INSERT INTO users (id, username, password, staff_number, full_name, email, department_id, role_id, created_by,
                         must_change_password, temp_password_issued_at)
      VALUES (@new_id, @username, @password, @staff_number, @full_name, @email, @department_id, @role_id, @actor_id,
              'true', ${utcNowSql});
    `);
		return { id, personId: await personService.syncPersonInTx(tx, 'users', id, { actorId }) };
	}, pool);

	await personService.syncPersonIfMissing('users', newId, personId, { actorId });
	const user = await getById(newId);
	invalidateStatsCache();
	broadcast('update', { entity: 'user' });
	return generated ? { ...user, temporary_password: generated } : user;
};

const update = async (id, data, actorId) => {
	const pool = await getPool();
	if (data.role_id !== undefined) {
		const current = (
			await pool
				.request()
				.input('id', sql.VarChar(20), id)
				.query('SELECT role_id FROM users WHERE id = @id')
		).recordset[0];
		if (current?.role_id !== data.role_id)
			await assertNotTraineeRole(data.role_id, current?.role_id);
	}

	const sets = [];
	const req = actorRequest(actorId)
		.input('id', sql.VarChar(20), id)
		.input('actor_id', sql.VarChar(20), actorId);

	if (data.staff_number !== undefined) {
		sets.push('staff_number = @staff_number');
		req.input(
			'staff_number',
			sql.Int,
			data.staff_number != null && data.staff_number !== ''
				? parseInt(String(data.staff_number), 10)
				: null,
		);
	}
	if (data.full_name !== undefined) {
		sets.push('full_name = @full_name');
		req.input('full_name', sql.NVarChar(200), data.full_name);
	}
	if (data.email !== undefined) {
		sets.push('email = @email');
		// '' → NULL: unique index trên email chỉ bỏ qua NULL
		req.input('email', sql.VarChar(100), data.email?.trim() || null);
	}
	addSets(req, sets, data, {
		department_id: sql.VarChar(20),
		role_id: sql.VarChar(20),
	});
	if (data.is_active !== undefined) {
		sets.push('is_active = @is_active');
		req.input('is_active', sql.Bit, data.is_active);
		// L-08 (audit run-4): ghi lý do khóa để luồng cấp tài khoản thành viên đề tài
		// (topicMemberService.grantAccounts) chỉ mở lại khóa do job hết hạn ('expired').
		// Quản trị mở → NULL; quản trị khóa tay → 'admin' (không bao giờ được mở lại tự động).
		// Cùng quy tắc truthy với tham số Bit trong config/pgParams.js.
		const on = [true, 1, '1', 'true'].includes(data.is_active);
		sets.push('deactivated_reason = @deactivated_reason');
		req.input('deactivated_reason', sql.VarChar(20), on ? null : 'admin');
	}
	addSets(req, sets, data, {
		can_sit_council: sql.Bit,
		can_chair_council: sql.Bit,
	});

	if (!sets.length) return getById(id);

	sets.push(`updated_at = ${nowSql}`, 'updated_by = @actor_id');
	await req.query(`UPDATE users SET ${sets.join(', ')} WHERE id = @id`);
	// Vai trò / khoa / trạng thái mới phải có hiệu lực ngay với phiên đang mở
	// (middlewares/auth.js đọc các field này qua userStatusCache, không tin JWT).
	userStatusCache.clear(id);
	await personService.syncPerson('users', id, { actorId });
	const user = await getById(id);
	invalidateStatsCache();
	broadcast('update', { entity: 'user' });
	return user;
};

const remove = async (id, actorId) => {
	const pool = await getPool();

	// Nhiều FK trỏ tới users.id KHÔNG có ON DELETE CASCADE (đề tài/hội đồng/đợt/tệp
	// do user tạo, ghế hội đồng, tài khoản liên hệ khoa...). Không thể xóa cứng mà
	// giữ được lịch sử → chặn và yêu cầu vô hiệu hóa tài khoản (is_active = false).
	const check = await pool.request().input('id', sql.VarChar(20), id).query(`
		SELECT
			(SELECT COUNT(*) FROM topics WHERE created_by = @id) AS topics_created,
			(SELECT COUNT(*) FROM councils WHERE created_by = @id) AS councils_created,
			(SELECT COUNT(*) FROM research_rounds WHERE created_by = @id) AS rounds_created,
			(SELECT COUNT(*) FROM file_batches WHERE created_by = @id)
			  + (SELECT COUNT(*) FROM files WHERE created_by = @id) AS files_created,
			(SELECT COUNT(*) FROM topic_progress WHERE created_by = @id) AS progress_created,
			(SELECT COUNT(*) FROM council_topic_results WHERE decided_by = @id) AS results_decided,
			(SELECT COUNT(*) FROM council_members WHERE user_id = @id)
			  + (SELECT COUNT(*) FROM council_progress_reviews WHERE user_id = @id)
			  + (SELECT COUNT(*) FROM council_seat_substitutes WHERE user_id = @id) AS council_seats,
			(SELECT COUNT(*) FROM departments WHERE dept_account_id = @id) AS dept_accounts,
			(SELECT COUNT(*) FROM cme_records WHERE user_id = @id) AS cme_records,
			(SELECT COUNT(*) FROM seminar_participants WHERE user_id = @id) AS seminar_participations,
			(SELECT COUNT(*) FROM survey_responses WHERE respondent_user_id = @id) AS survey_responses
	`);
	const c = check.recordset[0];
	const blockers = [];
	if (c.topics_created) blockers.push(`${c.topics_created} đề tài`);
	if (c.councils_created) blockers.push(`${c.councils_created} hội đồng`);
	if (c.rounds_created) blockers.push(`${c.rounds_created} đợt nghiên cứu`);
	if (c.files_created) blockers.push(`${c.files_created} tệp đính kèm`);
	if (c.progress_created) blockers.push(`${c.progress_created} bản ghi tiến độ`);
	if (c.results_decided) blockers.push(`${c.results_decided} kết luận hội đồng`);
	if (c.council_seats) blockers.push(`${c.council_seats} lượt tham gia hội đồng`);
	if (c.dept_accounts) blockers.push(`${c.dept_accounts} khoa (tài khoản liên hệ)`);
	if (c.cme_records) blockers.push(`${c.cme_records} bản ghi CME`);
	if (c.seminar_participations) blockers.push(`${c.seminar_participations} lượt tham dự hội thảo`);
	if (c.survey_responses) blockers.push(`${c.survey_responses} phiếu khảo sát`);

	if (blockers.length) {
		throw httpError(
			409,
			`Không thể xóa tài khoản vì còn liên kết: ${blockers.join(', ')}. Hãy vô hiệu hóa tài khoản (ngừng hoạt động) thay vì xóa.`,
		);
	}

	// Lấy trước khi xóa — sau khi xóa thì dọn person (bảng persons không có FK tới users)
	const personId = await personService.personIdOf('users', id);
	await withActorTransaction(actorId, (tx) =>
		queryBatch(
			tx.request().input('id', sql.VarChar(20), id).input('actor_id', sql.VarChar(20), actorId),
			[
				`UPDATE topic_members SET user_id = NULL, account_granted = 'false', account_granted_at = NULL WHERE user_id = @id`,
				`UPDATE trainees SET user_id = NULL, account_granted = 'false', account_granted_at = NULL WHERE user_id = @id`,
				`UPDATE trainees SET staff_user_id = NULL WHERE staff_user_id = @id`,
				`UPDATE round_deadlines SET created_by = @actor_id WHERE created_by = @id`,
				`UPDATE departments SET head_user_id = NULL WHERE head_user_id = @id`,
				`UPDATE lecturers SET user_id = NULL WHERE user_id = @id`,
				`DELETE FROM users WHERE id = @id`,
			],
		),
	);
	await personService.releasePerson('users', id, personId, { actorId });
	userStatusCache.clear(id);
	invalidateStatsCache();
	broadcast('update', { entity: 'user' });
};

// Reset mật khẩu bởi người quản lý: thu hồi toàn bộ phiên của tài khoản đích
// (refresh token + token_version) — người đang giữ phiên cũ (có thể chính là
// kẻ đã chiếm tài khoản) bị đăng xuất ngay, phải đăng nhập bằng mật khẩu mới.
// Không truyền newPassword ⇒ mật khẩu = tên đăng nhập. Trả về
// { temporary_password } (chỉ khi tự sinh) để hiển thị cho quản trị.
// Mật khẩu này đã qua tay người khác nên luôn bắt đổi ở lần đăng nhập tới.
const resetPassword = async (id, newPassword, actorId, ip = null) => {
	const pool = await getPool();
	let generated = null;
	if (!newPassword) {
		const found = await pool
			.request()
			.input('id', sql.VarChar(20), id)
			.query('SELECT username FROM users WHERE id=@id');
		const username = found.recordset[0]?.username;
		if (!username) {
			throw httpError(404, 'Không tìm thấy người dùng');
		}
		generated = defaultPassword(username);
	}
	const hashed = await hashPassword(newPassword || generated);
	await withActorTransaction(actorId, (tx) =>
		queryBatch(
			tx
				.request()
				.input('id', sql.VarChar(20), id)
				.input('password', sql.VarChar(255), hashed)
				.input('actor_id', sql.VarChar(20), actorId),
			[
				`UPDATE users SET password=@password, password_changed_at=${nowSql}, must_change_password = 'true',
			   temp_password_issued_at=${utcNowSql}, updated_at=${nowSql}, updated_by=@actor_id WHERE id=@id`,
				`DELETE FROM refresh_tokens WHERE user_id=@id`,
			],
		),
	);
	// Thu hồi ngay cả access token đang lưu hành (không chờ hết hạn 8h)
	await bumpTokenVersion(id, pool);
	await securityEvents.log({
		eventType: 'password_reset_by_admin',
		actorId,
		targetType: 'user',
		targetId: id,
		ip,
	});
	invalidateStatsCache();
	broadcast('update', { entity: 'user' });
	return generated ? { temporary_password: generated } : null;
};

const searchForMember = async ({ q, department_id, limit = 10 }) => {
	const pool = await getPool();
	const req = await inputRoleId(
		pool.request().input('limit', sql.Int, Number(limit)),
		'trainee_role',
		ROLE.TRAINEE,
	);
	let where = `WHERE u.is_active = 'true' AND ${notTraineeSql('u')}`;

	if (q && q.trim()) {
		const term = q.trim();
		// Tham số đúng kiểu cột (username varchar / full_name nvarchar) để không
		// ép kiểu cả cột; chỉ CAST staff_number khi chuỗi tìm là số.
		const orParts = [likeCi('u.username', '@search'), ilike('u.full_name', '@search_n')];
		req.input('search', sql.VarChar(120), `%${term}%`);
		req.input('search_n', sql.NVarChar(220), `%${term}%`);
		if (/^\d+$/.test(term)) {
			orParts.push(ilike('CAST(u.staff_number AS VARCHAR(20))', '@search'));
		}
		where += ` AND (${orParts.join(' OR ')})`;
	}
	if (department_id) {
		where += ' AND u.department_id = @dept';
		req.input('dept', sql.VarChar(20), department_id);
	}

	const result = await req.query(`
    SELECT u.id, u.full_name, u.username, u.staff_number, u.email, u.department_id
    FROM users u
    ${where}
    ORDER BY u.full_name OFFSET 0 ROWS FETCH NEXT @limit ROWS ONLY
  `);

	// Mọi tài khoản đăng nhập đều gọi được (chọn người khi thêm thành viên) ⇒ không
	// trả email thật, kẻo lặp từ khóa là gom được danh bạ email cả viện. Chỉ trả bản
	// che để nhận ra người; email thật được backend tự điền từ tài khoản khi lưu
	// thành viên (topicMemberService.emailFromStaffAccount).
	return {
		data: result.recordset.map(({ email, ...u }) => ({ ...u, email_masked: maskEmail(email) })),
		pagination: {
			page: 1,
			limit: Number(limit),
			total: result.recordset.length,
		},
	};
};

// Tạo nhân viên mới từ file nhập (vd ghi nhận CME có Mã NV chưa có trong hệ thống).
// Cùng quy ước với cấp tài khoản thành viên đề tài (topicMemberService): mã
// 'NV' + mã khoa + NNNN, username = chữ cái đầu họ tên + "_" + MNV, vai trò Thành viên.
// Bắt buộc có họ tên (tên đăng nhập sinh từ họ tên).
// Mật khẩu = tên đăng nhập, bắt đổi ở lần đăng nhập đầu.
// Caller tự kiểm tra quyền users:create. Trả { id, username, temporary_password }.
// opts.inTransaction(tx, userId): ghi thêm dữ liệu của người mới trong CÙNG giao dịch tạo tài
// khoản (vd. nhập CME ghi các hoạt động của người đó) — hàm ném lỗi thì tài khoản cũng không
// được tạo. Giá trị trả về nằm ở `extra`.
const createStaffAccount = async (
	{ full_name, staff_number, department_id, department_code },
	actorId,
	{ inTransaction = undefined } = {},
) => {
	full_name = String(full_name || '').trim();
	if (!full_name) throw httpError(400, 'Vui lòng nhập họ và tên');
	// require muộn: topicMemberService nạp nhiều service khác, chỉ cần ở luồng này
	const {
		buildMemberUsername,
		ensureUniqueUsername,
		genUserIdInTx,
	} = require('../topics/topicMemberService');
	const pool = await getPool();
	const roleId = await requireRoleId(ROLE.MEMBER);

	const { userId, username, tempPassword, extra, personId } = await withTransaction(async (tx) => {
		await withActor(tx, actorId);
		const userId = await genUserIdInTx(tx, department_code || '');
		if (!userId) throw new Error('Không sinh được mã nhân viên mới');
		const username = await ensureUniqueUsername(
			tx,
			buildMemberUsername(full_name, staff_number),
			userId,
		);
		const tempPassword = defaultPassword(username);
		const passwordHash = await hashPassword(tempPassword);
		await new sql.Request(tx)
			.input('uid', sql.VarChar(20), userId)
			.input('username', sql.VarChar(100), username)
			.input('password', sql.VarChar(255), passwordHash)
			.input('full_name', sql.NVarChar(255), full_name)
			.input('staff_number', sql.Int, staff_number)
			.input('department_id', sql.VarChar(20), department_id)
			.input('role_id', sql.VarChar(20), roleId)
			.input('actor_id', sql.VarChar(20), actorId).query(`
        INSERT INTO users (id, username, password, full_name, staff_number, department_id, role_id, created_by,
                           must_change_password, temp_password_issued_at)
        VALUES (@uid, @username, @password, @full_name, @staff_number, @department_id, @role_id, @actor_id,
                'true', ${utcNowSql})
      `);
		const extra = inTransaction ? await inTransaction(tx, userId) : undefined;
		const personId = await personService.syncPersonInTx(tx, 'users', userId, { actorId });
		return { userId, username, tempPassword, extra, personId };
	}, pool);

	await personService.syncPersonIfMissing('users', userId, personId, { actorId });
	invalidateStatsCache();
	broadcast('update', { entity: 'user' });
	return { id: userId, username, temporary_password: tempPassword, extra };
};

module.exports = {
	getAll,
	getById,
	create,
	update,
	remove,
	resetPassword,
	searchForMember,
	createStaffAccount,
};
