// Hàng đợi lệnh gửi xuống máy chấm công. Máy tự hỏi /iclock/getrequest (≈10–30 giây/lần),
// server trả các lệnh 'pending' (đánh dấu 'sent'); máy làm xong báo /iclock/devicecmd.
const { getPool, sql, jsonValues } = require('../../config/db');
const { broadcast } = require('../events/eventService');
const { httpError } = require('../../utils/httpError');
const { CHECK_COMMAND } = require('./iclockProtocol');
const { utcNowSql } = require('../../utils/dbTime');

const BATCH = 20; // lệnh mỗi lần máy hỏi — lệnh vân tay khá dài
const MAX_ATTEMPTS = 3;
const SENT_TIMEOUT_MIN = 10;

const requireActive = (device) => {
	if (device.status !== 'active') throw httpError(409, 'Máy chưa được duyệt hoặc đang tắt');
};

/** Chặn thao tác cần lệnh ngoài thêm / xóa học viên: máy qua Internet không nhận (takePending) */
const requireCommandable = (device) => {
	requireActive(device);
	if (device.allow_internet)
		throw httpError(
			409,
			'Máy đang bật "Cho phép qua Internet" nên chỉ nhận danh sách học viên, không nhận lệnh này',
		);
};

/**
 * Xếp lệnh cho 1 máy.
 * @param {number} deviceId
 * @param {{ kind: string, command: string, traineeId?: string|null }[]} cmds
 * @param {string|null} [actorId]
 * @param {any} [runner] transaction đang mở (mặc định pool)
 */
const enqueue = async (deviceId, cmds, actorId = null, runner = null) => {
	if (!cmds.length) return 0;
	const pool = runner || (await getPool());
	await pool
		.request()
		.input('device_id', sql.Int, deviceId)
		.input('actor_id', sql.VarChar(20), actorId)
		.input(
			'rows',
			sql.NVarChar(sql.MAX),
			JSON.stringify(
				cmds.map((c) => ({ kind: c.kind, command: c.command, trainee_id: c.traineeId ?? null })),
			),
		).query(`
      INSERT INTO attendance_device_commands (device_id, kind, trainee_id, command, created_by)
      SELECT @device_id, j.kind, j.trainee_id, j.command, @actor_id
      FROM jsonb_to_recordset(CAST(@rows AS jsonb)) AS j(kind varchar(20), trainee_id varchar(20), command text)`);
	broadcast('update', { entity: 'attendance_device' });
	return cmds.length;
};

/** Xếp lệnh CHECK (máy gửi lại toàn bộ người dùng + vân tay) nếu chưa có lệnh đang chờ */
const queueCheck = async (deviceId, actorId = null) => {
	const pool = await getPool();
	const busy = (
		await pool
			.request()
			.input('id', sql.Int, deviceId)
			.input('cmd', sql.VarChar(20), CHECK_COMMAND)
			.query(
				"SELECT 1 AS x FROM attendance_device_commands WHERE device_id = @id AND command = @cmd AND status IN ('pending', 'sent')",
			)
	).recordset.length;
	if (busy) return false;
	await enqueue(deviceId, [{ kind: 'other', command: CHECK_COMMAND }], actorId);
	return true;
};

/**
 * Lấy lệnh chờ của máy (cũ trước) và đánh dấu đã gửi.
 * @param {number} deviceId
 * @param {{ usersOnly?: boolean }} [opts] usersOnly: máy qua Internet — chỉ giao lệnh thêm / xóa
 *   học viên; mẫu vân tay không bao giờ ra ngoài mạng viện dù còn lệnh trong hàng đợi
 */
const takePending = async (deviceId, { usersOnly = false } = {}) => {
	const pool = await getPool();
	const r = await pool.request().input('device_id', sql.Int, deviceId).input('n', sql.Int, BATCH)
		.query(`
      UPDATE attendance_device_commands c
      SET status = 'sent', sent_at = ${utcNowSql}, attempts = c.attempts + 1
      WHERE c.id IN (SELECT id FROM attendance_device_commands
                     WHERE device_id = @device_id AND status = 'pending'
                       ${usersOnly ? "AND kind IN ('user_upsert', 'user_delete')" : ''}
                     ORDER BY id LIMIT @n FOR UPDATE SKIP LOCKED)
      RETURNING c.id, c.command`);
	return r.recordset.sort((a, b) => a.id - b.id);
};

/**
 * Máy báo kết quả. Return = 0 là thành công (âm là lỗi). Trả các lệnh vừa xong để bên gọi
 * cập nhật trạng thái đồng bộ (attendance_device_users).
 * Chỉ nhận lệnh đã giao ('sent' — takePending): lệnh còn 'pending' chưa tới máy nào, kết quả
 * báo cho nó là giả (rà bảo mật C05).
 * @param {number} deviceId
 * @param {{ id: number, returnCode: number }[]} results
 */
const complete = async (deviceId, results) => {
	if (!results.length) return [];
	const pool = await getPool();
	const r = await pool
		.request()
		.input('device_id', sql.Int, deviceId)
		.input(
			'rows',
			sql.NVarChar(sql.MAX),
			JSON.stringify(results.map((x) => ({ id: x.id, rc: x.returnCode }))),
		).query(`
      UPDATE attendance_device_commands c
      SET status = CASE WHEN j.rc >= 0 THEN 'done' ELSE 'failed' END,
          return_code = j.rc, done_at = ${utcNowSql}
      FROM jsonb_to_recordset(CAST(@rows AS jsonb)) AS j(id bigint, rc integer)
      WHERE c.id = j.id AND c.device_id = @device_id AND c.status = 'sent'
      RETURNING c.id, c.kind, c.trainee_id, c.command, c.status`);
	broadcast('update', { entity: 'attendance_device' });
	return r.recordset;
};

/** Lệnh 'sent' quá lâu không có kết quả ⇒ gửi lại; quá số lần ⇒ 'failed' */
const requeueStale = async () => {
	const pool = await getPool();
	await pool.request().input('min', sql.Int, SENT_TIMEOUT_MIN).input('max', sql.Int, MAX_ATTEMPTS)
		.query(`
      UPDATE attendance_device_commands
      SET status = CASE WHEN attempts >= @max THEN 'failed' ELSE 'pending' END
      WHERE status = 'sent' AND sent_at < ${utcNowSql} - make_interval(mins => @min)`);
};

/** Hủy lệnh còn chờ (vd. trước khi đồng bộ lại toàn bộ) */
const cancelPending = async (deviceId, kinds, runner = null) => {
	const pool = runner || (await getPool());
	await pool
		.request()
		.input('device_id', sql.Int, deviceId)
		.input('kinds', sql.NVarChar(sql.MAX), JSON.stringify(kinds)).query(`
      UPDATE attendance_device_commands SET status = 'cancelled'
      WHERE device_id = @device_id AND status = 'pending' AND kind IN ${jsonValues('@kinds')}`);
};

/** Hủy mọi lệnh chưa xong — máy chuyển sang chế độ qua Internet (đồng bộ sau đó xếp lại phần tên) */
const cancelAll = (deviceId, runner) =>
	runner.request().input('device_id', sql.Int, deviceId).query(`
      UPDATE attendance_device_commands SET status = 'cancelled'
      WHERE device_id = @device_id AND status IN ('pending', 'sent')`);

/** Xóa lịch sử lệnh đã xong quá 90 ngày */
const purgeOld = async () => {
	const pool = await getPool();
	await pool.request().query(`
    DELETE FROM attendance_device_commands
    WHERE status IN ('done', 'failed', 'cancelled')
      AND created_at < ${utcNowSql} - interval '90 days'`);
};

module.exports = {
	requireActive,
	requireCommandable,
	enqueue,
	queueCheck,
	takePending,
	complete,
	requeueStale,
	cancelPending,
	cancelAll,
	purgeOld,
	BATCH,
};
