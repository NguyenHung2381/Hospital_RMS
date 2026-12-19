// Bảng chấm công của 1 khóa (tab "Chấm công" của khóa học, lọc theo chương trình đào tạo).
// Mỗi học viên một dòng, cột theo kiểu chấm công của khóa (utils/attendanceMode):
//   - theo buổi học (session / both): mỗi buổi một cột — trạng thái điểm danh của buổi
//     (bảng attendance). Buổi của học viên theo SESSION_IN_PROGRAM_SQL, đúng quy tắc tính
//     chuyên cần; buổi không thuộc chương trình / lớp của học viên ⇒ ô trống.
//   - theo ca (shift / both): mỗi ngày một cột — ca đã chấm / ca được xếp mà chưa chấm /
//     có phép, tính bằng đúng hàm của màn Điểm danh học viên (staffAttendanceService.buildDayRows).
//     Chấm công ca chỉ áp dụng học viên ngoại viện (shiftService.traineePeriods externalOnly).
// Ô buổi học kèm giờ vào / ra đã ghi (máy chấm công / QR — như Bảng công) và số phút muộn so với
// giờ bắt đầu buổi (buổi chưa đặt giờ: theo mẫu ca — utils/attendanceMode.patternHoursJoin).
// Mã ô: present (có mặt), late (muộn), absent (vắng), excused (vắng có phép), unmarked (buổi đã
// qua mà chưa điểm danh), upcoming (chưa tới), duty (ca trực).
const { getPool, sql, jsonValues, boolExpr } = require('../../config/db');
const { httpError } = require('../../utils/httpError');
const {
	courseModeSql,
	usesSessions,
	usesShifts,
	patternHoursJoin,
	sessionStartSql,
	sessionEndSql,
} = require('../../utils/attendanceMode');
const { utcColVnWallSql } = require('../../utils/dbTime');
const { addDays } = require('../../utils/attendanceShift');
const { todayKeyVN } = require('../../utils/vnDate');
const { SESSION_IN_PROGRAM_SQL } = require('../training/courses/sessionScope');
const { LEAVE_OF_SESSION_SQL } = require('../training/courses/sessionLeaveSql');
const { INTERNAL_TRAINEE_SQL } = require('../training/trainees/traineeInternal');
const { ACTIVE_ENROLLMENT_SQL } = require('../training/courses/activeEnrollment');
const shiftService = require('./shiftService');
const leaveRequestService = require('./leaveRequestService');
const { buildDayRows } = require('./staffAttendanceService');

const MAX_DAYS = 93;
const DAY_MS = 24 * 3600 * 1000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const spanDays = (from, to) => (Date.parse(to) - Date.parse(from)) / DAY_MS;

/**
 * Khoảng ngày cần xem: chọn tay thì kiểm tra; bỏ trống ⇒ tối đa MAX_DAYS ngày gần nhất của khóa
 * (từ ngày khai giảng tới min(ngày kết thúc, hôm nay)).
 */
const resolveRange = (course, { from, to }, today = todayKeyVN()) => {
	if (from || to) {
		if (!DATE_RE.test(from ?? '') || !DATE_RE.test(to ?? ''))
			throw httpError(400, 'Chọn đủ ngày bắt đầu và ngày kết thúc');
		const span = spanDays(from, to);
		if (!(span >= 0)) throw httpError(400, 'Ngày bắt đầu phải trước ngày kết thúc');
		if (span >= MAX_DAYS) throw httpError(400, `Chỉ xem tối đa ${MAX_DAYS} ngày một lần`);
		return { from, to };
	}
	let end = course.end_date && course.end_date < today ? course.end_date : today;
	if (course.start_date && end < course.start_date) end = course.start_date;
	let start = addDays(end, -(MAX_DAYS - 1));
	if (course.start_date && course.start_date > start) start = course.start_date;
	return { from: start, to: end };
};

const datesOf = (from, to) => {
	const out = [];
	for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
	return out;
};

/** Trạng thái điểm danh 1 buổi → mã ô */
const sessionCode = (row, today) => {
	if (row.status === 'present') return 'present';
	if (row.status === 'late') return 'late';
	if (row.status === 'absent') return row.leave_type === 'absent' ? 'excused' : 'absent';
	return row.date > today ? 'upcoming' : 'unmarked';
};

/** Dòng điểm danh ca (buildDayRows) → mã */
const shiftCode = (r) => {
	if (r.status === 'checked') {
		if (r.is_duty) return 'duty';
		return Number(r.late_min) > 0 ? 'late' : 'present';
	}
	if (r.status === 'absent') return 'absent';
	if (r.status === 'excused') return 'excused';
	return 'upcoming';
};

// Ô ngày có nhiều ca ⇒ hiện mã nặng nhất
const SEVERITY = ['absent', 'late', 'excused', 'present', 'duty', 'upcoming'];
const worst = (codes) => SEVERITY.find((c) => codes.includes(c)) ?? null;

const emptyTotals = () => ({ present: 0, late: 0, absent: 0, excused: 0, unmarked: 0, duty: 0 });
const count = (totals, code) => {
	if (code in totals) totals[code] += 1;
};

const toMin = (hm) => {
	const m = /^(\d{1,2}):(\d{2})/.exec(String(hm || ''));
	return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** Ô buổi học của từng lượt ghi danh (hàm thuần — test riêng) */
const sessionGrid = (enrollmentIds, cells, today) => {
	const grid = new Map(
		enrollmentIds.map((id) => [id, { cells: {}, times: {}, totals: emptyTotals() }]),
	);
	for (const c of cells) {
		const g = grid.get(c.enrollment_id);
		if (!g) continue;
		const code = sessionCode(c, today);
		g.cells[c.session_id] = code;
		count(g.totals, code);
		if (c.in_hm || c.out_hm) {
			const [inMin, startMin] = [toMin(c.in_hm), toMin(c.start_time)];
			const late = code === 'late' && inMin !== null && startMin !== null ? inMin - startMin : null;
			g.times[c.session_id] = {
				check_in: c.in_hm ?? null,
				check_out: c.out_hm ?? null,
				late_min: late > 0 ? late : null,
			};
		}
	}
	return grid;
};

/**
 * Ô ngày của từng học viên (hàm thuần — test riêng).
 * @param {{ courseId: string, dates: string[], traineeIds: string[], records: any[], plan: any, leaves: any[] }} p
 */
const shiftGrid = ({ courseId, dates, traineeIds, records, plan, leaves }) => {
	const ids = new Set(traineeIds);
	// Ô theo ngày gom vào Map (ngày lấy từ khoảng from/to người dùng gửi) rồi mới đổi ra object
	const grid = new Map(traineeIds.map((id) => [id, { days: new Map(), totals: emptyTotals() }]));
	const ownPlan = { ...plan, trainees: plan.trainees.filter((u) => ids.has(u.trainee_id)) };
	for (const date of dates) {
		const rows = buildDayRows(
			date,
			records.filter((r) => r.work_date === date),
			ownPlan,
			leaves.filter((l) => l.from_date <= date && date <= l.to_date),
		);
		for (const r of rows) {
			const g = grid.get(r.trainee_id);
			if (!g) continue;
			// Dòng chỉ có đơn nghỉ (ngày đó không xếp ca, không chấm): không phải ca phải đi làm ⇒ không tính.
			// Đơn nghỉ trùm cả tuần không làm thứ 7 / chủ nhật thành "có phép"; tổng vẫn đếm theo số ca.
			// Ngày có ca thì buildDayRows đã gắn đơn vào dòng ca (excused) — đơn không gắn khóa áp cho mọi khóa
			if (String(r.key).startsWith('l') || r.course_id !== courseId) continue;
			const code = shiftCode(r);
			let cell = g.days.get(date);
			if (!cell) g.days.set(date, (cell = { code: null, shifts: [] }));
			cell.shifts.push({
				name: r.shift_name ?? null,
				code: r.shift_code ?? null,
				status: code,
				check_in: r.in_hm ?? null,
				check_out: r.out_hm ?? null,
				late_min: Number(r.late_min) > 0 ? Number(r.late_min) : null,
			});
			count(g.totals, code);
		}
	}
	const out = new Map();
	for (const [id, { days, totals }] of grid) {
		for (const cell of days.values()) cell.code = worst(cell.shifts.map((s) => s.status));
		out.set(id, { cells: Object.fromEntries(days), totals });
	}
	return out;
};

/**
 * @param {string} courseId
 * @param {{ programId?: string|null, from?: string, to?: string }} [opts]
 */
const getCourseTimesheet = async (courseId, { programId = null, from, to } = {}) => {
	const pool = await getPool();
	const course = (
		await pool.request().input('id', sql.VarChar(20), courseId).query(`
      SELECT c.id, c.name, to_char(c.start_date, 'YYYY-MM-DD') AS start_date,
             to_char(c.end_date, 'YYYY-MM-DD') AS end_date, ${courseModeSql('c')} AS attendance_mode
      FROM courses c WHERE c.id = @id`)
	).recordset[0];
	if (!course) throw httpError(404, 'Không tìm thấy khóa học');
	const today = todayKeyVN();
	const range = resolveRange(course, { from, to }, today);
	const mode = course.attendance_mode;
	const bySession = usesSessions(mode) && mode !== 'none';
	const byShift = usesShifts(mode);

	const progFilter = programId ? ' AND e.program_id = @program_id' : '';
	const base = () => {
		const req = pool
			.request()
			.input('id', sql.VarChar(20), courseId)
			.input('from', sql.Date, range.from)
			.input('to', sql.Date, range.to);
		if (programId) req.input('program_id', sql.VarChar(20), programId);
		return req;
	};
	// Câu dùng ENROLLED phải JOIN courses c
	const ENROLLED = `e.course_id = @id AND ${ACTIVE_ENROLLMENT_SQL('e', 'c', { t: 't' })}${progFilter}`;

	const enrollments = (
		await base().query(`
      SELECT e.id AS enrollment_id, e.trainee_id, t.full_name, e.program_id, tp.name AS program_name,
             ${boolExpr(INTERNAL_TRAINEE_SQL('t'))} AS internal
      FROM course_enrollments e
      JOIN courses c ON c.id = e.course_id
      JOIN trainees t ON t.id = e.trainee_id
      LEFT JOIN training_programs tp ON tp.id = e.program_id
      WHERE ${ENROLLED}
      ORDER BY t.full_name, e.id`)
	).recordset.map((e) => ({ ...e, internal: e.internal === true || e.internal === 'true' }));

	let sessions = null;
	let sGrid = null;
	if (bySession && enrollments.length) {
		const cells = (
			await base().query(`
        SELECT e.id AS enrollment_id, s.id AS session_id, to_char(s.session_date, 'YYYY-MM-DD') AS date,
               a.status, ${LEAVE_OF_SESSION_SQL('s', 'e')} AS leave_type,
               ${sessionStartSql('s')} AS start_time,
               to_char(${utcColVnWallSql('a.checked_in_at')}, 'HH24:MI') AS in_hm,
               to_char(${utcColVnWallSql('a.checked_out_at')}, 'HH24:MI') AS out_hm
        FROM course_enrollments e
        JOIN trainees t ON t.id = e.trainee_id
        JOIN class_sessions s ON s.course_id = e.course_id
        JOIN courses c ON c.id = s.course_id
        ${patternHoursJoin('s', 'c')}
        LEFT JOIN attendance a ON a.session_id = s.id AND a.enrollment_id = e.id
        WHERE ${ENROLLED} AND s.session_date BETWEEN @from AND @to
          AND ${SESSION_IN_PROGRAM_SQL('s', 'e')}`)
		).recordset;
		const used = [...new Set(cells.map((c) => c.session_id))];
		sessions = used.length
			? (
					await pool.request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(used)).query(`
            SELECT s.id, to_char(s.session_date, 'YYYY-MM-DD') AS date,
                   substring(${sessionStartSql('s')} FROM 1 FOR 5) AS start_time,
                   substring(${sessionEndSql('s')} FROM 1 FOR 5) AS end_time,
                   pl.title AS title
            FROM class_sessions s
            JOIN courses c ON c.id = s.course_id
            ${patternHoursJoin('s', 'c')}
            LEFT JOIN program_lessons pl ON pl.id = s.subject_id
            WHERE s.id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}
            ORDER BY s.session_date, s.start_time NULLS LAST, s.id`)
				).recordset
			: [];
		sGrid = sessionGrid(
			enrollments.map((e) => e.enrollment_id),
			cells,
			today,
		);
	} else if (bySession) sessions = [];

	let days = null;
	let dGrid = null;
	if (byShift) {
		days = datesOf(range.from, range.to);
		const traineeIds = [
			...new Set(enrollments.filter((e) => !e.internal).map((e) => e.trainee_id)),
		];
		if (traineeIds.length) {
			const hm = (col) => `to_char(${utcColVnWallSql(col)}, 'HH24:MI')`;
			const [records, plan, leaves] = await Promise.all([
				pool
					.request()
					.input('from', sql.Date, range.from)
					.input('to', sql.Date, range.to)
					.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(traineeIds))
					.query(
						`
            SELECT a.*, t.id AS trainee_id, t.full_name, to_char(a.work_date, 'YYYY-MM-DD') AS work_date,
                   ${hm('a.check_in_at')} AS in_hm, ${hm('a.check_out_at')} AS out_hm
            FROM staff_attendance a
            JOIN trainees t ON t.id = a.trainee_id
            WHERE a.work_date BETWEEN @from AND @to AND a.course_id IS NOT NULL
              AND t.id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`,
					)
					.then((r) => r.recordset),
				shiftService.planForRange(range.from, range.to),
				leaveRequestService.coveringRange(range.from, range.to),
			]);
			const ids = new Set(traineeIds);
			dGrid = shiftGrid({
				courseId,
				dates: days,
				traineeIds,
				records,
				plan,
				leaves: leaves.filter((l) => ids.has(l.trainee_id)),
			});
		}
	}

	// Bảng ca tính theo người: học viên học 2 chương trình trong khóa (2 ghi danh) chỉ hiện 1 dòng
	// ở "Theo ca" (dòng ghi danh đầu tiên); "Theo buổi học" vẫn theo từng ghi danh (buổi theo chương trình)
	const shiftSeen = new Set();
	const items = enrollments.map((e) => {
		const s = sGrid?.get(e.enrollment_id);
		const d = dGrid?.get(e.trainee_id);
		const inShiftView = !e.internal && !shiftSeen.has(e.trainee_id);
		if (inShiftView) shiftSeen.add(e.trainee_id);
		return {
			enrollment_id: e.enrollment_id,
			trainee_id: e.trainee_id,
			full_name: e.full_name,
			internal: e.internal,
			program_id: e.program_id ?? null,
			program_name: e.program_name ?? null,
			sessions: s?.cells ?? {},
			/** Giờ vào / ra đã ghi của buổi (chỉ buổi có giờ chấm) */
			session_times: s?.times ?? {},
			session_totals: s?.totals ?? emptyTotals(),
			days: d?.cells ?? {},
			shift_totals: d?.totals ?? emptyTotals(),
			/** Dòng này có trong bảng "Theo ca" (ngoại viện, 1 dòng mỗi học viên) */
			in_shift_view: inShiftView,
		};
	});

	return {
		course: { id: course.id, name: course.name, attendance_mode: mode },
		from: range.from,
		to: range.to,
		today,
		max_days: MAX_DAYS,
		sessions,
		days,
		items,
	};
};

/** Tên chương trình đào tạo (tiêu đề file Excel); không chọn / không có thì null. */
const programNameOf = async (programId) => {
	if (!programId) return null;
	const pool = await getPool();
	const r = await pool
		.request()
		.input('id', sql.VarChar(20), programId)
		.query('SELECT name FROM training_programs WHERE id = @id');
	return r.recordset[0]?.name ?? null;
};

module.exports = {
	getCourseTimesheet,
	programNameOf,
	resolveRange,
	sessionGrid,
	shiftGrid,
	MAX_DAYS,
};
