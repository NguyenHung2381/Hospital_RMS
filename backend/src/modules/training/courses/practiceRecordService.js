/**
 * practiceRecordService.js — danh sách HỒ SƠ THỰC HÀNH GPHN trên mọi khóa (màn
 * "Hồ sơ thực hành GPHN", docs/ke-hoach-thiet-ke-lai-luong-dao-tao.md GĐ2).
 * Phòng Đào tạo làm việc theo hồ sơ, khóa GPHN chỉ còn là nhãn đợt.
 * Mỗi dòng kèm giai đoạn (stage), vòng đang diễn ra hôm nay (khoa / NHD), vòng
 * kế tiếp và số vòng đã qua mà chưa đánh giá. Lọc / tìm / phân trang ở giao diện
 * (vài trăm – vài nghìn hồ sơ).
 * Kèm mốc thời gian (practiceTimeline): phase = trạng thái toàn khóa (đang thực hành / sắp
 * kết thúc / đã hết thời gian…), current_phase = trạng thái vòng đang học, switch_soon = vòng
 * đang học đã tới ngày báo trước và còn vòng kế tiếp (sắp chuyển khoa).
 * Phạm vi 'assigned' (giảng viên) chỉ thấy khóa mình được phân công.
 */
const { getPool, sql, boolExpr, outerApply } = require('../../../config/db');
const { scopeOf } = require('../../../permissions/authz');
const { todayKeyVN } = require('../../../utils/vnDate');
const { ASSIGNED_EXISTS_SQL } = require('./coursePolicy');
const { INTERNAL_TRAINEE_SQL } = require('../trainees/traineeInternal');
const {
	noticeDays,
	workCalendar,
	noticeDate,
	coursePhase,
	rotationPhase,
} = require('./practiceTimeline');
const { GPHN_TYPE } = require('./courseKind');

// Giai đoạn của hồ sơ — thứ tự luồng: duyệt → xếp lịch → thực hành → kết thúc.
//   pending      chờ duyệt
//   unscheduled  đã duyệt, đang học, chưa có vòng nào
//   practicing   đã duyệt, đang học, đã có vòng
//   completed / dropped   theo tiến độ
//   other        từ chối / danh sách chờ
const STAGE_SQL = `CASE
    WHEN e.status = 'pending' THEN 'pending'
    WHEN e.status <> 'approved' THEN 'other'
    WHEN COALESCE(e.progress_status, 'in_progress') = 'completed' THEN 'completed'
    WHEN e.progress_status = 'dropped' THEN 'dropped'
    WHEN rc.total = 0 THEN 'unscheduled'
    ELSE 'practicing' END`;

// Mã lọc "chưa chọn chương trình" (program_id rỗng)
const NO_PROGRAM = 'none';

/**
 * Điều kiện lọc chung (danh sách hồ sơ + các vòng của chúng) — bind tham số vào `req`.
 * @param {any} req
 * @param {any} actor
 * @param {{ programId?: string|null }} [opts]
 */
const scopeWhere = (req, actor, { programId = null } = {}) => {
	req.input('gphn', sql.VarChar(20), GPHN_TYPE);
	const where = ["(c.is_rolling = 'true' OR c.training_type_id = @gphn)"];
	if (actor && scopeOf(actor, 'courses') === 'assigned') {
		where.push(ASSIGNED_EXISTS_SQL);
		req.input('actor_id', sql.VarChar(20), actor.id);
	}
	if (programId === NO_PROGRAM) where.push('e.program_id IS NULL');
	else if (programId) {
		where.push('e.program_id = @program_id');
		req.input('program_id', sql.VarChar(20), programId);
	}
	return where.join(' AND ');
};

/**
 * Các vòng của mọi hồ sơ trong phạm vi — để vẽ thanh tiến độ (mỗi đoạn 1 khoa).
 * @returns {Promise<Map<string, object[]>>} enrollment_id → vòng theo thứ tự
 */
const loadSegments = async (pool, actor, opts, today, notice, cal) => {
	const req = pool.request();
	const where = scopeWhere(req, actor, opts);
	const r = await req.query(`
    SELECT x.enrollment_id, x.id, x.seq, x.round_title, x.department_id,
           COALESCE(d.name, x.department_name) AS department_name, x.start_date, x.end_date,
           x.duration_text, x.result, x.attempt_no, x.mentor_user_id, x.mentor_name, x.mentor_phone
    FROM enrollment_rotations x
    JOIN course_enrollments e ON e.id = x.enrollment_id
    JOIN courses c ON c.id = e.course_id
    LEFT JOIN departments d ON d.id = x.department_id
    WHERE ${where}
    ORDER BY x.enrollment_id, x.seq, x.start_date, x.created_at`);
	const map = new Map();
	for (const x of r.recordset) {
		const { enrollment_id: eid, ...seg } = x;
		seg.phase = rotationPhase(seg, today, notice, cal);
		seg.notice_date = seg.end_date ? noticeDate(seg.end_date, notice, cal) : null;
		if (!map.has(eid)) map.set(eid, []);
		map.get(eid).push(seg);
	}
	return map;
};

/**
 * @param {object|null} actor
 * @param {{ programId?: string|null, withSegments?: boolean }} [opts]
 *   programId: chỉ hồ sơ của 1 chương trình ('none' = chưa chọn chương trình);
 *   withSegments: kèm `segments` (các vòng) cho thanh tiến độ.
 */
const list = async (actor = null, opts = {}) => {
	const pool = await getPool();
	const today = todayKeyVN();
	const [notice, cal] = await Promise.all([noticeDays(), workCalendar()]);
	const req = pool.request().input('today', sql.Date, today);
	const where = scopeWhere(req, actor, opts);
	const rowsP = req.query(`
    SELECT e.id, e.course_id, c.name AS course_name, e.trainee_id, t.full_name AS trainee_name,
           t.phone AS trainee_phone, t.dob AS trainee_dob, t.qualification AS trainee_qualification,
           ${boolExpr(INTERNAL_TRAINEE_SQL('t'))} AS is_internal,
           e.status, e.progress_status, e.practice_code, e.program_id, tp.code AS program_code, tp.name AS program_name,
           e.start_date, e.end_date, e.sending_unit, e.registered_at, e.progress_date,
           ${STAGE_SQL} AS stage,
           rc.total AS rotation_total, rc.passed AS rotation_passed, rc.failed AS rotation_failed,
           rc.awaiting AS rotation_awaiting,
           cur.round_title AS current_round, cur.department_id AS current_department_id,
           COALESCE(cd.name, cur.department_name) AS current_department, cur.mentor_user_id AS current_mentor_user_id,
           cur.mentor_name AS current_mentor, cur.start_date AS current_start_date, cur.end_date AS current_end_date,
           nx.round_title AS next_round, COALESCE(nd.name, nx.department_name) AS next_department, nx.start_date AS next_start_date
    FROM course_enrollments e
    JOIN courses c ON c.id = e.course_id
    JOIN trainees t ON t.id = e.trainee_id
    LEFT JOIN training_programs tp ON tp.id = e.program_id
    -- Đếm vòng: đạt / không đạt / đã qua ngày kết thúc mà chưa có kết quả (chờ NHD đánh giá)
    ${outerApply(
			`
      SELECT COUNT(*) AS total,
             SUM(CASE WHEN x.result = 'pass' THEN 1 ELSE 0 END) AS passed,
             SUM(CASE WHEN x.result = 'fail' THEN 1 ELSE 0 END) AS failed,
             SUM(CASE WHEN x.result = 'pending' AND x.end_date < @today THEN 1 ELSE 0 END) AS awaiting
      FROM enrollment_rotations x WHERE x.enrollment_id = e.id`,
			'rc',
		)}
    -- Vòng đang diễn ra hôm nay
    ${outerApply(
			`
      SELECT x.round_title, x.department_id, x.department_name, x.mentor_user_id, x.mentor_name, x.start_date, x.end_date
      FROM enrollment_rotations x
      WHERE x.enrollment_id = e.id AND x.start_date <= @today AND x.end_date >= @today AND x.result <> 'fail'
      ORDER BY x.seq OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`,
			'cur',
		)}
    LEFT JOIN departments cd ON cd.id = cur.department_id
    -- Vòng kế tiếp (khi hôm nay chưa vào vòng nào / giữa 2 vòng)
    ${outerApply(
			`
      SELECT x.round_title, x.department_id, x.department_name, x.start_date
      FROM enrollment_rotations x
      WHERE x.enrollment_id = e.id AND x.start_date > @today
      ORDER BY x.start_date, x.seq OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY`,
			'nx',
		)}
    LEFT JOIN departments nd ON nd.id = nx.department_id
    WHERE ${where}
    ORDER BY e.registered_at DESC`);
	const [r, segments] = await Promise.all([
		rowsP,
		opts.withSegments ? loadSegments(pool, actor, opts, today, notice, cal) : null,
	]);
	return r.recordset.map((row) => {
		const practicing = row.stage === 'practicing';
		const currentPhase =
			practicing && row.current_end_date
				? rotationPhase(
						{ start_date: row.current_start_date, end_date: row.current_end_date },
						today,
						notice,
						cal,
					)
				: null;
		return {
			...row,
			phase:
				practicing || row.stage === 'completed' || row.stage === 'dropped'
					? coursePhase(row, today, notice, cal)
					: null,
			current_phase: currentPhase,
			current_notice_date: row.current_end_date
				? noticeDate(row.current_end_date, notice, cal)
				: null,
			switch_soon: currentPhase === 'ending' && !!row.next_start_date,
			...(segments && { segments: segments.get(row.id) ?? [] }),
		};
	});
};

/**
 * Số hồ sơ theo khóa (đợt đăng ký) × chương trình — màn "Đợt đăng ký GPHN" chỉ cần con số này
 * (khóa bỏ chọn chương trình đã có người đăng ký), khỏi tải cả danh sách hồ sơ (~1MB).
 * Cùng phạm vi với list(): hồ sơ trên khóa GPHN / khóa liên tục mà người xem được thấy.
 * @param {object|null} actor
 * @returns {Promise<Array<{ course_id: string, program_id: string, n: number }>>}
 */
const countByCourseProgram = async (actor = null) => {
	const pool = await getPool();
	const req = pool.request();
	const where = scopeWhere(req, actor);
	const r = await req.query(`
    SELECT e.course_id, e.program_id, COUNT(*) AS n
    FROM course_enrollments e
    JOIN courses c ON c.id = e.course_id
    WHERE ${where} AND e.program_id IS NOT NULL
    GROUP BY e.course_id, e.program_id`);
	return r.recordset.map((x) => ({
		course_id: x.course_id,
		program_id: x.program_id,
		n: Number(x.n),
	}));
};

/** Mã học viên của mọi hồ sơ trong phạm vi list() — cột "Vân tay". */
const traineeIds = async (actor = null) => {
	const pool = await getPool();
	const req = pool.request();
	const where = scopeWhere(req, actor);
	const r = await req.query(`
    SELECT DISTINCT e.trainee_id
    FROM course_enrollments e
    JOIN courses c ON c.id = e.course_id
    WHERE ${where}`);
	return r.recordset.map((x) => x.trainee_id);
};

module.exports = { list, countByCourseProgram, traineeIds, GPHN_TYPE, NO_PROGRAM };
