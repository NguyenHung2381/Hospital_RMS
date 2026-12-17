// Ghép lượt chấm vân tay vào điểm danh buổi học.
//   PIN 8 số ⇔ học viên HV + 8 số, hoặc mã đã ghép với học viên ở máy đó (devicePinLinkService —
//   linked_trainee_id). Buổi học: cùng ngày (giờ VN), thuộc khóa học viên đã
//   được duyệt, đúng lớp/chương trình (SESSION_IN_PROGRAM_SQL — như điểm danh QR).
//   Mỗi buổi học viên chấm 2 lần (deviceSettings):
//     lượt VÀO  [bắt đầu − EARLY, mốc ra)            ≤ bắt đầu + LATE ⇒ có mặt, sau đó ⇒ muộn
//     lượt RA   [mốc ra, kết thúc + CHECKOUT_LATE]    mốc ra = kết thúc − CHECKOUT_EARLY
//   Lượt vào khớp nhiều buổi ⇒ buổi có giờ bắt đầu gần nhất. Lượt ra ghi cho mọi buổi khớp: giữa
//   2 buổi liền nhau 1 lượt chấm vừa là ra buổi trước vừa là vào buổi sau.
//   Bắt buộc chấm ra (mặc định) ⇒ chỉ đủ 2 lượt mới là có mặt / muộn — courseAttendanceService.deviceStatus.
//   Chỉ khóa chấm công theo buổi học (utils/attendanceMode: session / both).
// Sau đó ghi luôn điểm danh theo ca của học viên (attendance/deviceShiftService), và ghép lượt ở
// máy dành cho hội nghị vào người tham dự hội nghị (seminarPunchMatcher.js).
// Lượt ở máy chỉ dành cho hội nghị (devicePurpose.js), hoặc khi phương thức "máy chấm công" đang tắt
// trên toàn hệ thống (utils/attendanceMethods) ⇒ 'not_training', không ghép. Khóa có loại hình không
// cho chấm bằng máy ⇒ không tính là buổi của học viên (thường ra 'no_session').
const { getPool, sql, jsonValues } = require('../../config/db');
const logger = require('../../config/logger');
const { broadcast } = require('../events/eventService');
const { SESSION_IN_PROGRAM_SQL } = require('../training/courses/sessionScope');
const { traineeIdFromPin } = require('./iclockProtocol');
const { getDeviceSettings } = require('./deviceSettings');
const { isTrainingPurpose, trainingDeviceSql } = require('./devicePurpose');
const { coveringLinkId } = require('./pinLinkSql');
const { SESSION_MODES, modeInSql } = require('../../utils/attendanceMode');
const attendanceMethods = require('../../utils/attendanceMethods');

// require muộn — courseAttendanceService kéo theo gradebook / certificate...
const attendance = () => require('../training/courses/courseAttendanceService');
const lessonProgress = () => require('../training/courses/lessonProgressService');
const deviceShift = () => require('../attendance/deviceShiftService');
const seminarMatcher = require('./seminarPunchMatcher');
const { utcNowSql, vnParts } = require('../../utils/dbTime');

// Điểm danh theo ca (phân hệ Ca & điểm danh) — lỗi ở đây không làm hỏng việc ghép buổi học
const syncShifts = async (fn) => {
	try {
		await fn(deviceShift());
	} catch (e) {
		logger.error(`[attendanceDevices] Ghi điểm danh ca lỗi: ${e.message}`);
	}
};

// Điểm danh hội nghị — lỗi ở đây không làm hỏng việc ghép buổi học
const syncSeminars = async (fn) => {
	try {
		return await fn();
	} catch (e) {
		logger.error(`[attendanceDevices] Ghép lượt chấm vào hội nghị lỗi: ${e.message}`);
		return 0;
	}
};

// Buổi không ghi giờ kết thúc: coi như dài 4 tiếng
const DEFAULT_SESSION_MIN = 240;

const hhmmToMin = (s) => {
	const m = /^(\d{1,2}):(\d{2})/.exec(String(s || ''));
	return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

// Date UTC → { date: 'YYYY-MM-DD', minute } theo giờ Việt Nam

/**
 * Khung giờ chấm của 1 buổi, tính bằng phút trong ngày (hàm thuần). null = buổi chưa có giờ bắt đầu.
 *   vào: [inFrom, outFrom)   ra: [outFrom, outTo]   đến hết lateTo vẫn là "có mặt"
 */
const sessionWindow = (
	startTime,
	endTime,
	{ earlyMin, lateAfterMin, outEarlyMin = 15, outLateMin = 60 },
) => {
	const start = hhmmToMin(startTime);
	if (start === null) return null;
	const endRaw = hhmmToMin(endTime);
	const end = endRaw !== null && endRaw > start ? endRaw : start + DEFAULT_SESSION_MIN;
	// Buổi ngắn hơn khung ra sớm: vẫn chừa khung vào tới giờ bắt đầu
	const outFrom = Math.max(start, end - outEarlyMin);
	return {
		start,
		end,
		inFrom: start - earlyMin,
		lateTo: start + lateAfterMin,
		outFrom,
		outTo: end + outLateMin,
	};
};

/**
 * Lượt chấm thuộc buổi nào, là lượt vào hay ra (hàm thuần — test riêng).
 * @param {{ session_id: string, start_time: string, end_time: string|null }[]} sessions buổi cùng ngày
 * @param {number} minute phút trong ngày (giờ VN) của lượt chấm
 * @returns {{ sessionId: string, kind: 'in'|'out', status?: 'present'|'late', start: number, lateTo: number }[]}
 *   lượt vào (nếu có) đứng đầu, kèm trạng thái theo giờ vào
 */
const matchSessions = (sessions, minute, settings) => {
	let bestIn = null;
	const outs = [];
	for (const s of sessions) {
		const w = sessionWindow(s.start_time, s.end_time, settings);
		if (!w) continue;
		if (minute >= w.inFrom && minute < w.outFrom) {
			const dist = Math.abs(minute - w.start);
			if (!bestIn || dist < bestIn.dist) bestIn = { s, w, dist };
		} else if (minute >= w.outFrom && minute <= w.outTo) {
			outs.push({ sessionId: s.session_id, kind: 'out', start: w.start, lateTo: w.lateTo });
		}
	}
	const res = [];
	if (bestIn)
		res.push({
			sessionId: bestIn.s.session_id,
			kind: 'in',
			status: minute <= bestIn.w.lateTo ? 'present' : 'late',
			start: bestIn.w.start,
			lateTo: bestIn.w.lateTo,
		});
	return [...res, ...outs];
};

const sessionsOfTraineeOnDate = async (pool, traineeId, date) =>
	(
		await pool.request().input('trainee_id', sql.VarChar(20), traineeId).input('d', sql.Date, date)
			.query(`
      SELECT sess.id AS session_id, sess.start_time, sess.end_time, e.id AS enrollment_id
      FROM class_sessions sess
      JOIN course_enrollments e ON e.course_id = sess.course_id AND e.status = 'approved'
      JOIN courses c ON c.id = sess.course_id
      WHERE e.trainee_id = @trainee_id AND sess.session_date = @d
        AND ${SESSION_IN_PROGRAM_SQL('sess', 'e')}
        AND ${modeInSql('c', SESSION_MODES)}
        AND ${attendanceMethods.courseAllowsSql('c', 'device')}`)
	).recordset;

const traineeExists = async (pool, traineeId) =>
	(
		await pool
			.request()
			.input('id', sql.VarChar(20), traineeId)
			.query('SELECT 1 AS x FROM trainees WHERE id = @id')
	).recordset.length > 0;

const recordWithRetry = async (args) => {
	try {
		return await attendance().recordDevicePunch(args);
	} catch (e) {
		// 2 máy cùng ghi 1 học viên/buổi cùng lúc ⇒ vướng uq_att_session_enrollment; ghi lại 1 lần
		if (e && e.code === '23505') return attendance().recordDevicePunch(args);
		throw e;
	}
};

// Kết quả xấu nhất khi 1 buổi có nhiều lượt ghi danh (học viên học nhiều lớp của khóa)
const RESULT_RANK = { matched: 0, kept_manual: 1, locked: 2 };

const matchOne = async (pool, punch, settings) => {
	const traineeId = punch.linked_trainee_id || traineeIdFromPin(punch.pin);
	const known = !!traineeId && (await traineeExists(pool, traineeId));
	// Máy chỉ dành cho hội nghị / phương thức máy chấm công đang tắt: giữ lượt chấm để xem,
	// không tính vào buổi học / ca (bật lại thì rematchRecent ghép lại lượt gần đây)
	if (!isTrainingPurpose(punch.purpose) || !settings.deviceMethodOn)
		return { status: 'not_training', traineeId: known ? traineeId : null, sessionId: null };
	if (!known) return { status: 'no_trainee', traineeId: null, sessionId: null };
	const { date, minute } = vnParts(punch.punched_at);
	const rows = await sessionsOfTraineeOnDate(pool, traineeId, date);
	const sessions = [...new Map(rows.map((r) => [r.session_id, r])).values()];
	const picks = matchSessions(sessions, minute, settings);
	if (!picks.length) return { status: 'no_session', traineeId, sessionId: null };
	let status = 'matched';
	for (const pick of picks) {
		// Trạng thái theo giờ vào (lượt vào đã ghi trước đó, khi lượt này là lượt ra)
		const inStatusOf = (d) => (vnParts(d).minute <= pick.lateTo ? 'present' : 'late');
		for (const r of rows.filter((x) => x.session_id === pick.sessionId)) {
			const res = await recordWithRetry({
				sessionId: pick.sessionId,
				enrollmentId: r.enrollment_id,
				kind: pick.kind,
				punchedAt: punch.punched_at,
				deviceTag: `zk:${punch.serial_no}`,
				inStatusOf,
				requireOut: settings.requireOut,
			});
			if (RESULT_RANK[res] > RESULT_RANK[status]) status = res;
		}
	}
	// attendance_punches.session_id: 1 buổi — buổi của lượt vào nếu có (đứng đầu)
	return {
		status,
		traineeId,
		sessionId: picks[0].sessionId,
		extraSessions: picks.slice(1).map((p) => p.sessionId),
	};
};

/**
 * Ghép các lượt chấm theo id (mới nhận, hoặc ghép lại lượt chưa khớp).
 * @param {number[]} punchIds
 */
const matchPunches = async (punchIds) => {
	if (!punchIds.length) return { matched: 0, total: 0 };
	const pool = await getPool();
	const punches = (
		await pool.request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(punchIds)).query(`
      SELECT p.id, p.pin, p.punched_at, p.seminar_id, d.serial_no, d.purpose,
             l.trainee_id AS linked_trainee_id
      FROM attendance_punches p JOIN attendance_devices d ON d.id = p.device_id
      LEFT JOIN attendance_device_pin_links l ON l.id = ${coveringLinkId('p')}
      WHERE p.id IN ${jsonValues('@ids', { type: 'BIGINT' })}
      ORDER BY p.punched_at`)
	).recordset;
	const settings = {
		...(await getDeviceSettings()),
		deviceMethodOn: (await attendanceMethods.systemTraining()).device,
	};
	const touchedSessions = new Set();
	let matched = 0;
	for (const punch of punches) {
		let result;
		try {
			result = await matchOne(pool, punch, settings);
		} catch (e) {
			logger.error(`[attendanceDevices] Ghép lượt chấm ${punch.id} lỗi: ${e.message}`);
			continue;
		}
		if (result.status === 'matched') {
			matched += 1;
			touchedSessions.add(result.sessionId);
			(result.extraSessions ?? []).forEach((id) => touchedSessions.add(id));
		}
		await pool
			.request()
			.input('id', sql.BigInt, punch.id)
			.input('status', sql.VarChar(12), result.status)
			.input('trainee_id', sql.VarChar(20), result.traineeId)
			.input('session_id', sql.VarChar(20), result.sessionId).query(`
        UPDATE attendance_punches SET match_status = @status, trainee_id = @trainee_id,
               session_id = @session_id, matched_at = ${utcNowSql}
        WHERE id = @id`);
	}
	for (const sessionId of touchedSessions) await lessonProgress().recompute({ sessionId });
	if (touchedSessions.size) broadcast('update', { entity: 'attendance' });
	await syncShifts((svc) => svc.recordPunches(punches.map((p) => p.id)));
	const seminarMatched = await syncSeminars(() => seminarMatcher.matchSeminarPunches(punches));
	broadcast('update', { entity: 'attendance_punch' });
	return { matched, total: punches.length, seminar_matched: seminarMatched };
};

/**
 * Ghép lại lượt chưa khớp trong N ngày gần nhất (buổi / ghi danh có thể tạo sau khi chấm),
 * kể cả lượt bị bỏ qua vì máy từng chỉ dành cho hội nghị mà nay đã dùng lại cho đào tạo.
 */
const rematchRecent = async (days = 7) => {
	const pool = await getPool();
	// Phương thức máy chấm công đang tắt: lượt 'not_training' ghép lại cũng vẫn vậy — bỏ qua
	const deviceOn = (await attendanceMethods.systemTraining()).device;
	const ids = (
		await pool.request().input('days', sql.Int, days).query(`
      SELECT p.id FROM attendance_punches p
      JOIN attendance_devices d ON d.id = p.device_id
      WHERE (p.match_status IN ('pending', 'no_trainee', 'no_session')
             OR (${deviceOn ? 'TRUE' : 'FALSE'} AND p.match_status = 'not_training' AND ${trainingDeviceSql('d')}))
        AND p.punched_at >= ${utcNowSql} - make_interval(days => @days)
      ORDER BY p.id LIMIT 5000`)
	).recordset.map((r) => r.id);
	const result = await matchPunches(ids);
	// Mọi lượt (kể cả đã ghép buổi học): ca / phân ca có thể được xếp sau khi đã chấm
	await syncShifts((svc) => svc.syncRecent(days));
	// Lượt ở máy hội nghị chưa ghép: người tham dự / giờ hội nghị có thể được thêm sau khi chấm
	const seminarMatched = await syncSeminars(() => seminarMatcher.rematchRecent(days));
	return { ...result, seminar_matched: (result.seminar_matched ?? 0) + seminarMatched };
};

module.exports = { matchPunches, rematchRecent, matchSessions, sessionWindow, vnParts };
