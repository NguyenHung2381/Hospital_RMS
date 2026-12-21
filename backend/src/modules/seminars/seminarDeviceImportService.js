/**
 * seminarDeviceImportService.js — Lấy danh sách người tham dự hội nghị (CHỈ cán bộ nội viện) từ
 * lượt chấm ở máy chấm công vân tay dành cho hội nghị (attendance_devices.purpose seminar / both).
 *
 * Luồng giống nhập Excel (seminarImportService): dry_run trả bản xem trước, ban tổ chức bỏ chọn
 * người không liên quan rồi xác nhận.
 *   - Lượt chấm trong khoảng giờ (mặc định: ngày / giờ hội nghị, mở sớm theo
 *     DEVICE_CHECKIN_EARLY_MIN) ở các máy được chọn, gom theo mã trên máy (PIN).
 *   - PIN = mã nhân viên ⇒ cán bộ đang làm việc (bỏ tài khoản dùng chung của khoa). Mã học viên /
 *     mã lạ ⇒ "không khớp", không nhập.
 *   - Xác nhận: thêm người chưa có (nội viện, vai trò đại biểu — tập huấn bệnh viện: học viên,
 *     tín chỉ mặc định của hội nghị), đánh dấu điểm danh bằng vân tay cho cả người mới lẫn người
 *     đã có (giờ = lần chấm sớm nhất, không đè QR / quét vé), gắn lượt chấm vào hội nghị
 *     (attendance_punches.seminar_id — như attendanceDevices/seminarPunchMatcher).
 * Chạy lại bao nhiêu lần cũng vậy: người đã có không thêm lại (ux_sp_seminar_user).
 */
const { getPool, sql, jsonValues } = require('../../config/db');
const { broadcast } = require('../events/eventService');
const { httpError } = require('../../utils/httpError');
const { deptAccountJoinSql, isDeptAccountJoinedSql } = require('../../utils/deptAccount');
const attendanceMethods = require('../../utils/attendanceMethods');
const { getDeviceSettings } = require('../../utils/deviceSettings');
const { staffNumberFromPin } = require('../attendanceDevices/seminarPunchMatcher');
const { traineeIdFromPin } = require('../attendanceDevices/iclockProtocol');
const { coveringLinkId } = require('../attendanceDevices/pinLinkSql');
const devicePeople = require('../attendanceDevices/devicePeopleService');
const { norm } = require('../../utils/vietnameseText');
const { dateKey } = require('../../utils/vnDate');
const seminarParticipantService = require('./seminarParticipantService');
const { parseVnWall, vnIso } = require('../../utils/dbTime');

const MAX_WINDOW_DAYS = 31;
const LOCAL_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})$/;

// 'YYYY-MM-DDTHH:mm' giờ VN ⇄ Date
const fromLocal = (s) => {
	const m = LOCAL_RE.exec(String(s || '').trim());
	if (!m) return null;
	const d = parseVnWall(m[1], `${m[2]}:${m[3]}`);
	return Number.isNaN(d.getTime()) ? null : d;
};
const toLocal = (d) => vnIso(d, 16);
const hhmm = (s) =>
	/^\d{1,2}:\d{2}/.test(String(s || '')) ? String(s).slice(0, 5).padStart(5, '0') : null;

/**
 * Khoảng giờ mặc định của hội nghị (hàm thuần): từ giờ bắt đầu − sớm (không ghi giờ: 00:00) ngày
 * đầu tới giờ kết thúc (không ghi giờ: 23:59) ngày cuối. null nếu hội nghị chưa có ngày.
 */
const defaultWindow = (seminar, earlyMin) => {
	const start = dateKey(seminar.start_date);
	if (!start) return null;
	const end = dateKey(seminar.end_date) ?? start;
	const from = fromLocal(`${start}T${hhmm(seminar.start_time) ?? '00:00'}`);
	const to = fromLocal(`${end}T${hhmm(seminar.end_time) ?? '23:59'}`);
	if (hhmm(seminar.start_time)) from.setTime(from.getTime() - earlyMin * 60000);
	// Phút cuối tính trọn (23:59:59)
	to.setTime(to.getTime() + 59999);
	return { from, to };
};

const loadSeminar = async (pool, id) => {
	const s = (
		await pool.request().input('id', sql.VarChar(20), id).query(`
      SELECT id, title, event_type, scope, start_date, end_date, start_time, end_time,
             grants_cme, cme_default_credits
      FROM seminars WHERE id = @id`)
	).recordset[0];
	if (!s) throw httpError(404, 'Hội thảo/hội nghị không tồn tại.');
	return s;
};

// Máy đang hoạt động dùng cho hội nghị
const loadDevices = async (pool) =>
	(
		await pool.request().query(`
      SELECT id, COALESCE(name, serial_no) AS name, serial_no, purpose, last_seen_at
      FROM attendance_devices
      WHERE status = 'active' AND purpose IN ('seminar', 'both')
      ORDER BY COALESCE(name, serial_no)`)
	).recordset;

// Lượt chấm gom theo PIN: lần đầu / lần cuối / số lượt / id lượt / máy của lần đầu /
// có lượt nào thuộc mã đã ghép với học viên (attendance_device_pin_links) không
const loadPunchGroups = async (pool, deviceIds, from, to) =>
	(
		await pool
			.request()
			.input('devices', sql.NVarChar(sql.MAX), JSON.stringify(deviceIds))
			.input('from', sql.DateTime2, from)
			.input('to', sql.DateTime2, to).query(`
      SELECT p.pin, MIN(p.punched_at) AS first_at, MAX(p.punched_at) AS last_at,
             CAST(COUNT(*) AS int) AS punches, jsonb_agg(p.id ORDER BY p.punched_at) AS ids,
             (array_agg(d.serial_no ORDER BY p.punched_at))[1] AS first_serial,
             bool_or(l.trainee_id IS NOT NULL) AS trainee_linked
      FROM attendance_punches p
      JOIN attendance_devices d ON d.id = p.device_id
      LEFT JOIN attendance_device_pin_links l ON l.id = ${coveringLinkId('p')}
      WHERE p.device_id IN ${jsonValues('@devices', { type: 'INT' })}
        AND p.punched_at >= @from AND p.punched_at <= @to
      GROUP BY p.pin
      ORDER BY MIN(p.punched_at)`)
	).recordset;

// Cán bộ đang làm việc theo mã nhân viên (bỏ tài khoản dùng chung của khoa)
const loadStaff = async (pool, staffNumbers) => {
	if (!staffNumbers.length) return new Map();
	const r = await pool.request().input('sns', sql.NVarChar(sql.MAX), JSON.stringify(staffNumbers))
		.query(`
      SELECT u.id, u.full_name, u.staff_number, u.date_of_birth, d.name AS department_name
      FROM users u
      LEFT JOIN departments d ON d.id = u.department_id
      ${deptAccountJoinSql('u')}
      WHERE u.is_active = 'true' AND NOT ${isDeptAccountJoinedSql('u')}
        AND u.staff_number IN ${jsonValues('@sns', { type: 'INT' })}`);
	return new Map(r.recordset.map((u) => [Number(u.staff_number), u]));
};

/**
 * PIN của học viên — cùng cách hiểu với seminarPunchMatcher.interpretPin (H030): mã đã ghép với
 * học viên, hoặc 8 số mà HV + 8 số có trong trainees. Những PIN này không được hiểu là mã NV
 * (PIN 00000042 của học viên không thành cán bộ mã 42).
 * @returns {Promise<Set<string>>}
 */
const loadTraineePins = async (pool, groups) => {
	const pins = new Set(groups.filter((g) => g.trainee_linked).map((g) => String(g.pin)));
	const tids = groups
		.filter((g) => !pins.has(String(g.pin)))
		.map((g) => traineeIdFromPin(g.pin))
		.filter(Boolean);
	if (tids.length) {
		const r = await pool
			.request()
			.input('tids', sql.NVarChar(sql.MAX), JSON.stringify(tids))
			.query(`SELECT id FROM trainees WHERE id IN ${jsonValues('@tids')}`);
		for (const t of r.recordset) pins.add(String(t.id).slice(2));
	}
	return pins;
};

const loadParticipants = async (pool, seminarId) =>
	(
		await pool.request().input('sid', sql.VarChar(20), seminarId).query(`
      SELECT id, user_id, staff_number, full_name, checked_in_at, checkin_method
      FROM seminar_participants WHERE seminar_id = @sid`)
	).recordset;

// jsonb_agg: driver trả mảng hoặc chuỗi JSON tùy cấu hình kiểu — nhận cả hai
const parseIds = (v) => {
	let arr = v;
	if (typeof v === 'string') {
		try {
			arr = JSON.parse(v);
		} catch {
			arr = [];
		}
	}
	return (Array.isArray(arr) ? arr : []).map(Number).filter(Number.isFinite);
};

/**
 * Ghép nhóm lượt chấm với cán bộ / người đã có (hàm thuần — test riêng).
 * @returns {{ pin, first_at, last_at, punches, ids, first_serial, status: 'new'|'existing'|'unmatched',
 *   reason?: string, user: any, participant: any, device_name?: string|null }[]}
 */
const classify = (groups, staffBySn, participants, traineePins = new Set()) => {
	const byUser = new Map(participants.filter((p) => p.user_id).map((p) => [p.user_id, p]));
	// Dòng CHƯA gắn tài khoản (nhập Excel / thêm tay) theo mã NV ghi trên dòng. Dòng đã gắn tài
	// khoản khác thì không bao giờ khớp theo mã: mã NV có thể đã đổi chủ.
	/** @type {Map<number, any[]>} */
	const unlinkedBySn = new Map();
	for (const p of participants)
		if (!p.user_id && p.staff_number != null) {
			const k = Number(p.staff_number);
			unlinkedBySn.set(k, [...(unlinkedBySn.get(k) ?? []), p]);
		}
	// Chỉ nhận dòng chưa gắn tài khoản khi họ tên khớp cán bộ (bỏ dấu / hoa thường) — tránh ghi
	// lượt chấm của A vào hồ sơ cũ của B đang mang cùng mã.
	const unlinkedFor = (user, sn) => {
		const same = (unlinkedBySn.get(sn) ?? []).filter(
			(p) => norm(p.full_name) === norm(user.full_name),
		);
		return same.length === 1 ? same[0] : null;
	};
	return groups.map((g) => {
		const isTrainee = traineePins.has(String(g.pin));
		const sn = isTrainee ? null : staffNumberFromPin(g.pin);
		const user = sn != null ? (staffBySn.get(sn) ?? null) : null;
		const participant = user ? (byUser.get(user.id) ?? unlinkedFor(user, sn)) : null;
		const base = {
			pin: g.pin,
			first_at: g.first_at,
			last_at: g.last_at,
			punches: g.punches,
			ids: parseIds(g.ids),
			first_serial: g.first_serial,
			user: user && {
				id: user.id,
				full_name: user.full_name,
				staff_number: user.staff_number,
				department_name: user.department_name ?? null,
				date_of_birth: user.date_of_birth ?? null,
			},
			participant: participant && {
				id: participant.id,
				full_name: participant.full_name,
				checked_in_at: participant.checked_in_at,
				checkin_method: participant.checkin_method,
			},
		};
		if (participant) return { ...base, status: 'existing' };
		if (user) return { ...base, status: 'new' };
		return {
			...base,
			status: 'unmatched',
			reason: isTrainee
				? 'Mã học viên — chỉ nhập cán bộ nội viện'
				: sn == null
					? 'Mã trên máy không phải mã nhân viên'
					: 'Không có cán bộ đang làm việc mang mã nhân viên này',
		};
	});
};

// Bỏ trường nội bộ khỏi dòng xem trước
const publicRow = ({ ids: _ids, first_serial: _serial, user, ...r }) => ({
	...r,
	user: user && { ...user, date_of_birth: undefined },
});

/**
 * Giới hạn khoảng lấy lượt chấm của hội nghị có ngày (H032): từ 00:00 ngày đầu (hoặc giờ bắt đầu
 * − DEVICE_CHECKIN_EARLY_MIN nếu sớm hơn) tới hết ngày cuối. Khoảng ngoài các ngày đó không
 * phải lượt chấm dự hội nghị — trước đây import-device (quyền seminars:import) nhận khoảng tuỳ ý
 * ≤ 31 ngày và ghi điểm danh 'device'. null = hội nghị chưa có ngày (giữ giới hạn 31 ngày).
 */
const allowedWindow = (seminar, earlyMin) => {
	const def = defaultWindow(seminar, earlyMin);
	if (!def) return null;
	const start = dateKey(seminar.start_date);
	const end = dateKey(seminar.end_date) ?? start;
	const dayStart = fromLocal(`${start}T00:00`);
	const dayEnd = fromLocal(`${end}T23:59`);
	dayEnd.setTime(dayEnd.getTime() + 59999);
	return {
		from: new Date(Math.min(Number(def.from), Number(dayStart))),
		to: new Date(Math.max(Number(def.to), Number(dayEnd))),
	};
};

const resolveWindow = (seminar, earlyMin, input) => {
	const def = defaultWindow(seminar, earlyMin);
	let from = input.from ? fromLocal(input.from) : def?.from;
	let to = input.to ? fromLocal(input.to) : def?.to;
	if (input.from && !from) throw httpError(400, 'Thời gian bắt đầu không hợp lệ.');
	if (input.to && !to) throw httpError(400, 'Thời gian kết thúc không hợp lệ.');
	const allowed = allowedWindow(seminar, earlyMin);
	let clamped = false;
	if (allowed && from && to) {
		if (from < allowed.from) [from, clamped] = [allowed.from, true];
		if (to > allowed.to) [to, clamped] = [allowed.to, true];
		if (to <= from) throw httpError(400, 'Khoảng thời gian nằm ngoài ngày diễn ra hội nghị.');
	}
	if (!from || !to)
		throw httpError(
			400,
			'Hội nghị chưa có ngày diễn ra — hãy chọn khoảng thời gian lấy lượt chấm.',
		);
	if (to <= from) throw httpError(400, 'Thời gian kết thúc phải sau thời gian bắt đầu.');
	if (Number(to) - Number(from) > MAX_WINDOW_DAYS * 86400000)
		throw httpError(400, `Khoảng thời gian tối đa ${MAX_WINDOW_DAYS} ngày.`);
	return { from, to, clamped };
};

/**
 * @param {{ seminar_id: string, dry_run?: boolean, from?: string, to?: string,
 *   device_ids?: number[], pins?: string[] }} input  from/to: 'YYYY-MM-DDTHH:mm' giờ VN;
 *   pins: mã cần THÊM khi xác nhận (bỏ trống = mọi người khớp được)
 */
const importFromDevice = async (input, actorId) => {
	const pool = await getPool();
	const seminar = await loadSeminar(pool, input.seminar_id);
	// Các lần tải độc lập (chỉ đọc, trên pool) chạy song song
	const [{ earlyMin }, methods, devices] = await Promise.all([
		getDeviceSettings(),
		attendanceMethods.forSeminarType(seminar.event_type),
		loadDevices(pool),
	]);
	const window = resolveWindow(seminar, earlyMin, input);

	const wanted =
		Array.isArray(input.device_ids) && input.device_ids.length
			? new Set(input.device_ids.map(Number))
			: null;
	const deviceIds = devices.map((d) => d.id).filter((id) => !wanted || wanted.has(id));

	const groups = deviceIds.length
		? await loadPunchGroups(pool, deviceIds, window.from, window.to)
		: [];
	const traineePins = await loadTraineePins(pool, groups);
	const sns = [
		...new Set(
			groups
				.filter((g) => !traineePins.has(String(g.pin)))
				.map((g) => staffNumberFromPin(g.pin))
				.filter((n) => n != null),
		),
	];
	const [staffBySn, current] = await Promise.all([
		loadStaff(pool, sns),
		loadParticipants(pool, seminar.id),
	]);
	const rows = classify(groups, staffBySn, current, traineePins);
	// Tên khai trên máy — giúp nhận ra mã không khớp (devicePeopleService)
	const deviceNames = await devicePeople.namesFor(
		deviceIds,
		rows.map((r) => r.pin),
	);
	for (const r of rows) r.device_name = deviceNames.get(r.pin) ?? null;

	const warnings = [];
	if (window.clamped)
		warnings.push(
			'Chỉ lấy lượt chấm trong ngày diễn ra hội nghị — khoảng thời gian đã được thu lại.',
		);
	if (!devices.length)
		warnings.push(
			'Chưa có máy chấm công nào dùng cho hội nghị (trang Máy chấm công → mục đích "Hội nghị").',
		);
	if (!methods.device)
		warnings.push(
			'Phương thức "Máy chấm công vân tay" đang tắt cho loại hội nghị này (Cấu hình hệ thống → Điểm danh) — chỉ xem được, không nhập được.',
		);
	const summary = {
		new: rows.filter((r) => r.status === 'new').length,
		existing: rows.filter((r) => r.status === 'existing').length,
		unmatched: rows.filter((r) => r.status === 'unmatched').length,
		punches: rows.reduce((n, r) => n + r.punches, 0),
	};
	const meta = {
		from: toLocal(window.from),
		to: toLocal(new Date(window.to.getTime() - 59999)),
		devices: devices.map((d) => ({ ...d, selected: deviceIds.includes(d.id) })),
		method_enabled: methods.device,
		summary,
		warnings,
	};
	if (input.dry_run) return { dry_run: true, ...meta, rows: rows.map(publicRow) };

	await attendanceMethods.assertSeminar(seminar.id, 'device');
	const pick = Array.isArray(input.pins) ? new Set(input.pins.map(String)) : null;
	const toAdd = rows.filter((r) => r.status === 'new' && (!pick || pick.has(r.pin)));
	const addedRows = new Set(toAdd);
	const participationType =
		seminar.event_type === 'training' && seminar.scope === 'hosted' ? 'trainee' : 'attendee';
	const { inserted } = await seminarParticipantService.bulkAdd(
		seminar.id,
		toAdd.map((r) => ({
			user_id: r.user.id,
			full_name: r.user.full_name,
			staff_number: r.user.staff_number,
			dob: r.user.date_of_birth,
			department_raw: r.user.department_name,
			source: 'internal',
			participation_type: participationType,
			cme_credits: seminar.grants_cme ? seminar.cme_default_credits : null,
			notes: 'Nhập từ máy chấm công',
		})),
		actorId,
	);

	// Người vừa thêm + người đã có: gắn lượt chấm vào hội nghị, rồi điểm danh bằng vân tay.
	// Gắn TRƯỚC: câu UPDATE ... seminar_id IS NULL khoá dòng, nên khi hai hội nghị (khoảng giờ
	// giao nhau) cùng nhập một lượt chấm thì chỉ một bên giành được. Điểm danh chỉ theo lượt
	// đang thuộc CHÍNH người này ở hội nghị này (kể cả lượt đã gắn ở lần nhập trước) — bên
	// không giành được lượt nào thì không ghi có mặt.
	const participants = await loadParticipants(pool, seminar.id);
	const pidByUser = new Map(participants.filter((p) => p.user_id).map((p) => [p.user_id, p.id]));
	let checkedIn = 0;
	let linked = 0;
	for (const r of rows) {
		const added = addedRows.has(r);
		const pid = r.participant?.id ?? (added ? pidByUser.get(r.user.id) : null);
		if (!pid) continue;
		const ln = await pool
			.request()
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(r.ids))
			.input('sid', sql.VarChar(20), seminar.id)
			.input('pid', sql.VarChar(24), pid).query(`
        UPDATE attendance_punches SET seminar_id = @sid, seminar_participant_id = @pid
        WHERE id IN ${jsonValues('@ids', { type: 'BIGINT' })} AND seminar_id IS NULL
        RETURNING id`);
		linked += ln.recordset.length;
		const own = (
			await pool
				.request()
				.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(r.ids))
				.input('sid', sql.VarChar(20), seminar.id)
				.input('pid', sql.VarChar(24), pid).query(`
        SELECT p.punched_at, d.serial_no
        FROM attendance_punches p JOIN attendance_devices d ON d.id = p.device_id
        WHERE p.id IN ${jsonValues('@ids', { type: 'BIGINT' })}
          AND p.seminar_id = @sid AND p.seminar_participant_id = @pid
        ORDER BY p.punched_at
        LIMIT 1`)
		).recordset[0];
		if (!own) continue;
		const upd = await pool
			.request()
			.input('pid', sql.VarChar(24), pid)
			.input('at', sql.DateTime2, new Date(own.punched_at))
			.input('tag', sql.VarChar(64), `zk:${own.serial_no}`).query(`
        UPDATE seminar_participants
        SET checked_in_at = @at, checkin_method = 'device', checkin_device_id = @tag
        WHERE id = @pid
          AND (checked_in_at IS NULL OR (checkin_method = 'device' AND checked_in_at > @at))
        RETURNING id`);
		checkedIn += upd.recordset.length;
	}
	broadcast('update', { entity: 'seminar' });
	if (linked) broadcast('update', { entity: 'attendance_punch' });
	return { dry_run: false, inserted, checked_in: checkedIn, linked_punches: linked, warnings };
};

module.exports = {
	importFromDevice,
	classify,
	defaultWindow,
	allowedWindow,

	toLocal,
};
