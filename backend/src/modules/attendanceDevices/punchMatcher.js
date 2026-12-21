// Lượt chấm vân tay → học viên, rồi ghi điểm danh theo ca (attendance/deviceShiftService) và ghép
// lượt ở máy dành cho hội nghị vào người tham dự hội nghị (seminarPunchMatcher.js).
//   PIN 8 số ⇔ học viên HV + 8 số, hoặc mã đã ghép với học viên ở máy đó (devicePinLinkService —
//   linked_trainee_id).
//   attendance_punches.match_status:
//     matched       biết học viên — có vào ca nào không thì xem punchResult.js
//     no_trainee    PIN không khớp học viên nào
//     not_training  máy chỉ dành cho hội nghị (devicePurpose.js), hoặc phương thức "máy chấm công"
//                   đang tắt trên toàn hệ thống (utils/attendanceMethods) — không tính công
//     pending       chưa xử lý
//   Lượt chấm KHÔNG ghép vào buổi học (bỏ từ 2027-03-24_cham_cong_chi_theo_ca.sql): điểm danh buổi học
//   do giảng viên nhập (training/courses/courseAttendanceService).
const { getPool, sql, jsonValues } = require('../../config/db');
const logger = require('../../config/logger');
const { broadcast } = require('../events/eventService');
const { traineeIdFromPin } = require('./iclockProtocol');
const { isTrainingPurpose, trainingDeviceSql } = require('./devicePurpose');
const { coveringLinkId } = require('./pinLinkSql');
const attendanceMethods = require('../../utils/attendanceMethods');
const { utcNowSql } = require('../../utils/dbTime');
const seminarMatcher = require('./seminarPunchMatcher');

const deviceShift = () => require('../attendance/deviceShiftService');

// Ghi công / ghép hội nghị là 2 việc độc lập — lỗi ở việc này không chặn việc kia
const attempt = async (what, fn) => {
	try {
		return await fn();
	} catch (e) {
		logger.error(`[attendanceDevices] ${what} lỗi: ${e.message}`);
		return 0;
	}
};
const syncShifts = (fn) => attempt('Ghi điểm danh ca', () => fn(deviceShift()));
const syncSeminars = (fn) => attempt('Ghép lượt chấm vào hội nghị', fn);

const traineeIdOf = (punch) => punch.linked_trainee_id || traineeIdFromPin(punch.pin);

// Học viên có thật trong số học viên của các lượt chấm (1 câu cho cả lô)
const existingTrainees = async (pool, punches) => {
	const ids = [...new Set(punches.map(traineeIdOf).filter(Boolean))];
	if (!ids.length) return new Set();
	const rows = (
		await pool
			.request()
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids))
			.query(`SELECT id FROM trainees WHERE id IN ${jsonValues('@ids', { type: 'NVARCHAR(MAX)' })}`)
	).recordset;
	return new Set(rows.map((r) => r.id));
};

/**
 * Kết quả nhận diện 1 lượt chấm (hàm thuần — test riêng).
 * @param {{ pin: string, linked_trainee_id?: string|null, purpose: string }} punch
 * @param {{ deviceMethodOn: boolean, knownTrainees: Set<string> }} ctx
 * @returns {{ status: 'matched'|'no_trainee'|'not_training', traineeId: string|null }}
 */
const classifyPunch = (punch, { deviceMethodOn, knownTrainees }) => {
	const id = traineeIdOf(punch);
	const traineeId = id && knownTrainees.has(id) ? id : null;
	// Giữ lượt chấm để xem, không tính công (bật lại thì rematchRecent xử lý lại lượt gần đây)
	if (!isTrainingPurpose(punch.purpose) || !deviceMethodOn)
		return { status: 'not_training', traineeId };
	return { status: traineeId ? 'matched' : 'no_trainee', traineeId };
};

/**
 * Xử lý các lượt chấm theo id (mới nhận, hoặc làm lại lượt chưa khớp).
 * @param {number[]} punchIds
 */
const matchPunches = async (punchIds) => {
	if (!punchIds.length) return { matched: 0, total: 0, seminar_matched: 0, shift_changed: 0 };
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
	const ctx = {
		deviceMethodOn: (await attendanceMethods.systemTraining()).device,
		knownTrainees: await existingTrainees(pool, punches),
	};
	const results = punches.map((p) => ({ id: p.id, ...classifyPunch(p, ctx) }));
	let changed = 0;
	if (results.length) {
		const r = await pool.request().input('rows', sql.NVarChar(sql.MAX), JSON.stringify(results))
			.query(`
      UPDATE attendance_punches p
      SET match_status = j.status, trainee_id = j."traineeId", matched_at = ${utcNowSql}
      FROM jsonb_to_recordset(CAST(@rows AS jsonb)) AS j(id bigint, status varchar(12), "traineeId" varchar(20))
      WHERE p.id = j.id
        -- job 5 phút ghép lại lượt chưa khớp: không đổi gì thì không ghi lại dòng
        AND (p.match_status, p.trainee_id) IS DISTINCT FROM (j.status, j."traineeId")`);
		changed = r.rowsAffected[0] ?? 0;
	}
	const shiftChanged = await syncShifts((svc) => svc.recordPunches(punches.map((p) => p.id)));
	const seminarMatched = await syncSeminars(() => seminarMatcher.matchSeminarPunches(punches));
	if (changed || shiftChanged || seminarMatched)
		broadcast('update', { entity: 'attendance_punch' });
	return {
		/** Số lượt nhận ra học viên */
		matched: results.filter((r) => r.status === 'matched').length,
		total: punches.length,
		seminar_matched: seminarMatched,
		/** Số dòng điểm danh theo ca thêm / sửa */
		shift_changed: shiftChanged,
	};
};

const REMATCH_BATCH = 5000;

/**
 * Làm lại N ngày gần nhất: lượt chưa nhận ra học viên (hồ sơ / mã ghép có thể tạo sau khi chấm),
 * lượt bị bỏ qua vì máy từng chỉ dành cho hội nghị mà nay đã dùng lại cho đào tạo; rồi tính lại
 * điểm danh theo ca của mọi lượt.
 * Đi hết theo từng lô: lượt không khớp được vẫn nằm lại, lấy 1 lô cũ nhất thì lượt mới hơn
 * không bao giờ tới lượt khi khoảng ngày dài.
 */
const rematchRecent = async (days = 7) => {
	const pool = await getPool();
	// Phương thức máy chấm công đang tắt: lượt 'not_training' làm lại cũng vẫn vậy — bỏ qua
	const deviceOn = (await attendanceMethods.systemTraining()).device;
	const nextIds = async (after) =>
		(
			await pool.request().input('days', sql.Int, days).input('after', sql.BigInt, after).query(`
      SELECT p.id FROM attendance_punches p
      JOIN attendance_devices d ON d.id = p.device_id
      WHERE (p.match_status IN ('pending', 'no_trainee')
             OR (${deviceOn ? 'TRUE' : 'FALSE'} AND p.match_status = 'not_training' AND ${trainingDeviceSql('d')}))
        AND p.punched_at >= ${utcNowSql} - make_interval(days => @days) AND p.id > @after
      ORDER BY p.id LIMIT ${REMATCH_BATCH}`)
		).recordset.map((r) => r.id);
	const total = { matched: 0, total: 0, seminar_matched: 0, shift_changed: 0 };
	for (let ids = await nextIds(0); ids.length; ids = await nextIds(ids[ids.length - 1])) {
		const r = await matchPunches(ids);
		for (const k of Object.keys(total)) total[k] += r[k];
		if (ids.length < REMATCH_BATCH) break;
	}
	// Mọi lượt: ghi danh / mẫu ca / ngày mở lớp có thể được đặt sau khi đã chấm
	total.shift_changed += await syncShifts((svc) => svc.syncRecent(days));
	// Lượt ở máy hội nghị chưa ghép: người tham dự / giờ hội nghị có thể được thêm sau khi chấm
	total.seminar_matched += await syncSeminars(() => seminarMatcher.rematchRecent(days));
	return total;
};

module.exports = { matchPunches, rematchRecent, classifyPunch };
