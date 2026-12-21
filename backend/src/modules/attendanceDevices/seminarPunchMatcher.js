// Ghép lượt chấm vân tay vào điểm danh hội nghị (2027-01-24_cham_van_tay_hoi_nghi.sql).
//   Chỉ máy dành cho hội nghị (purpose seminar / both — devicePurpose.js). Lượt chấm tìm người
//   tham dự của hội nghị diễn ra hôm đó (giờ VN):
//     mã đã ghép với học viên ở máy đó (devicePinLinkService) ⇒ CHỈ hiểu là học viên đó
//     PIN = mã học viên   ⇒ HV + 8 số có trong trainees ⇒ CHỈ hiểu là học viên
//       (trainees.user_id = seminar_participants.user_id) — không hiểu thêm là mã nhân viên
//     còn lại: PIN = mã nhân viên ⇒ tài khoản cán bộ đang làm việc (users.staff_number, bỏ tài
//       khoản khoa), hoặc dòng CHƯA gắn tài khoản mang mã đó (seminar_participants.staff_number);
//       dòng đã gắn tài khoản khác thì không khớp (mã NV có thể đã đổi chủ) — H030
//   Không tự thêm người vào danh sách (như điểm danh QR) — người lạ chấm thì không ghép.
//   Hội nghị nhận lượt chấm khi: ngày chấm trong [ngày bắt đầu, ngày kết thúc]; ngày đầu có giờ
//   bắt đầu thì không sớm hơn giờ đó − DEVICE_CHECKIN_EARLY_MIN; ngày cuối có giờ kết thúc thì
//   không muộn hơn giờ đó. Phương thức "máy chấm công" phải bật (Cấu hình hệ thống + loại hội
//   nghị — utils/attendanceMethods).
//   Ghi giờ điểm danh = lần chấm SỚM nhất; người đã điểm danh bằng QR / quét vé thì giữ nguyên.
// Kết quả ghép lưu ở attendance_punches.seminar_id / seminar_participant_id — độc lập với
// match_status (kết quả ghép buổi học, punchMatcher.js) vì máy dùng chung làm cả hai.
const { getPool, sql } = require('../../config/db');
const logger = require('../../config/logger');
const { broadcast } = require('../events/eventService');
const attendanceMethods = require('../../utils/attendanceMethods');
const { traineeIdFromPin } = require('./iclockProtocol');
const { getDeviceSettings } = require('../../utils/deviceSettings');
const { coveringLinkId } = require('./pinLinkSql');
const systemSettingService = require('../settings/systemSettingService');
const { deptAccountJoinSql, isDeptAccountJoinedSql } = require('../../utils/deptAccount');
const { dateKey } = require('../../utils/vnDate');
const { utcNowSql, vnParts } = require('../../utils/dbTime');

// Phân hệ Hội nghị tắt (MODULE_SEMINAR = 'false', như middlewares/moduleGuard) ⇒ không tạo
// điểm danh hội nghị từ máy chấm công (H027)
const seminarModuleOn = async () =>
	(await systemSettingService.getValue('MODULE_SEMINAR')) !== 'false';

/** 'HH:mm' → phút trong ngày | null */
const hhmmToMin = (s) => {
	const m = /^(\d{1,2}):(\d{2})/.exec(String(s || ''));
	return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

const SEMINAR_PURPOSES = ['seminar', 'both'];
const isSeminarPurpose = (purpose) => SEMINAR_PURPOSES.includes(purpose);
const seminarDeviceSql = (alias = 'd') => `${alias}.purpose IN ('seminar', 'both')`;

/** PIN trên máy → mã nhân viên (số nguyên dương) | null */
const staffNumberFromPin = (pin) => {
	if (!/^\d{1,9}$/.test(String(pin))) return null;
	const n = Number(pin);
	return n > 0 ? n : null;
};

/**
 * @typedef {{ seminar_id: string, participant_id: string, start_date: any, end_date: any,
 *   start_time: string|null, end_time: string|null, checked_in_at: any }} SeminarCand
 */

/**
 * Chọn hội nghị cho 1 lượt chấm (hàm thuần — test riêng).
 * @param {SeminarCand[]} cands người tham dự
 *   khớp PIN ở các hội nghị có ngày chứa `date`
 * @param {string} date 'YYYY-MM-DD' giờ VN của lượt chấm
 * @param {number} minute phút trong ngày (giờ VN)
 * @returns {SeminarCand|null} ứng viên được chọn
 */
const pickSeminar = (cands, date, minute, { earlyMin }) => {
	let best = null;
	for (const c of cands) {
		const startDate = dateKey(c.start_date);
		const endDate = dateKey(c.end_date) ?? startDate;
		if (!startDate || date < startDate || date > endDate) continue;
		const start = date === startDate ? hhmmToMin(c.start_time) : null;
		const end = date === endDate ? hhmmToMin(c.end_time) : null;
		if (start !== null && minute < start - earlyMin) continue;
		if (end !== null && minute > end) continue;
		// Ưu tiên người chưa điểm danh, rồi hội nghị bắt đầu gần giờ chấm nhất
		const rank = [c.checked_in_at ? 1 : 0, start === null ? 24 * 60 : Math.abs(minute - start)];
		if (!best || rank[0] < best.rank[0] || (rank[0] === best.rank[0] && rank[1] < best.rank[1]))
			best = { c, rank };
	}
	return best?.c ?? null;
};

/**
 * Cách hiểu PIN (H030): mã đã ghép với học viên, hoặc mã học viên (HV + 8 số) CÓ trong trainees,
 * thì chỉ tra theo học viên; còn lại mới hiểu là mã nhân viên. Tránh 1 lượt chấm của học viên
 * HV00000042 được ghi có mặt cho cán bộ mã 42.
 * @param {(tid: string) => Promise<boolean>} traineeExists
 * @returns {Promise<{ tid: string|null, sn: number|null }>}
 */
const interpretPin = async (traineeExists, pin, linkedTraineeId = null) => {
	if (linkedTraineeId) return { tid: linkedTraineeId, sn: null };
	const tid = traineeIdFromPin(pin);
	if (tid && (await traineeExists(tid))) return { tid, sn: null };
	return { tid: null, sn: staffNumberFromPin(pin) };
};

// Học viên có trong trainees không — nhớ trong 1 lô (nhiều lượt chấm cùng PIN)
const traineeExistsCached = (pool) => {
	const cache = new Map();
	return async (tid) => {
		if (!cache.has(tid)) {
			const t = await pool
				.request()
				.input('tid', sql.VarChar(20), tid)
				.query('SELECT id FROM trainees WHERE id = @tid');
			cache.set(tid, t.recordset.length > 0);
		}
		return cache.get(tid);
	};
};

const candidatesFor = async (pool, traineeExists, pin, date, linkedTraineeId = null) => {
	const { sn, tid } = await interpretPin(traineeExists, pin, linkedTraineeId);
	if (!sn && !tid) return [];
	const who = tid
		? 'p.user_id IN (SELECT t.user_id FROM trainees t WHERE t.id = @tid AND t.user_id IS NOT NULL)'
		: `(p.user_id IN (SELECT u.id FROM users u ${deptAccountJoinSql('u')}
                         WHERE u.staff_number = @sn AND u.is_active = 'true'
                           AND NOT ${isDeptAccountJoinedSql('u')})
            OR (p.user_id IS NULL AND p.staff_number = @sn))`;
	const req = pool.request().input('d', sql.Date, date);
	if (sn) req.input('sn', sql.Int, sn);
	if (tid) req.input('tid', sql.VarChar(20), tid);
	return (
		await req.query(`
      SELECT p.id AS participant_id, p.checked_in_at, p.checkin_method,
             s.id AS seminar_id, s.event_type, s.start_date, s.end_date, s.start_time, s.end_time
      FROM seminar_participants p
      JOIN seminars s ON s.id = p.seminar_id
      WHERE s.start_date IS NOT NULL
        AND @d BETWEEN s.start_date AND COALESCE(s.end_date, s.start_date)
        AND ${who}`)
	).recordset;
};

/**
 * Ghép các lượt chấm (đã đọc kèm serial_no, purpose của máy) vào điểm danh hội nghị.
 * Lượt ở máy không dành cho hội nghị / đã ghép rồi thì bỏ qua.
 * @param {{ id: number, pin: string, punched_at: Date, serial_no: string, purpose: string, seminar_id?: string|null, linked_trainee_id?: string|null }[]} punches
 * @returns {Promise<number>} số lượt ghép được
 */
const matchSeminarPunches = async (punches) => {
	const todo = punches.filter((p) => isSeminarPurpose(p.purpose) && !p.seminar_id);
	if (!todo.length) return 0;
	if (!(await seminarModuleOn())) return 0;
	const pool = await getPool();
	const { earlyMin } = await getDeviceSettings();
	// Phương thức theo loại hội nghị — đọc 1 lần / loại trong lô
	const methodCache = new Map();
	const deviceAllowed = async (eventType) => {
		if (!methodCache.has(eventType))
			methodCache.set(eventType, (await attendanceMethods.forSeminarType(eventType)).device);
		return methodCache.get(eventType);
	};
	const traineeExists = traineeExistsCached(pool);
	const touched = new Set();
	let matched = 0;
	for (const punch of [...todo].sort((a, b) => Number(a.punched_at) - Number(b.punched_at))) {
		try {
			const { date, minute } = vnParts(punch.punched_at);
			const cands = [];
			const found = await candidatesFor(
				pool,
				traineeExists,
				punch.pin,
				date,
				punch.linked_trainee_id,
			);
			for (const c of found) if (await deviceAllowed(c.event_type)) cands.push(c);
			const pick = pickSeminar(cands, date, minute, { earlyMin });
			if (!pick) continue;
			// Gắn lượt chấm TRƯỚC, chỉ khi chưa thuộc hội nghị nào (dòng bị khoá — lần nhập từ máy
			// cho hội nghị khác chạy song song không gắn trùng được); không giành được thì không
			// ghi có mặt.
			const ln = await pool
				.request()
				.input('id', sql.BigInt, punch.id)
				.input('sid', sql.VarChar(20), pick.seminar_id)
				.input('pid', sql.VarChar(24), pick.participant_id)
				.query(
					'UPDATE attendance_punches SET seminar_id = @sid, seminar_participant_id = @pid WHERE id = @id AND seminar_id IS NULL RETURNING id',
				);
			if (!ln.recordset.length) continue;
			const upd = await pool
				.request()
				.input('pid', sql.VarChar(24), pick.participant_id)
				.input('at', sql.DateTime2, punch.punched_at)
				.input('tag', sql.VarChar(64), `zk:${punch.serial_no}`).query(`
          UPDATE seminar_participants
          SET checked_in_at = @at, checkin_method = 'device', checkin_device_id = @tag
          WHERE id = @pid
            AND (checked_in_at IS NULL OR (checkin_method = 'device' AND checked_in_at > @at))
          RETURNING id`);
			if (upd.recordset.length) touched.add(pick.seminar_id);
			matched += 1;
		} catch (e) {
			logger.error(`[attendanceDevices] Ghép lượt chấm ${punch.id} vào hội nghị lỗi: ${e.message}`);
		}
	}
	if (touched.size) broadcast('update', { entity: 'seminar' });
	if (matched) broadcast('update', { entity: 'attendance_punch' });
	return matched;
};

const REMATCH_BATCH = 5000;

/**
 * Ghép lại lượt chưa ghép N ngày gần nhất — người tham dự / giờ hội nghị có thể được thêm,
 * sửa sau khi đã chấm, hoặc phương thức vừa được bật lại.
 */
const rematchRecent = async (days = 7) => {
	const pool = await getPool();
	const next = async (after) =>
		(
			await pool.request().input('days', sql.Int, days).input('after', sql.BigInt, after).query(`
      SELECT p.id, p.pin, p.punched_at, p.seminar_id, d.serial_no, d.purpose,
             l.trainee_id AS linked_trainee_id
      FROM attendance_punches p JOIN attendance_devices d ON d.id = p.device_id
      LEFT JOIN attendance_device_pin_links l ON l.id = ${coveringLinkId('p')}
      WHERE ${seminarDeviceSql('d')} AND p.seminar_id IS NULL
        AND p.punched_at >= ${utcNowSql} - make_interval(days => @days) AND p.id > @after
      ORDER BY p.id LIMIT ${REMATCH_BATCH}`)
		).recordset;
	let matched = 0;
	for (let rows = await next(0); rows.length; rows = await next(rows[rows.length - 1].id)) {
		matched += await matchSeminarPunches(rows);
		if (rows.length < REMATCH_BATCH) break;
	}
	return matched;
};

module.exports = {
	matchSeminarPunches,
	rematchRecent,
	pickSeminar,
	staffNumberFromPin,
	isSeminarPurpose,
	seminarDeviceSql,
};
