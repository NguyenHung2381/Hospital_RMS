const {
	getPool,
	sql,
	withTransaction,
	lockResource,
	boolExpr,
	jsonValues,
	utcNowSql,
	crossApply,
	updateReturning,
	insertReturning,
} = require('../../config/db');
const { broadcast } = require('../events/eventService');
const { validateShift, normalizePatternDays, periodOn } = require('../../utils/attendanceShift');
const { httpError } = require('../../utils/httpError');
const { scopeOf } = require('../../permissions/authz');
const { todayKeyVN, dateKey } = require('../../utils/vnDate');
const { courseModeSql, coursePatternSql, usesShiftsSql } = require('../../utils/attendanceMode');
const attendanceMethods = require('../../utils/attendanceMethods');
const { getDutyRule, saveDutyRule } = require('../../utils/dutySettings');
const { TRAINEE_ACCOUNT_SQL, TRAINEE_OF_USER_SQL } = require('../training/trainees/traineeOfUser');
const { ACTIVE_ENROLLMENT_SQL } = require('../training/courses/activeEnrollment');
const { APPLIES_SQL, CLASS_JOIN_SQL } = require('../training/courses/programClassService');
const { INTERNAL_TRAINEE_SQL } = require('../training/trainees/traineeInternal');

// Ca, mẫu ca tuần (2026-10-30_attendance_shifts.sql) cho điểm danh HỌC VIÊN theo khóa đào tạo
// (2026-11-30_trainee_attendance.sql): mẫu ca tuần gán theo khóa (courses.shift_pattern_id) /
// loại hình. Phân ca theo ngày (shift_assignments) đã bỏ — điểm danh lấy từ máy chấm công, ngày
// học theo mẫu ca tuần. Logic chọn ca khi chấm ở utils/attendanceShift.js.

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
	const row = await withTransaction(async (tx) => {
		// 2 người lưu cùng ký hiệu một lúc: người sau chờ người trước ghi xong rồi mới kiểm trùng
		if (!(await lockResource(tx, 'work_shift_code')))
			throw httpError(409, 'Có người khác đang lưu ca, vui lòng thử lại');
		const dup = (
			await tx
				.request()
				.input('code', sql.NVarChar(10), s.code)
				.input('id', sql.Int, id ?? 0)
				.query('SELECT name FROM work_shifts WHERE code = @code AND id <> @id')
		).recordset[0];
		if (dup) throw httpError(409, `Ký hiệu "${s.code}" đã dùng cho ca "${dup.name}"`);
		const req = tx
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
		return id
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
	});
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
	// Phân ca theo ngày đã bỏ: dòng phân ca cũ của ca này không còn tác dụng ⇒ xoá cùng ca
	// (FK fk_shift_assignments_shift). Điểm danh đã ghi chụp tên / giờ ca nên không mất.
	const { rowsAffected } = await pool.request().input('id', sql.Int, id).query(`
      WITH gone AS (DELETE FROM shift_assignments WHERE shift_id = @id)
      DELETE FROM work_shifts WHERE id = @id`);
	if (!rowsAffected[0]) throw httpError(404, 'Không tìm thấy ca');
	changed();
};

// ─── Ca trực ─────────────────────────────────────────────────────────────────
// Không phải 1 dòng work_shifts: không xếp lịch, chỉ có khung giờ dấu 1 / dấu 2. Đổi giờ thì lần ghép lại kế tiếp
// (deviceShiftService.syncRecent) tính lại các ngày gần đây theo giờ mới.
const setDutyRule = async (rule, actorId) => {
	const saved = await saveDutyRule(rule, actorId);
	changed();
	return saved;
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
// Lượt học trong [from, to] của học viên (có tài khoản hay chưa): ghi danh 'approved', khóa chưa hủy.
// user_id = tài khoản của hồ sơ (TRAINEE_ACCOUNT_SQL), NULL = chưa có tài khoản.
// Thời gian học = thời gian riêng của lượt ghi danh (khóa mở liên tục), không có thì của LỚP
// (course_programs — khóa ĐTLT / CTCV mỗi chương trình 1 lớp, ngày khóa bao mọi lớp nên không dùng
// để tính vắng được), rồi mới tới của khóa; lớp chưa mở thì chưa học (như sessionScope).
// Khóa thường chưa có ngày bắt đầu thì chưa tính. Ngày NULL = không giới hạn phía đó.
// Chỉ khóa có chấm công (utils/attendanceMode).
// shift_pattern_id = mẫu ca của khóa, chưa có thì của loại hình đào tạo.
//   → [{ user_id, trainee_id, full_name, department_id, department_name,
//        course_id, course_name, training_type_id, training_type_name, shift_pattern_id,
//        start_date, end_date }]
// method: chỉ khóa có loại hình cho phép phương thức điểm danh này (utils/attendanceMethods).
// attendance_methods = giá trị cột của loại hình (NULL = mọi phương thức đang bật trên hệ thống).
// externalOnly: bỏ học viên nội viện (traineeInternal) — chấm công ca chỉ áp dụng ngoại viện.
// traineeIds: chỉ các học viên này.
/** @param {{ from: unknown, to: unknown, userId?: unknown, traineeId?: unknown, traineeIds?: string[], departmentId?: unknown, method?: string, externalOnly?: boolean }} opts */
const traineePeriods = async ({
	from,
	to,
	userId,
	traineeId,
	traineeIds,
	departmentId,
	method,
	externalOnly = false,
}) => {
	const pool = await getPool();
	const req = pool.request().input('from', sql.Date, from).input('to', sql.Date, to);
	const where = [usesShiftsSql('c')];
	if (method) where.push(attendanceMethods.courseAllowsSql('c', method));
	// Chấm công ca chỉ áp dụng học viên NGOẠI viện — nội viện (cán bộ của viện) không chấm
	if (externalOnly) where.push(`NOT ${INTERNAL_TRAINEE_SQL('t')}`);
	if (userId) {
		req.input('user_id', sql.VarChar(20), userId);
		where.push(TRAINEE_OF_USER_SQL('t', '@user_id'));
	}
	if (traineeId) {
		req.input('trainee_id', sql.VarChar(20), traineeId);
		where.push('t.id = @trainee_id');
	}
	if (traineeIds) {
		req.input('trainee_ids', sql.NVarChar(sql.MAX), JSON.stringify(traineeIds));
		where.push(`t.id IN ${jsonValues('@trainee_ids', { type: 'VARCHAR(20)' })}`);
	}
	if (departmentId) {
		req.input('dept', sql.VarChar(20), String(departmentId));
		where.push('t.department_id = @dept');
	}
	const rows = (
		await req.query(`
      SELECT ${TRAINEE_ACCOUNT_SQL('t')} AS user_id, t.id AS trainee_id, t.full_name, t.department_id, d.name AS department_name,
             c.id AS course_id, c.name AS course_name, c.training_type_id, tt.name AS training_type_name,
             tt.attendance_methods,
             ${coursePatternSql('c')} AS shift_pattern_id, p.start_date, p.end_date
      FROM course_enrollments e
      JOIN courses c ON c.id = e.course_id
      JOIN trainees t ON t.id = e.trainee_id
      LEFT JOIN departments d ON d.id = t.department_id
      LEFT JOIN training_types tt ON tt.id = c.training_type_id
      LEFT JOIN course_programs cp ON ${CLASS_JOIN_SQL('cp', 'e')}
      ${crossApply(
				`SELECT COALESCE(e.start_date, cp.start_date, c.start_date) AS start_date,
                          COALESCE(e.end_date, cp.end_date, c.end_date) AS end_date`,
				'p',
			)}
      WHERE ${ACTIVE_ENROLLMENT_SQL('e', 'c', { t: 't' })} AND t.is_active = 'true'
        AND (p.start_date IS NOT NULL OR c.is_rolling = 'true')
        AND NOT (cp.id IS NOT NULL AND cp.opened_at IS NULL AND ${APPLIES_SQL('c')})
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

// Gom lượt học theo hồ sơ học viên → [{ id: trainee_id, trainee_id, user_id, full_name, …, periods }]
const groupByTrainee = (periods) => {
	const map = new Map();
	for (const p of periods) {
		if (!map.has(p.trainee_id))
			map.set(p.trainee_id, {
				id: p.trainee_id,
				trainee_id: p.trainee_id,
				user_id: p.user_id ?? null,
				full_name: p.full_name,
				department_id: p.department_id,
				department_name: p.department_name,
				periods: [],
			});
		map.get(p.trainee_id).periods.push({
			course_id: p.course_id,
			course_name: p.course_name,
			training_type_id: p.training_type_id,
			training_type_name: p.training_type_name,
			attendance_methods: p.attendance_methods,
			shift_pattern_id: p.shift_pattern_id,
			start_date: p.start_date,
			end_date: p.end_date,
		});
	}
	return [...map.values()];
};

// (dateKey) → { course_id, course_name, pattern } | null: khóa đang học ngày đó
// + mẫu ca tuần (của khóa → của loại hình → mẫu mặc định; không có nữa → null = điểm danh tự do).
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
			pattern: (p.shift_pattern_id && byId.get(p.shift_pattern_id)) || fallback,
		};
	};
};

// ─── Dùng khi điểm danh ──────────────────────────────────────────────────────
// Ca ngừng dùng không còn hiệu lực ở mẫu tuần lẫn bảng phân ca
const shiftsMap = async () =>
	new Map((await listShifts()).filter((s) => s.is_active).map((s) => [s.id, s]));

// Lịch ca trong 1 ngày (bảng điểm danh) của học viên cả viện hoặc 1 khoa: học viên NGOẠI viện
// đang học khóa chấm bằng máy chấm công ngày đó + mẫu ca tuần của khóa (không phân ca)
const planForDate = (date, departmentId) => planForRange(date, date, departmentId);

// Như planForDate cho cả khoảng ngày (bảng chấm công của khóa — traineeIds: chỉ học viên của khóa)
const planForRange = async (from, to, departmentId, traineeIds) => {
	const [periods, patterns, shifts] = await Promise.all([
		traineePeriods({ from, to, departmentId, traineeIds, method: 'device', externalOnly: true }),
		listPatterns(),
		shiftsMap(),
	]);
	return { trainees: groupByTrainee(periods), patterns, shifts };
};

module.exports = {
	deptLimit,
	listShifts,
	saveShift,
	removeShift,
	getDutyRule,
	setDutyRule,
	listPatterns,
	savePattern,
	removePattern,
	listCourses,
	setPatternCourses,
	traineePeriods,
	courseResolver,
	shiftsMap,
	planForDate,
	planForRange,
};
