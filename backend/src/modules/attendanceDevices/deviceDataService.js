// Dữ liệu ĐANG CÓ trên 1 máy chấm công (2027-02-02_nguoi_dung_tren_may_va_xoa_du_lieu_may.sql):
//   - Người dùng trên máy: mọi mã máy đã gửi lên (lệnh CHECK — máy gửi lại toàn bộ người dùng +
//     vân tay) và mọi học viên hệ thống đã đẩy xuống; kèm khớp học viên / cán bộ, số vân tay,
//     quyền trên máy, lượt chấm gần nhất.
//   - Xoá người dùng khỏi máy (DATA DELETE USERINFO). Mã là học viên ⇒ ghi chặn
//     (attendance_device_blocks): đồng bộ không đẩy lại học viên đó xuống máy này tới khi bấm
//     "Đẩy lại" — không thì deviceSyncService thêm lại sau vài giây.
//   - Xoá lượt chấm trong bộ nhớ máy (CLEAR LOG) / xoá sạch máy (CLEAR DATA). Lượt chấm đã nhận
//     về hệ thống (attendance_punches) giữ nguyên. Xoá sạch xong hệ thống tự đẩy lại học viên đang
//     học, trừ khi chọn chặn luôn.
// Lệnh xuống máy đi qua hàng đợi (deviceCommandService, created_by = người bấm); máy báo xong
// thì deviceSyncService.applyCompleted cập nhật danh sách. Mọi request đã có nhật ký hoạt động.
const { getPool, sql, withTransaction, jsonValues } = require('../../config/db');
const { httpError } = require('../../utils/httpError');
const protocol = require('./iclockProtocol');
const commands = require('./deviceCommandService');
const sync = require('./deviceSyncService');
const { getDeviceSettings } = require('../../utils/deviceSettings');
const { desiredTrainees } = require('./desiredTrainees');
const { isTrainingPurpose } = require('./devicePurpose');
const { utcNowSql } = require('../../utils/dbTime');

const PIN_RE = /^[0-9A-Za-z]{1,24}$/;
const MAX_DELETE = 500;
// Máy hỏi lệnh ≈ 10–30 giây/lần; quá số phút này coi như mất kết nối ⇒ không cho xoá
const ONLINE_MIN = 10;
// Quyền "quản trị máy" (Pri) — xoá hết quản trị thì ai cũng vào được menu máy
const ADMIN_PRIVILEGE = 14;

const deviceLabelOf = (d) => d.name || d.serial_no;

const loadDevice = async (runner, id) => {
	const d = (
		await runner.request().input('id', sql.Int, id).input('online', sql.Int, ONLINE_MIN).query(`
      SELECT id, serial_no, name, status, purpose, push_version, user_count, fp_count, att_count,
             last_seen_at, log_cleared_at, data_cleared_at,
             COALESCE(last_seen_at > ${utcNowSql} - make_interval(mins => @online), false) AS online
      FROM attendance_devices WHERE id = @id`)
	).recordset[0];
	if (!d) throw httpError(404, 'Không tìm thấy máy chấm công');
	return { ...d, online: d.online === true || d.online === 'true' };
};

const requireUsable = (d) => {
	if (d.status !== 'active') throw httpError(409, 'Máy chưa được duyệt hoặc đang tắt');
	if (!d.online)
		throw httpError(
			409,
			`Máy đang mất kết nối (quá ${ONLINE_MIN} phút chưa liên lạc) — lệnh sẽ không tới máy. Kiểm tra máy rồi thử lại.`,
		);
};

/** Mã trong lệnh xoá người dùng (DATA DELETE USERINFO PIN=… / DATA DEL_USER PIN=…) */
const pinOfCommand = (command) => /\bPIN=([^\t\s]+)/.exec(command || '')?.[1] ?? null;

/** Lệnh còn chờ máy nhận / làm của 1 máy */
const pendingCommands = async (runner, deviceId) =>
	(
		await runner
			.request()
			.input('id', sql.Int, deviceId)
			.query(
				"SELECT kind, trainee_id, command FROM attendance_device_commands WHERE device_id = @id AND status IN ('pending', 'sent')",
			)
	).recordset;

/**
 * Trạng thái của 1 người trên máy (hàm thuần — test riêng).
 * @returns {'deleting'|'blocked'|'pushing'|'stale'|'ok'}
 */
const personState = (p) => {
	if (p.deleting) return 'deleting';
	if (p.blocked && !p.on_device && !p.managed) return 'blocked';
	if (p.pushing) return 'pushing';
	if (p.stale) return 'stale';
	return 'ok';
};

/**
 * Toàn bộ người dùng trên máy + số liệu máy.
 * @param {number} deviceId
 */
const listPeople = async (deviceId) => {
	const pool = await getPool();
	const device = await loadDevice(pool, deviceId);
	const settings = await getDeviceSettings();
	const [rows, pending, desired, meta] = await Promise.all([
		pool.request().input('id', sql.Int, deviceId).query(`
      WITH pins AS (
        SELECT pin FROM attendance_device_people WHERE device_id = @id
        UNION SELECT pin FROM attendance_device_users WHERE device_id = @id
        UNION SELECT substring(b.trainee_id FROM 3) FROM attendance_device_blocks b
          WHERE b.device_id = @id AND b.trainee_id ~ '^HV[0-9]{8}$'
      )
      SELECT x.pin, pp.name AS device_name, pp.privilege, pp.finger_indexes, pp.updated_at AS reported_at,
             (pp.pin IS NOT NULL) AS on_device,
             u.trainee_id AS managed_trainee_id, u.synced_at, u.fp_hashes,
             l.trainee_id AS linked_trainee_id,
             t.id AS trainee_id, t.full_name AS trainee_name,
             st.full_name AS staff_name,
             b.created_at AS blocked_at,
             (SELECT MAX(p.punched_at) FROM attendance_punches p WHERE p.device_id = @id AND p.pin = x.pin) AS last_punch_at
      FROM pins x
      LEFT JOIN attendance_device_people pp ON pp.device_id = @id AND pp.pin = x.pin
      LEFT JOIN attendance_device_users u ON u.device_id = @id AND u.pin = x.pin
      LEFT JOIN attendance_device_pin_links l ON l.device_id = @id AND l.pin = x.pin AND l.old_deleted_at IS NULL
      LEFT JOIN trainees t ON t.id = COALESCE(u.trainee_id, l.trainee_id,
                                              CASE WHEN x.pin ~ '^[0-9]{8}$' THEN 'HV' || x.pin END)
      LEFT JOIN attendance_device_blocks b ON b.device_id = @id AND b.trainee_id = t.id
                                          AND (u.trainee_id IS NOT NULL OR l.pin IS NULL)
      LEFT JOIN LATERAL (
        SELECT us.full_name FROM users us
        WHERE us.staff_number = CASE WHEN x.pin ~ '^[0-9]{1,9}$' THEN CAST(x.pin AS integer) END
        LIMIT 1
      ) st ON TRUE
      ORDER BY x.pin`),
		pendingCommands(pool, deviceId),
		desiredTrainees(pool, settings.cleanupDays),
		pool
			.request()
			.input('id', sql.Int, deviceId)
			.input('cmd', sql.VarChar(20), protocol.CHECK_COMMAND).query(`
        SELECT (SELECT MAX(updated_at) FROM attendance_device_people WHERE device_id = @id) AS people_updated_at,
               (SELECT MAX(sent_at) FROM attendance_device_commands
                 WHERE device_id = @id AND command = @cmd AND status = 'done') AS last_check_sent_at,
               (SELECT COUNT(*) FROM attendance_punches WHERE device_id = @id) AS received_punches,
               (SELECT MAX(received_at) FROM attendance_punches WHERE device_id = @id) AS last_received_at`),
	]);
	const m = meta.recordset[0];
	const deleting = new Set(
		pending.filter((c) => c.kind === 'user_delete').map((c) => pinOfCommand(c.command)),
	);
	const pushing = new Set(pending.filter((c) => c.kind === 'user_upsert').map((c) => c.trainee_id));
	const kinds = new Set(pending.map((c) => c.kind));
	const checkPending = pending.some((c) => c.command === protocol.CHECK_COMMAND);
	const wanted = new Set(isTrainingPurpose(device.purpose) ? desired.map((d) => d.trainee_id) : []);
	const lastCheck = m.last_check_sent_at ? new Date(m.last_check_sent_at).getTime() : null;
	const people = rows.recordset.map((r) => {
		const fingers = new Set((r.finger_indexes || []).map(Number));
		for (const k of Object.keys(parseJson(r.fp_hashes))) fingers.add(Number(k));
		// trainee: mã học viên (hệ thống đẩy / 8 số của mã HV) · linked: mã cũ đã ghép với học viên
		const match = r.managed_trainee_id
			? 'trainee'
			: r.linked_trainee_id
				? 'linked'
				: r.trainee_id
					? 'trainee'
					: null;
		const p = {
			pin: r.pin,
			device_name: r.device_name ?? null,
			is_admin: Number(r.privilege) === ADMIN_PRIVILEGE,
			fingers: fingers.size,
			on_device: r.on_device === true || r.on_device === 'true',
			reported_at: r.reported_at ?? null,
			managed: !!r.managed_trainee_id,
			synced_at: r.synced_at ?? null,
			trainee_id: r.trainee_id ?? null,
			trainee_name: r.trainee_name ?? null,
			match,
			staff_name: r.staff_name ?? null,
			blocked: !!r.blocked_at,
			blocked_at: r.blocked_at ?? null,
			// Học viên đang học ⇒ hệ thống muốn có trên máy (xoá thì bị chặn đồng bộ)
			wanted: match === 'trainee' && wanted.has(r.trainee_id),
			deleting: deleting.has(r.pin),
			pushing: !!r.trainee_id && pushing.has(r.trainee_id),
			// Lần lấy danh sách gần nhất máy không gửi mã này (có thể đã bị xoá thẳng trên máy)
			stale:
				!!lastCheck &&
				!checkPending &&
				r.reported_at !== null &&
				r.reported_at !== undefined &&
				new Date(r.reported_at).getTime() < lastCheck,
			last_punch_at: r.last_punch_at ?? null,
		};
		return { ...p, state: personState(p) };
	});
	return {
		device: {
			id: device.id,
			status: device.status,
			online: device.online,
			last_seen_at: device.last_seen_at,
			user_count: device.user_count,
			fp_count: device.fp_count,
			att_count: device.att_count,
			log_cleared_at: device.log_cleared_at,
			data_cleared_at: device.data_cleared_at,
		},
		people_updated_at: m.people_updated_at ?? null,
		check_pending: checkPending,
		clear_log_pending: kinds.has('clear_log'),
		clear_data_pending: kinds.has('clear_data'),
		attlog_query_pending: kinds.has('query_attlog'),
		received_punches: Number(m.received_punches),
		last_received_at: m.last_received_at ?? null,
		people,
	};
};

const parseJson = (s) => {
	try {
		const o = JSON.parse(s || '{}');
		return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
	} catch {
		return {};
	}
};

/** Máy gửi lại toàn bộ người dùng + vân tay (lệnh CHECK) */
const refreshPeople = async (deviceId, actorId) => {
	const pool = await getPool();
	const d = await loadDevice(pool, deviceId);
	if (d.status !== 'active') throw httpError(409, 'Máy chưa được duyệt hoặc đang tắt');
	return commands.queueCheck(deviceId, actorId);
};

/**
 * Xoá người dùng khỏi máy. Mã là học viên (hệ thống đẩy, mã HV, hoặc đã ghép) ⇒ chặn đồng bộ
 * học viên đó trên máy này.
 * @param {number} deviceId
 * @param {string[]} pins
 * @param {string|null} actorId
 */
const deletePeople = async (deviceId, pins, actorId) => {
	const list = [...new Set((pins || []).map((p) => String(p).trim()))];
	if (!list.length) throw httpError(400, 'Chọn ít nhất 1 người');
	if (list.length > MAX_DELETE) throw httpError(400, `Tối đa ${MAX_DELETE} người mỗi lần`);
	if (list.some((p) => !PIN_RE.test(p))) throw httpError(400, 'Mã trên máy không hợp lệ');
	return withTransaction(async (tx) => {
		const device = await loadDevice(tx, deviceId);
		requireUsable(device);
		const pending = await pendingCommands(tx, deviceId);
		if (pending.some((c) => c.kind === 'clear_data'))
			throw httpError(409, 'Máy đang chờ xoá sạch — đợi lệnh đó xong');
		const deleting = new Set(
			pending.filter((c) => c.kind === 'user_delete').map((c) => pinOfCommand(c.command)),
		);
		const rows = (
			await tx
				.request()
				.input('id', sql.Int, deviceId)
				.input('pins', sql.NVarChar(sql.MAX), JSON.stringify(list)).query(`
          SELECT j.value AS pin, u.trainee_id AS managed, l.trainee_id AS linked, t.id AS hv
          FROM ${jsonValues('@pins', { type: 'VARCHAR(24)' })} j
          LEFT JOIN attendance_device_users u ON u.device_id = @id AND u.pin = j.value
          LEFT JOIN attendance_device_pin_links l ON l.device_id = @id AND l.pin = j.value AND l.old_deleted_at IS NULL
          LEFT JOIN trainees t ON j.value ~ '^[0-9]{8}$' AND t.id = 'HV' || j.value`)
		).recordset;
		const cmds = [];
		const blocks = [];
		let skipped = 0;
		for (const r of rows) {
			if (deleting.has(r.pin)) {
				skipped += 1;
				continue;
			}
			// Mã cũ đã ghép (không phải mã học viên): xoá mã đó thôi, mã học viên trên máy giữ
			const traineeId = r.managed || (r.linked ? null : r.hv) || null;
			if (traineeId) blocks.push(traineeId);
			cmds.push({
				kind: 'user_delete',
				traineeId,
				command: protocol.formatUserDelete({ pin: r.pin, pushVersion: device.push_version }),
			});
		}
		if (blocks.length) {
			await tx
				.request()
				.input('id', sql.Int, deviceId)
				.input('actor', sql.VarChar(20), actorId)
				.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(blocks)).query(`
          INSERT INTO attendance_device_blocks (device_id, trainee_id, created_by)
          SELECT @id, j.value, @actor FROM ${jsonValues('@ids', { type: 'VARCHAR(20)' })} j
          ON CONFLICT (device_id, trainee_id) DO NOTHING`);
			// Lệnh thêm / chép vân tay còn chờ của các học viên này không còn ý nghĩa
			await tx
				.request()
				.input('id', sql.Int, deviceId)
				.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(blocks)).query(`
          UPDATE attendance_device_commands SET status = 'cancelled'
          WHERE device_id = @id AND status = 'pending' AND kind IN ('user_upsert', 'fp_upsert')
            AND trainee_id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`);
		}
		await commands.enqueue(deviceId, cmds, actorId, tx);
		return { queued: cmds.length, blocked: blocks.length, skipped };
	});
};

/**
 * Bỏ chặn ⇒ đồng bộ đẩy lại học viên xuống máy (nếu còn đang học).
 * @param {number} deviceId
 * @param {string[]} traineeIds
 */
const unblock = async (deviceId, traineeIds, actorId) => {
	const pool = await getPool();
	await loadDevice(pool, deviceId);
	const ids = [...new Set(traineeIds || [])];
	if (!ids.length) throw httpError(400, 'Chọn ít nhất 1 học viên');
	const r = await pool
		.request()
		.input('id', sql.Int, deviceId)
		.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)).query(`
      DELETE FROM attendance_device_blocks
      WHERE device_id = @id AND trainee_id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}
      RETURNING trainee_id`);
	const { queued } = await sync.reconcile({ deviceId, actorId });
	return { unblocked: r.recordset.length, queued };
};

/** Xoá lượt chấm trong bộ nhớ máy. Lượt đã về hệ thống giữ nguyên. */
const clearLog = async (deviceId, actorId) =>
	withTransaction(async (tx) => {
		const device = await loadDevice(tx, deviceId);
		requireUsable(device);
		const kinds = new Set((await pendingCommands(tx, deviceId)).map((c) => c.kind));
		if (kinds.has('clear_log') || kinds.has('clear_data'))
			throw httpError(409, 'Đã có lệnh xoá đang chờ máy nhận');
		// Máy đang gửi lại lượt chấm theo lệnh "Kéo lượt chấm cũ" ⇒ xoá lúc này có thể mất lượt
		if (kinds.has('query_attlog'))
			throw httpError(409, 'Máy đang gửi lại lượt chấm cũ — đợi lệnh kéo lượt chấm xong rồi xoá');
		await commands.enqueue(
			deviceId,
			[{ kind: 'clear_log', command: protocol.CLEAR_LOG_COMMAND }],
			actorId,
			tx,
		);
		return { queued: 1 };
	});

/**
 * Xoá sạch máy: người dùng, vân tay, lượt chấm. confirm phải đúng tên máy (chặn gọi nhầm).
 * blockTrainees ⇒ chặn luôn học viên đang học trên máy này (máy trống hẳn); không thì hệ
 * thống đẩy lại họ ngay khi máy báo xoá xong.
 * @param {number} deviceId
 * @param {{ confirm: string, blockTrainees?: boolean }} opts
 */
const clearData = async (deviceId, { confirm, blockTrainees = false }, actorId) => {
	const settings = await getDeviceSettings();
	return withTransaction(async (tx) => {
		const device = await loadDevice(tx, deviceId);
		if (String(confirm ?? '').trim() !== deviceLabelOf(device))
			throw httpError(400, `Gõ đúng tên máy "${deviceLabelOf(device)}" để xác nhận`);
		requireUsable(device);
		const kinds = new Set((await pendingCommands(tx, deviceId)).map((c) => c.kind));
		if (kinds.has('clear_data')) throw httpError(409, 'Lệnh xoá sạch máy đang chờ máy nhận');
		if (kinds.has('query_attlog'))
			throw httpError(409, 'Máy đang gửi lại lượt chấm cũ — đợi lệnh kéo lượt chấm xong rồi xoá');
		// Lệnh thêm / xoá người, chép vân tay còn chờ: máy sắp trống, làm cũng bằng thừa
		await commands.cancelPending(
			deviceId,
			['user_upsert', 'fp_upsert', 'user_delete', 'clear_log'],
			tx,
		);
		let blocked = 0;
		if (blockTrainees && isTrainingPurpose(device.purpose)) {
			const ids = (await desiredTrainees(tx, settings.cleanupDays)).map((d) => d.trainee_id);
			if (ids.length) {
				const r = await tx
					.request()
					.input('id', sql.Int, deviceId)
					.input('actor', sql.VarChar(20), actorId)
					.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids)).query(`
            INSERT INTO attendance_device_blocks (device_id, trainee_id, created_by)
            SELECT @id, j.value, @actor FROM ${jsonValues('@ids', { type: 'VARCHAR(20)' })} j
            ON CONFLICT (device_id, trainee_id) DO NOTHING
            RETURNING trainee_id`);
				blocked = r.recordset.length;
			}
		}
		await commands.enqueue(
			deviceId,
			[{ kind: 'clear_data', command: protocol.CLEAR_DATA_COMMAND }],
			actorId,
			tx,
		);
		return { queued: 1, blocked };
	});
};

module.exports = {
	listPeople,
	refreshPeople,
	deletePeople,
	unblock,
	clearLog,
	clearData,
	personState,
};
