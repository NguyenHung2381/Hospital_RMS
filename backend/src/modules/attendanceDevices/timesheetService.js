// Bảng công từ lượt chấm vân tay: mỗi người (PIN) mỗi ngày một dòng — giờ vào (lượt đầu),
// giờ ra (lượt cuối), số lượt, kèm điểm danh theo ca (vào / ra / muộn / sớm của từng ca;
// khóa chấm công theo buổi học thì mỗi buổi học là 1 ca — attachSessionShifts). Xem trên trang Máy chấm công (tab Bảng công) và xuất Excel.
// punched_at lưu UTC ⇒ đổi sang giờ VN ngay trong SQL và trả chuỗi, tránh lệch múi giờ ở JS.
const { getPool, sql, jsonValues } = require('../../config/db');
const { httpError } = require('../../utils/httpError');
const { trainingDeviceSql } = require('./devicePurpose');
const { getDeviceSettings } = require('../../utils/deviceSettings');
const { sessionShifts } = require('./sessionShifts');
const { SESSION_IN_PROGRAM_SQL } = require('../training/courses/sessionScope');
const { ACTIVE_ENROLLMENT_SQL } = require('../training/courses/activeEnrollment');
const { LEAVE_OF_SESSION_SQL } = require('../training/courses/sessionLeaveSql');
const {
	SESSION_MODES,
	courseModeSql,
	modeInSql,
	patternHoursJoin,
	sessionWindowColsSql,
	sessionStartSql,
	sessionEndSql,
} = require('../../utils/attendanceMode');
const attendanceMethods = require('../../utils/attendanceMethods');
const { todayKeyVN } = require('../../utils/vnDate');
const { utcColInVnDaysSql, utcColVnWallSql, utcNowSql, vnWall } = require('../../utils/dbTime');

const MAX_DAYS = 93;
const MAX_DAY_ROWS = 5000;
const MAX_PUNCH_ROWS = 50000;

const DAY_MS = 24 * 3600 * 1000;

/** @param {{ from?: string, to?: string }} q */
const assertRange = ({ from, to }) => {
	if (!from || !to) throw httpError(400, 'Chọn khoảng ngày cần xem');
	const span = (Date.parse(to) - Date.parse(from)) / DAY_MS;
	if (!(span >= 0)) throw httpError(400, 'Khoảng ngày không hợp lệ');
	if (span >= MAX_DAYS) throw httpError(400, `Chỉ xem tối đa ${MAX_DAYS} ngày một lần`);
};

// Lượt chấm trong khoảng ngày giờ VN [from 00:00, to 23:59:59], kèm giờ VN và mã học viên
// (PIN 8 số ⇔ HV + 8 số — như punchMatcher, kể cả lượt chưa ghép được buổi học)
const punchesCte = (q, req) => {
	req.input('from', sql.Date, q.from);
	req.input('to', sql.Date, q.to);
	const where = utcColInVnDaysSql('p.punched_at', '@from', '@to');
	if (q.device_id) {
		req.input('device_id', sql.Int, q.device_id);
		where.push('p.device_id = @device_id');
	} else
		// Bảng công học viên: mặc định bỏ máy chỉ dành cho hội nghị (chọn đúng máy thì vẫn xem được)
		where.push(
			`p.device_id IN (SELECT d.id FROM attendance_devices d WHERE ${trainingDeviceSql('d')})`,
		);
	return `
    WITH p AS (
      SELECT p.id, p.pin, p.device_id, p.session_id, p.match_status, p.verify_mode,
             ${utcColVnWallSql('p.punched_at')} AS vn_at,
             COALESCE(p.trainee_id, CASE WHEN p.pin ~ '^[0-9]{8}$' THEN 'HV' || p.pin END) AS tid
      FROM attendance_punches p
      WHERE ${where.join(' AND ')}
    )`;
};

/**
 * Bảng công theo ngày.
 * @param {{ from: string, to: string, device_id?: number }} q
 */
const getTimesheet = async (q) => {
	assertRange(q);
	const pool = await getPool();
	const req = pool.request();
	const rows = (
		await req.input('limit', sql.Int, MAX_DAY_ROWS + 1).query(`${punchesCte(q, req)}
      SELECT to_char(p.vn_at, 'YYYY-MM-DD') AS work_date, p.pin,
             t.id AS trainee_id, t.full_name AS trainee_name,
             to_char(MIN(p.vn_at), 'HH24:MI:SS') AS first_time,
             to_char(MAX(p.vn_at), 'HH24:MI:SS') AS last_time,
             CAST(FLOOR(EXTRACT(EPOCH FROM MAX(p.vn_at) - MIN(p.vn_at)) / 60) AS integer) AS span_minutes,
             COUNT(*) AS punch_count,
             COUNT(*) FILTER (WHERE p.match_status = 'matched') AS matched_count,
             string_agg(to_char(p.vn_at, 'HH24:MI'), ' · ' ORDER BY p.vn_at) AS times,
             string_agg(DISTINCT COALESCE(d.name, d.serial_no), ', ') AS devices,
             string_agg(DISTINCT c.name, '; ') AS courses
      FROM p
      JOIN attendance_devices d ON d.id = p.device_id
      LEFT JOIN trainees t ON t.id = p.tid
      LEFT JOIN class_sessions s ON s.id = p.session_id
      LEFT JOIN courses c ON c.id = s.course_id
      GROUP BY 1, 2, 3, 4
      ORDER BY 1 DESC, t.full_name NULLS LAST, p.pin
      LIMIT @limit`)
	).recordset.map((r) => ({
		...r,
		span_minutes: Number(r.span_minutes),
		punch_count: Number(r.punch_count),
		matched_count: Number(r.matched_count),
	}));
	const truncated = rows.length > MAX_DAY_ROWS;
	if (truncated) rows.length = MAX_DAY_ROWS;
	// attachSessionShifts nối vào r.shifts do attachShifts tạo ⇒ chạy sau
	await Promise.all([
		attachShifts(pool, q, rows).then(() => attachSessionShifts(pool, q, rows)),
		attachEnrollments(pool, rows),
	]);
	return { rows, truncated, summary: summarize(rows) };
};

// Điểm danh theo ca (staff_attendance, ghi từ lượt chấm — attendance/deviceShiftService) của
// học viên có trong bảng: mỗi dòng người/ngày kèm các ca bắt đầu ngày đó, giờ VN dạng HH:MM.
// "Chưa chấm ra" = chưa có giờ ra và đã hết khung chấm ra của ca (giờ ra + "Điểm danh ra muộn
// nhất" của ca — cùng mốc utils/attendanceShift.close_at mà việc ghép lượt chấm vào ca dùng).
const attachShifts = async (pool, q, rows) => {
	for (const r of rows) r.shifts = [];
	const ids = [...new Set(rows.map((r) => r.trainee_id).filter(Boolean))];
	if (!ids.length) return;
	const hhmm = (col) => `to_char(${utcColVnWallSql(col)}, 'HH24:MI')`;
	const list = (
		await pool
			.request()
			.input('from', sql.Date, q.from)
			.input('to', sql.Date, q.to)
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)).query(`
      SELECT to_char(a.work_date, 'YYYY-MM-DD') AS work_date, t.id AS trainee_id,
             a.shift_id, a.shift_name, a.shift_code,
             ${hhmm('a.shift_start_at')} AS shift_start, ${hhmm('a.shift_end_at')} AS shift_end,
             ${hhmm('a.check_in_at')} AS check_in, ${hhmm('a.check_out_at')} AS check_out,
             a.late_min, a.early_min,
             (a.check_out_at IS NULL AND a.shift_end_at
                + COALESCE(ws.checkout_after_min, 0) * INTERVAL '1 minute' < ${utcNowSql}) AS missing_out
      FROM staff_attendance a
      JOIN trainees t ON t.id = a.trainee_id
      LEFT JOIN work_shifts ws ON ws.id = a.shift_id
      WHERE a.work_date BETWEEN @from AND @to AND a.course_id IS NOT NULL
        AND t.id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}
      ORDER BY a.shift_start_at NULLS LAST, a.check_in_at`)
	).recordset;
	const byKey = new Map(rows.map((r) => [`${r.work_date}|${r.trainee_id}`, r]));
	for (const a of list) {
		const row = byKey.get(`${a.work_date}|${a.trainee_id}`);
		if (!row) continue;
		const { work_date: _d, trainee_id: _t, ...shift } = a;
		row.shifts.push({
			...shift,
			late_min: shift.late_min ?? null,
			early_min: shift.early_min ?? null,
			missing_out: shift.missing_out === true || shift.missing_out === 'true',
		});
	}
};

// Khóa chấm công theo buổi học: mỗi buổi học của học viên trong ngày thành 1 ca trên bảng công;
// trạng thái và giờ vào / ra đọc từ bảng attendance (sessionShifts.js) — cùng nguồn với tab Điểm danh / Chấm công của khóa.
// Kiểu 'both' (vd. Đào tạo liên tục): ngày đã có ca thật (attachShifts) thì thôi, thêm nữa là trùng;
// ngày không có ca — học viên nội viện không chấm công ca, phân hệ Ca đang tắt — vẫn hiện buổi học.
const attachSessionShifts = async (pool, q, rows) => {
	const ids = [...new Set(rows.map((r) => r.trainee_id).filter(Boolean))];
	if (!ids.length) return;
	const list = (
		await pool
			.request()
			.input('from', sql.Date, q.from)
			.input('to', sql.Date, q.to)
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)).query(`
      SELECT to_char(sess.session_date, 'YYYY-MM-DD') AS work_date, e.trainee_id,
             sess.id AS session_id, ${sessionStartSql('sess')} AS start_time,
             ${sessionEndSql('sess')} AS end_time, ${sessionWindowColsSql()}, pl.title AS name,
             a.status, ${LEAVE_OF_SESSION_SQL('sess', 'e')} AS leave_type, ${courseModeSql('c')} AS mode,
             to_char(${utcColVnWallSql('a.checked_in_at')}, 'HH24:MI') AS in_hm,
             to_char(${utcColVnWallSql('a.checked_out_at')}, 'HH24:MI') AS out_hm
      FROM class_sessions sess
      JOIN course_enrollments e ON e.course_id = sess.course_id
      JOIN courses c ON c.id = sess.course_id
      ${patternHoursJoin('sess', 'c')}
      LEFT JOIN program_lessons pl ON pl.id = sess.subject_id
      LEFT JOIN attendance a ON a.session_id = sess.id AND a.enrollment_id = e.id
      WHERE sess.session_date BETWEEN @from AND @to
        AND e.trainee_id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}
        AND ${ACTIVE_ENROLLMENT_SQL('e', 'c')}
        AND ${SESSION_IN_PROGRAM_SQL('sess', 'e')}
        AND ${modeInSql('c', SESSION_MODES)}
        AND ${attendanceMethods.courseAllowsSql('c', 'device')}
      ORDER BY sess.id, (a.status IS NULL), e.id`)
	).recordset;
	if (!list.length) return;
	// Học viên học nhiều lớp của khóa: buổi chung khớp nhiều lượt ghi danh ⇒ 1 ca / buổi, lấy dòng
	// đã có điểm danh (ORDER BY ở trên đưa dòng có trạng thái lên trước)
	const byKey = new Map();
	const seen = new Set();
	for (const s of list) {
		if (seen.has(`${s.trainee_id}|${s.session_id}`)) continue;
		seen.add(`${s.trainee_id}|${s.session_id}`);
		const key = `${s.work_date}|${s.trainee_id}`;
		if (!byKey.has(key)) byKey.set(key, []);
		byKey.get(key).push(s);
	}
	const settings = await getDeviceSettings();
	const today = todayKeyVN();
	const now = vnWall();
	const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes();
	for (const r of rows) {
		const sessions = (byKey.get(`${r.work_date}|${r.trainee_id}`) ?? []).filter(
			(s) => s.mode === 'session' || !r.shifts.length,
		);
		if (!sessions.length || r.work_date > today) continue;
		r.shifts.push(
			...sessionShifts(sessions, settings, { nowMin: r.work_date === today ? nowMin : null }),
		);
	}
};

// Chương trình / khóa học viên đang học vào ngày của dòng: ghi danh đang hiệu lực
// (training/courses/activeEnrollment) có ngày của ghi danh — không có thì ngày của khóa — bao ngày đó (thiếu đầu nào là mở).
// Không ghi danh nào bao ngày ⇒ lấy ghi danh còn 'in_progress' (ngày nhập lệch / chưa nhập ngày);
// vẫn không có ⇒ ghi danh có ngày gần nhất, gắn off_dates để màn hình ghi chú (ngày ghi danh không khớp).
const attachEnrollments = async (pool, rows) => {
	for (const r of rows) r.enrollments = [];
	const ids = [...new Set(rows.map((r) => r.trainee_id).filter(Boolean))];
	if (!ids.length) return;
	const list = (
		await pool.request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)).query(`
      SELECT e.trainee_id, c.id AS course_id, c.name AS course_name,
             tp.id AS program_id, tp.name AS program_name,
             to_char(COALESCE(e.start_date, c.start_date), 'YYYY-MM-DD') AS start_date,
             to_char(COALESCE(e.end_date, c.end_date), 'YYYY-MM-DD') AS end_date,
             COALESCE(e.progress_status, 'in_progress') = 'in_progress' AS in_progress
      FROM course_enrollments e
      JOIN courses c ON c.id = e.course_id
      LEFT JOIN training_programs tp ON tp.id = e.program_id
      WHERE ${ACTIVE_ENROLLMENT_SQL('e', 'c')}
        AND e.trainee_id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}
      ORDER BY COALESCE(e.start_date, c.start_date) DESC NULLS LAST, c.name, tp.name`)
	).recordset;
	const byTrainee = new Map();
	for (const e of list) {
		if (!byTrainee.has(e.trainee_id)) byTrainee.set(e.trainee_id, []);
		byTrainee.get(e.trainee_id).push(e);
	}
	const pick = ({ course_id, course_name, program_id, program_name }, offDates = false) => ({
		course_id,
		course_name,
		program_id: program_id ?? null,
		program_name: program_name ?? null,
		...(offDates ? { off_dates: true } : {}),
	});
	// Số ngày từ d tới khoảng [start, end] của ghi danh (0 = nằm trong)
	const gap = (e, d) => {
		const t = Date.parse(d);
		const s = e.start_date ? Date.parse(e.start_date) : -Infinity;
		const en = e.end_date ? Date.parse(e.end_date) : Infinity;
		return t < s ? s - t : t > en ? t - en : 0;
	};
	for (const r of rows) {
		const all = byTrainee.get(r.trainee_id);
		if (!all) continue;
		const d = r.work_date;
		const inRange = all.filter(
			(e) => (!e.start_date || e.start_date <= d) && (!e.end_date || e.end_date >= d),
		);
		const chosen = inRange.length
			? inRange
			: all.filter((e) => e.in_progress === true || e.in_progress === 'true');
		if (chosen.length) r.enrollments = chosen.map((e) => pick(e));
		else
			r.enrollments = [
				pick(
					all.reduce((a, b) => (gap(b, d) < gap(a, d) ? b : a)),
					true,
				),
			];
	}
};

/**
 * Lọc dòng bảng công theo khóa / chương trình học viên đang học (attachEnrollments).
 * @template {{ enrollments?: { course_id: string, program_id: string|null }[] }} T
 * @param {T[]} rows
 * @param {{ course_id?: string, program_id?: string }} q
 * @returns {T[]}
 */
const filterByEnrollment = (rows, { course_id, program_id }) =>
	!course_id && !program_id
		? rows
		: rows.filter((r) =>
				(r.enrollments ?? []).some(
					(e) =>
						(!course_id || e.course_id === course_id) &&
						(!program_id || e.program_id === program_id),
				),
			);

/** @param {{ pin: string, work_date: string, trainee_id: string|null, punch_count: number }[]} rows */
const summarize = (rows) => {
	const pins = new Set();
	const unknown = new Set();
	const days = new Set();
	let punches = 0;
	for (const r of rows) {
		pins.add(r.pin);
		days.add(r.work_date);
		if (!r.trainee_id) unknown.add(r.pin);
		punches += r.punch_count;
	}
	return { punches, people: pins.size, days: days.size, unknown_pins: unknown.size };
};

/**
 * Từng lượt chấm (sheet chi tiết của file Excel).
 * @param {{ from: string, to: string, device_id?: number }} q
 */
const listPunchDetails = async (q) => {
	assertRange(q);
	const pool = await getPool();
	const req = pool.request();
	return (
		await req.input('limit', sql.Int, MAX_PUNCH_ROWS).query(`${punchesCte(q, req)}
      SELECT to_char(p.vn_at, 'YYYY-MM-DD') AS work_date, to_char(p.vn_at, 'HH24:MI:SS') AS punch_time,
             p.pin, t.id AS trainee_id, t.full_name AS trainee_name, p.match_status, p.verify_mode,
             COALESCE(d.name, d.serial_no) AS device_name,
             c.name AS course_name, to_char(s.session_date, 'YYYY-MM-DD') AS session_date, s.start_time
      FROM p
      JOIN attendance_devices d ON d.id = p.device_id
      LEFT JOIN trainees t ON t.id = p.tid
      LEFT JOIN class_sessions s ON s.id = p.session_id
      LEFT JOIN courses c ON c.id = s.course_id
      ORDER BY p.vn_at, p.pin
      LIMIT @limit`)
	).recordset;
};

const deviceLabel = async (deviceId) => {
	if (!deviceId) return null;
	const pool = await getPool();
	const d = (
		await pool
			.request()
			.input('id', sql.Int, deviceId)
			.query('SELECT COALESCE(name, serial_no) AS label FROM attendance_devices WHERE id = @id')
	).recordset[0];
	return d ? d.label : null;
};

/** Dữ liệu cho file Excel — lọc khóa / chương trình như trên màn hình */
const getExportData = async (q) => {
	const [sheet, allPunches, device] = await Promise.all([
		getTimesheet(q),
		listPunchDetails(q),
		deviceLabel(q.device_id),
	]);
	const days = /** @type {typeof sheet.rows} */ (filterByEnrollment(sheet.rows, q));
	const kept = new Set(days.map((r) => `${r.work_date}|${r.pin}`));
	const punches =
		days.length === sheet.rows.length
			? allPunches
			: allPunches.filter((p) => kept.has(`${p.work_date}|${p.pin}`));
	const scope = enrollmentScope(days, q);
	return { from: q.from, to: q.to, device, scope, days, punches };
};

// Tên khóa / chương trình đang lọc (dòng phụ đề của file Excel)
const enrollmentScope = (days, { course_id, program_id }) => {
	const out = [];
	const all = days.flatMap((r) => r.enrollments ?? []);
	if (course_id) out.push(all.find((e) => e.course_id === course_id)?.course_name ?? course_id);
	if (program_id)
		out.push(all.find((e) => e.program_id === program_id)?.program_name ?? program_id);
	return out;
};

module.exports = { getTimesheet, getExportData, summarize, filterByEnrollment, attachEnrollments };
