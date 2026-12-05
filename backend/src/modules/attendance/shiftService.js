const {
	getPool,
	sql,
	withTransaction,
	boolExpr,
	jsonValues,
	utcNowSql,
	crossApply,
	updateReturning,
	insertReturning,
} = require('../../config/db');
const { broadcast } = require('../events/eventService');
const {
	validateShift,
	normalizePatternDays,
	periodOn,
	DATE_RE,
} = require('../../utils/attendanceShift');
const { httpError } = require('../../utils/httpError');
const { scopeOf } = require('../../permissions/authz');
const { todayKeyVN, dateKey } = require('../../utils/vnDate');
const {
	SHIFT_MODES,
	usesShifts,
	courseModeSql,
	coursePatternSql,
	modeInSql,
} = require('../../utils/attendanceMode');
const attendanceMethods = require('../../utils/attendanceMethods');

// Ca, mẫu ca tuần, phân ca theo ngày (2026-10-30_attendance_shifts.sql) cho điểm danh
// HỌC VIÊN theo khóa đào tạo (2026-11-30_trainee_attendance.sql): mẫu ca tuần gán theo
// khóa (courses.shift_pattern_id), phân ca theo ngày gán cho tài khoản học viên.
// Logic chọn ca khi điểm danh ở utils/attendanceShift.js.

const changed = () => broadcast('update', { entity: 'work_shifts' });

const parsePattern = (row) => row && { ...row, days: normalizePatternDays(JSON.parse(row.days)) };

// Phạm vi khoa của lượt cấp staff_attendance:<action> (permissions/scopes.js):
// undefined = toàn viện; còn lại = mã khoa duy nhất được thấy/sửa (null khi
// người thao tác chưa thuộc khoa nào ⇒ không ai). Khoa của học viên = trainees.department_id.
const deptLimit = (actor, action) =>
	scopeOf(actor, 'staff_attendance', action) === 'department'
		? (actor.department_id ?? null)
		: undefined;

// ─── Ca làm ──────────────────────────────────────────────────────────────────
const listShifts = async () => {
	const pool = await getPool();
	return (
		await pool
			.request()
			.query('SELECT * FROM work_shifts ORDER BY is_active DESC, start_time, name')
	).recordset;
};

const shiftInput = (b) => ({
	name: String(b.name ?? '').trim(),
	code: String(b.code ?? '').trim(),
	color: b.color ? String(b.color).slice(0, 20) : null,
	start_time: b.start_time,
	end_time: b.end_time,
	checkin_before_min: Number(b.checkin_before_min),
	checkout_after_min: Number(b.checkout_after_min),
	grace_min: Number(b.grace_min),
	is_active: b.is_active !== false,
});

const saveShift = async (id, body, actorId = null) => {
	const s = shiftInput(body);
	const invalid = validateShift(s);
	if (invalid) throw httpError(400, invalid);
	const pool = await getPool();
	const dup = (
		await pool
			.request()
			.input('code', sql.NVarChar(10), s.code)
			.input('id', sql.Int, id ?? 0)
			.query('SELECT name FROM work_shifts WHERE code = @code AND id <> @id')
	).recordset[0];
	if (dup) throw httpError(409, `Ký hiệu "${s.code}" đã dùng cho ca "${dup.name}"`);
	const req = pool
		.request()
		.input('name', sql.NVarChar(100), s.name)
		.input('code', sql.NVarChar(10), s.code)
		.input('color', sql.VarChar(20), s.color)
		.input('start_time', sql.Char(5), s.start_time)
		.input('end_time', sql.Char(5), s.end_time)
		.input('before', sql.Int, s.checkin_before_min)
		.input('after', sql.Int, s.checkout_after_min)
		.input('grace', sql.Int, s.grace_min)
		.input('active', sql.Bit, s.is_active)
		.input('actor', sql.VarChar(20), actorId);
	const row = id
		? (
				await req.input('id', sql.Int, id).query(
					updateReturning(
						`UPDATE work_shifts SET name = @name, code = @code, color = @color, start_time = @start_time,
            end_time = @end_time, checkin_before_min = @before, checkout_after_min = @after, grace_min = @grace,
            is_active = @active, updated_by = @actor, updated_at = ${utcNowSql}`,
						'id = @id',
						'new.*',
					),
				)
			).recordset[0]
		: (
				await req.query(
					insertReturning(
						'INSERT INTO work_shifts (name, code, color, start_time, end_time, checkin_before_min, checkout_after_min, grace_min, is_active, created_by, updated_by)',
						'VALUES (@name, @code, @color, @start_time, @end_time, @before, @after, @grace, @active, @actor, @actor)',
						'new.*',
					),
				)
			).recordset[0];
	if (!row) throw httpError(404, 'Không tìm thấy ca');
	changed();
	return row;
};

// Ca đã dùng trong mẫu tuần / bảng phân ca thì không xóa được (bảng điểm danh lưu bản chụp giờ ca nên không ảnh hưởng)
const removeShift = async (id) => {
	const pool = await getPool();
	const inPattern = (
		await pool.request().query('SELECT name, days FROM shift_patterns')
	).recordset.find((p) =>
		Object.values(normalizePatternDays(JSON.parse(p.days))).some((ids) => ids.includes(id)),
	);
	if (inPattern)
		throw httpError(
			409,
			`Ca đang dùng trong mẫu "${inPattern.name}" — bỏ khỏi mẫu trước, hoặc chuyển ca sang "Ngừng dùng"`,
		);
	const used = (
		await pool
			.request()
			.input('id', sql.Int, id)
			.query('SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM shift_assignments WHERE shift_id = @id)')
	).recordset[0];
	if (used)
		throw httpError(
			409,
			'Ca đã được xếp trong bảng phân ca — chuyển ca sang "Ngừng dùng" thay vì xóa',
		);
	const { rowsAffected } = await pool
		.request()
		.input('id', sql.Int, id)
		.query('DELETE FROM work_shifts WHERE id = @id');
	if (!rowsAffected[0]) throw httpError(404, 'Không tìm thấy ca');
	changed();
};

// ─── Mẫu ca tuần ─────────────────────────────────────────────────────────────
const listPatterns = async () => {
	const pool = await getPool();
	const rows = (
		await pool.request().query(`
      SELECT p.*, (SELECT COUNT(*) FROM courses c WHERE c.shift_pattern_id = p.id AND c.status <> 'cancelled') AS course_count,
             (SELECT STRING_AGG(tt.name, ', ' ORDER BY tt.name) FROM training_types tt WHERE tt.shift_pattern_id = p.id) AS training_type_names
      FROM shift_patterns p
      ORDER BY p.is_default DESC, p.name
    `)
	).recordset;
	return rows.map(parsePattern);
};

const savePattern = async (id, { name, days, is_default }) => {
	if (!String(name ?? '').trim()) throw httpError(400, 'Vui lòng nhập tên mẫu ca');
	const norm = normalizePatternDays(days);
	const ids = [...new Set(Object.values(norm).flat())];
	if (ids.length) {
		const pool = await getPool();
		const found = (
			await pool
				.request()
				.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
				.query(`SELECT id FROM work_shifts WHERE id IN ${jsonValues('@ids', { type: 'INT' })}`)
		).recordset.length;
		if (found !== ids.length) throw httpError(400, 'Mẫu có ca không tồn tại');
	}
	const row = await withTransaction(async (tx) => {
		// Bỏ mặc định cũ trước (UNIQUE index lọc is_default = true)
		if (is_default)
			await new sql.Request(tx)
				.input('id', sql.Int, id ?? 0)
				.query(
					"UPDATE shift_patterns SET is_default = 'false' WHERE is_default = 'true' AND id <> @id",
				);
		const req = new sql.Request(tx)
			.input('name', sql.NVarChar(100), String(name).trim())
			.input('days', sql.NVarChar(sql.MAX), JSON.stringify(norm))
			.input('is_default', sql.Bit, !!is_default);
		const saved = id
			? (
					await req
						.input('id', sql.Int, id)
						.query(
							updateReturning(
								`UPDATE shift_patterns SET name = @name, days = @days, is_default = @is_default, updated_at = ${utcNowSql}`,
								'id = @id',
								'new.*',
							),
						)
				).recordset[0]
			: (
					await req.query(
						insertReturning(
							'INSERT INTO shift_patterns (name, days, is_default)',
							'VALUES (@name, @days, @is_default)',
							'new.*',
						),
					)
				).recordset[0];
		// Ném TRONG transaction: mẫu vừa bị người khác xóa thì rollback cả lệnh bỏ cờ mặc định
		// của mẫu khác ở trên (trước đây 404 nhưng mẫu mặc định cũ đã mất cờ)
		if (!saved) throw httpError(404, 'Không tìm thấy mẫu ca');
		return saved;
	});
	changed();
	return parsePattern(row);
};

// Khóa đang dùng mẫu này tự về mẫu mặc định (FK courses không cascade — gỡ trước khi xóa)
const removePattern = async (id) => {
	const deleted = await withTransaction(async (tx) => {
		await new sql.Request(tx)
			.input('id', sql.Int, id)
			.query('UPDATE courses SET shift_pattern_id = NULL WHERE shift_pattern_id = @id');
		return (
			await new sql.Request(tx)
				.input('id', sql.Int, id)
				.query('DELETE FROM shift_patterns WHERE id = @id')
		).rowsAffected[0];
	});
	if (!deleted) throw httpError(404, 'Không tìm thấy mẫu ca');
	changed();
};

// Khóa học chưa hủy (chọn khóa áp dụng mẫu ca); ended = đã qua ngày kết thúc.
// type_shift_pattern_id = mẫu của loại hình (khóa chưa gán mẫu riêng thì dùng mẫu này);
// attendance_mode = kiểu chấm công thực tế của khóa (utils/attendanceMode).
const listCourses = async () => {
	const pool = await getPool();
	return (
		await pool.request().input('today', sql.Date, todayKeyVN()).query(`
      SELECT c.id, c.name, c.start_date, c.end_date, c.is_rolling, c.shift_pattern_id,
             tt.name AS training_type_name, tt.shift_pattern_id AS type_shift_pattern_id,
             ${courseModeSql('c')} AS attendance_mode,
             ${boolExpr(`c.is_rolling = 'false' AND c.end_date < @today`)} AS ended,
             (SELECT COUNT(*) FROM course_enrollments e WHERE e.course_id = c.id AND e.status = 'approved') AS trainee_count
      FROM courses c
      LEFT JOIN training_types tt ON tt.id = c.training_type_id
      WHERE c.status <> 'cancelled'
      ORDER BY ended, c.start_date DESC, c.name
    `)
	).recordset.map((c) => ({
		...c,
		start_date: dateKey(c.start_date),
		end_date: dateKey(c.end_date),
	}));
};

// Đặt đúng danh sách khóa dùng mẫu `id`: khóa trong course_ids chuyển sang mẫu này,
// khóa đang ở mẫu này mà không có trong danh sách → về mẫu mặc định.
const setPatternCourses = async (id, courseIds) => {
	const pool = await getPool();
	const exists = (
		await pool
			.request()
			.input('id', sql.Int, id)
			.query('SELECT 1 AS x FROM shift_patterns WHERE id = @id')
	).recordset[0];
	if (!exists) throw httpError(404, 'Không tìm thấy mẫu ca');
	const idsJson = JSON.stringify([...new Set(courseIds.map(String))]);
	// 2 câu riêng trong 1 transaction (PG không ghép nhiều câu có tham số)
	await withTransaction(async (tx) => {
		const req = () =>
			new sql.Request(tx).input('id', sql.Int, id).input('ids', sql.NVarChar(sql.MAX), idsJson);
		await req().query(
			`UPDATE courses SET shift_pattern_id = NULL WHERE shift_pattern_id = @id AND id NOT IN ${jsonValues('@ids')}`,
		);
		await req().query(
			`UPDATE courses SET shift_pattern_id = @id WHERE id IN ${jsonValues('@ids')}`,
		);
	});
	changed();
};

// ─── Học viên theo khóa ──────────────────────────────────────────────────────
// Lượt học trong [from, to] của học viên có tài khoản: ghi danh 'approved', khóa chưa hủy.
// Thời gian học = thời gian riêng của lượt ghi danh (khóa mở liên tục) hoặc của khóa;
// khóa thường chưa có ngày bắt đầu thì chưa tính. Ngày NULL = không giới hạn phía đó.
// Chỉ khóa có kiểu chấm công thuộc `modes` (utils/attendanceMode — mặc định: có chấm theo ca).
// shift_pattern_id = mẫu ca của khóa, chưa có thì của loại hình đào tạo.
//   → [{ user_id, trainee_id, full_name, department_id, department_name,
//        course_id, course_name, training_type_id, training_type_name, attendance_mode,
//        shift_pattern_id, start_date, end_date }]
// method: chỉ khóa có loại hình cho phép phương thức điểm danh này (utils/attendanceMethods).
// attendance_methods = giá trị cột của loại hình (NULL = mọi phương thức đang bật trên hệ thống).
/** @param {{ from: unknown, to: unknown, userId?: unknown, departmentId?: unknown, modes?: string[], method?: string }} opts */
const traineePeriods = async ({ from, to, userId, departmentId, modes = SHIFT_MODES, method }) => {
	const pool = await getPool();
	const req = pool.request().input('from', sql.Date, from).input('to', sql.Date, to);
	const where = [modeInSql('c', modes)];
	if (method) where.push(attendanceMethods.courseAllowsSql('c', method));
	if (userId) {
		req.input('user_id', sql.VarChar(20), userId);
		where.push('t.user_id = @user_id');
	}
	if (departmentId) {
		req.input('dept', sql.VarChar(20), String(departmentId));
		where.push('t.department_id = @dept');
	}
	const rows = (
		await req.query(`
      SELECT t.user_id, t.id AS trainee_id, t.full_name, t.department_id, d.name AS department_name,
             c.id AS course_id, c.name AS course_name, c.training_type_id, tt.name AS training_type_name,
             tt.attendance_methods,
             ${courseModeSql('c')} AS attendance_mode, ${coursePatternSql('c')} AS shift_pattern_id,
             p.start_date, p.end_date
      FROM course_enrollments e
      JOIN courses c ON c.id = e.course_id
      JOIN trainees t ON t.id = e.trainee_id
      JOIN users u ON u.id = t.user_id AND u.is_active = 'true'
      LEFT JOIN departments d ON d.id = t.department_id
      LEFT JOIN training_types tt ON tt.id = c.training_type_id
      ${crossApply(
				`SELECT COALESCE(e.start_date, c.start_date) AS start_date,
                          COALESCE(e.end_date, c.end_date) AS end_date`,
				'p',
			)}
      WHERE e.status = 'approved' AND c.status <> 'cancelled'
        AND t.is_active = 'true' AND t.hidden_at IS NULL
        AND (p.start_date IS NOT NULL OR c.is_rolling = 'true')
        AND (p.start_date IS NULL OR p.start_date <= @to)
        AND (p.end_date IS NULL OR p.end_date >= @from)
        ${where.map((w) => `AND ${w}`).join(' ')}
      ORDER BY t.full_name, p.start_date DESC
    `)
	).recordset;
	return rows.map((r) => ({
		...r,
		start_date: dateKey(r.start_date),
		end_date: dateKey(r.end_date),
	}));
};

// Gom lượt học theo tài khoản học viên → [{ id: user_id, trainee_id, full_name, …, periods }]
const groupByTrainee = (periods) => {
	const map = new Map();
	for (const p of periods) {
		if (!map.has(p.user_id))
			map.set(p.user_id, {
				id: p.user_id,
				trainee_id: p.trainee_id,
				full_name: p.full_name,
				department_id: p.department_id,
				department_name: p.department_name,
				periods: [],
			});
		map.get(p.user_id).periods.push({
			course_id: p.course_id,
			course_name: p.course_name,
			training_type_id: p.training_type_id,
			training_type_name: p.training_type_name,
			attendance_mode: p.attendance_mode,
			shift_pattern_id: p.shift_pattern_id,
			start_date: p.start_date,
			end_date: p.end_date,
		});
	}
	return [...map.values()];
};

// (dateKey) → { course_id, course_name, attendance_mode, pattern } | null: khóa đang học ngày đó
// + mẫu ca tuần (của khóa → của loại hình → mẫu mặc định; không có nữa → null = điểm danh tự do).
// Khóa không chấm theo ca (chỉ theo buổi học) ⇒ pattern null.
const courseResolver = (periods, patterns) => {
	const byId = new Map(patterns.map((p) => [p.id, p]));
	const fallback = patterns.find((p) => p.is_default) ?? null;
	return (date) => {
		const p = periodOn(periods, date);
		if (!p) return null;
		return {
			course_id: p.course_id,
			course_name: p.course_name,
			training_type_name: p.training_type_name ?? null,
			attendance_methods: p.attendance_methods ?? null,
			attendance_mode: p.attendance_mode,
			pattern: usesShifts(p.attendance_mode)
				? (p.shift_pattern_id && byId.get(p.shift_pattern_id)) || fallback
				: null,
		};
	};
};

// ─── Phân ca theo ngày ───────────────────────────────────────────────────────
// Dữ liệu cho lưới phân ca: học viên đang học trong khoảng ngày (kèm các lượt học) + phân ca;
// client tự ghép với mẫu ca tuần của khóa. Phân ca phạm vi khoa: chỉ học viên cùng khoa.
const getRoster = async ({ from, to }, actor) => {
	const limit = deptLimit(actor, 'roster');
	if (limit === null) return { users: [], assignments: [] };
	const pool = await getPool();
	const users = groupByTrainee(await traineePeriods({ from, to, departmentId: limit }));
	const assignments = (
		await pool
			.request()
			.input('from', sql.Date, from)
			.input('to', sql.Date, to)
			.query(
				'SELECT user_id, work_date, shift_id FROM shift_assignments WHERE work_date BETWEEN @from AND @to',
			)
	).recordset;
	const ids = new Set(users.map((u) => u.id));
	return {
		users,
		assignments: assignments
			.filter((a) => ids.has(a.user_id))
			.map((a) => ({ ...a, work_date: dateKey(a.work_date) })),
	};
};

const MAX_CELLS = 20000;

// Chỉ phân ca cho tài khoản học viên; phạm vi khoa: học viên phải cùng khoa với người thao tác.
const assertTrainees = async (userIds, limit) => {
	if (limit === null) throw httpError(403, 'Chỉ được phân ca cho học viên thuộc khoa của bạn');
	const req = (await getPool())
		.request()
		.input('users', sql.NVarChar(sql.MAX), JSON.stringify(userIds));
	if (limit !== undefined) req.input('dept', sql.VarChar(20), String(limit));
	const outside = (
		await req.query(`
      SELECT j.value AS id FROM ${jsonValues('@users')} j
      WHERE NOT EXISTS (SELECT 1 FROM trainees t WHERE t.user_id = j.value${limit !== undefined ? ' AND t.department_id = @dept' : ''})
    `)
	).recordset;
	if (!outside.length) return;
	if (limit === undefined) throw httpError(400, 'Chỉ phân ca được cho tài khoản học viên');
	throw httpError(403, 'Chỉ được phân ca cho học viên thuộc khoa của bạn');
};

// Đặt ô phân ca cho mọi cặp (học viên × ngày):
//   mode 'shifts'  → đúng các ca shift_ids   mode 'off' → nghỉ   mode 'pattern' → bỏ phân ca, theo mẫu tuần của khóa
const setRoster = async ({ user_ids, dates, mode, shift_ids = [] }, actor) => {
	const users = [...new Set(user_ids.map(String))];
	const days = [...new Set(dates)];
	if (!users.length || !days.length) throw httpError(400, 'Chọn ít nhất 1 học viên và 1 ngày');
	if (days.some((d) => !DATE_RE.test(d))) throw httpError(400, 'Ngày không hợp lệ');
	if (users.length * days.length > MAX_CELLS) throw httpError(400, `Tối đa ${MAX_CELLS} ô mỗi lần`);
	const shifts =
		mode === 'shifts' ? [...new Set(shift_ids.map(Number))] : mode === 'off' ? [null] : [];
	if (mode === 'shifts' && !shifts.length) throw httpError(400, 'Chọn ít nhất 1 ca');
	await assertTrainees(users, deptLimit(actor, 'roster'));
	await withTransaction(async (tx) => {
		const req = () =>
			new sql.Request(tx)
				.input('users', sql.NVarChar(sql.MAX), JSON.stringify(users))
				.input('dates', sql.NVarChar(sql.MAX), JSON.stringify(days));
		await req().query(`
      DELETE FROM shift_assignments
      WHERE user_id IN ${jsonValues('@users')} AND work_date IN ${jsonValues('@dates', { type: 'DATE' })}
    `);
		if (!shifts.length) return;
		const shiftIds = shifts.filter((s) => s != null);
		if (shiftIds.length) {
			const found = (
				await new sql.Request(tx)
					.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(shiftIds))
					.query(
						`SELECT id FROM work_shifts WHERE is_active = 'true' AND id IN ${jsonValues('@ids', { type: 'INT' })}`,
					)
			).recordset.length;
			if (found !== shiftIds.length) throw httpError(400, 'Có ca không tồn tại hoặc đã ngừng dùng');
		}
		await req()
			.input('shifts', sql.NVarChar(sql.MAX), JSON.stringify(shifts))
			.input('actor', sql.VarChar(20), actor.id).query(`
        INSERT INTO shift_assignments (user_id, work_date, shift_id, updated_by)
        SELECT u.id, d.value, s.value, @actor
        FROM users u
        CROSS JOIN ${jsonValues('@dates', { type: 'DATE' })} d
        CROSS JOIN ${jsonValues('@shifts', { type: 'INT' })} s
        WHERE u.id IN ${jsonValues('@users')}
      `);
	});
	broadcast('update', { entity: 'shift_assignments' });
	return { cells: users.length * days.length };
};

// ─── Dùng khi điểm danh ──────────────────────────────────────────────────────
// Ca ngừng dùng không còn hiệu lực ở mẫu tuần lẫn bảng phân ca
const shiftsMap = async () =>
	new Map((await listShifts()).filter((s) => s.is_active).map((s) => [s.id, s]));

const assignmentsForUser = async (userId, from, to) => {
	const pool = await getPool();
	return (
		await pool
			.request()
			.input('user_id', sql.VarChar(20), userId)
			.input('from', sql.Date, from)
			.input('to', sql.Date, to)
			.query(
				'SELECT work_date, shift_id FROM shift_assignments WHERE user_id = @user_id AND work_date BETWEEN @from AND @to',
			)
	).recordset.map((a) => ({ ...a, work_date: dateKey(a.work_date) }));
};

// Lịch ca trong 1 ngày (bảng điểm danh) của học viên cả viện hoặc 1 khoa: khóa đang học +
// mẫu ca tuần của khóa + phân ca ngày đó
const planForDate = async (date, departmentId) => {
	const pool = await getPool();
	const [periods, patterns, assignments, shifts] = await Promise.all([
		traineePeriods({ from: date, to: date, departmentId }),
		listPatterns(),
		pool
			.request()
			.input('date', sql.Date, date)
			.query('SELECT user_id, work_date, shift_id FROM shift_assignments WHERE work_date = @date'),
		shiftsMap(),
	]);
	return {
		trainees: groupByTrainee(periods),
		patterns,
		assignments: assignments.recordset.map((a) => ({ ...a, work_date: dateKey(a.work_date) })),
		shifts,
	};
};

module.exports = {
	deptLimit,
	listShifts,
	saveShift,
	removeShift,
	listPatterns,
	savePattern,
	removePattern,
	listCourses,
	setPatternCourses,
	traineePeriods,
	courseResolver,
	getRoster,
	setRoster,
	shiftsMap,
	assignmentsForUser,
	planForDate,
};
