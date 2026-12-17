// Đổi học viên của mã đã ghép trên máy chấm công (ghép nhầm người — devicePinLinkService).
//   Gỡ ghép rồi ghép lại không đủ: lượt chấm đã tính và vân tay đã chép vẫn nằm ở người cũ.
//   File này chuyển cả hai sang người đúng — xem relinkPin.
const { getPool, sql, withTransaction, jsonValues } = require('../../config/db');
const { httpError } = require('../../utils/httpError');
const logger = require('../../config/logger');
const { broadcast } = require('../events/eventService');
const protocol = require('./iclockProtocol');
const commands = require('./deviceCommandService');
const { getDeviceSettings } = require('../../utils/deviceSettings');
const { desiredTrainees, keepOnDevices } = require('./desiredTrainees');
const links = require('./devicePinLinkService');
const { coveringLinkId } = require('./pinLinkSql');

// require muộn — punchMatcher / gradebook kéo theo courseAttendanceService, certificate...
const matcher = () => require('./punchMatcher');
const gradebook = () => require('../training/courses/gradebookService');
const lessonProgress = () => require('../training/courses/lessonProgressService');
const { utcNowSql } = require('../../utils/dbTime');

/**
 * Hàm thuần — máy có đang giữ ngón nào của mã ghép trên mã học viên này không (đúng mẫu đã chép).
 * @param {Record<string, string>} deviceHashes fp_hashes của học viên trên máy
 * @param {Record<string, string>} linkFingers ngón nhận từ mã ghép { ngón: hash }
 */
const holdsLinkFinger = (deviceHashes, linkFingers) =>
	Object.entries(linkFingers).some(([i, h]) => deviceHashes[i] === h);

/**
 * Hàm thuần — trạng thái mã ghép sau khi đổi học viên. Đã nhận vân tay, mã cũ còn trên máy và
 * đã xong ⇒ chép lại xuống mã học viên mới (progress quyết định xoá mã cũ / xong); còn lại giữ.
 * @param {{ status: string, copy_fp: boolean, old_deleted_at: any, fingers: Record<string, string> }} link
 */
const relinkStatus = (link) =>
	link.copy_fp &&
	link.status === 'done' &&
	!link.old_deleted_at &&
	Object.keys(link.fingers).length > 0
		? 'copying'
		: link.status;

/**
 * Đổi học viên của mã đã ghép (ghép nhầm người) — sửa lại mọi thứ đã tính cho người cũ:
 *   - vân tay nhận từ mã này chuyển từ học viên cũ sang học viên mới (ngón học viên mới đã có
 *     thì giữ của họ); máy nào đang giữ các ngón đó trên mã học viên cũ thì xoá học viên cũ
 *     khỏi máy, đồng bộ nạp lại với các ngón còn lại của họ (giao thức không xoá được từng ngón);
 *   - lượt chấm của mã ở máy này đang tính cho người cũ: bỏ điểm danh buổi học / hội nghị lấy
 *     giờ từ chính lượt đó (khóa đã chốt điểm / người đã có số CME thì giữ), rồi ghép lại cho người mới; lượt khác
 *     của người cũ ở các buổi / hội nghị đó ghép lại để giữ đúng điểm danh của họ.
 *   Không gỡ được: điểm danh ca của người cũ (deviceShiftService chỉ thêm, không xoá) và lượt
 *   chấm bằng mã học viên cũ sau khi vân tay đã chép sang (không biết lượt nào do ai chấm).
 * @param {number} deviceId
 * @param {string} pin
 * @param {string} traineeId học viên đúng
 * @param {{ actorId?: string|null, linkId?: number|null }} opts linkId: lần ghép đã xoá mã cũ
 *   (màn ghép gửi kèm); không có ⇒ lần đang dùng
 */
const relinkPin = async (deviceId, pin, traineeId, { actorId = null, linkId = null } = {}) => {
	const pool = await getPool();
	const device = await links.getDevice(pool, deviceId);
	if (device.status !== 'active') throw httpError(409, 'Máy chưa được duyệt hoặc đang tắt');
	const newId = String(traineeId ?? '').trim();
	const t = (
		await pool
			.request()
			.input('id', sql.VarChar(20), newId)
			.query('SELECT id, full_name, is_active FROM trainees WHERE id = @id')
	).recordset[0];
	if (!t) throw httpError(404, `Không tìm thấy học viên ${newId}`);
	if (!t.is_active) throw httpError(409, `${t.full_name}: học viên đang bị khóa`);
	const settings = await getDeviceSettings();

	const out = await withTransaction(async (tx) => {
		const link = await links.findLink(tx, deviceId, pin, linkId, { lock: true });
		// Chỉ đụng lượt chấm của chính lần ghép này (mã đã xoá rồi cấp lại cho người khác thì
		// lượt sau lúc xoá thuộc lần ghép khác — pinLinkSql)
		const run = () =>
			tx
				.request()
				.input('id', sql.Int, deviceId)
				.input('pin', sql.VarChar(24), pin)
				.input('link_id', sql.BigInt, link.id);
		if (link.trainee_id === t.id)
			throw httpError(409, `Mã ${pin} đang ghép với chính ${t.full_name}`);
		if (link.copy_fp && !protocol.pinFromTraineeId(t.id))
			throw httpError(
				409,
				`${t.full_name}: mã học viên không đúng dạng HV + 8 số nên không đưa lên máy được`,
			);
		const oldId = link.trainee_id;
		const fingers = links.parseFingers(link.fingers);
		const rows = JSON.stringify(
			Object.entries(fingers).map(([i, h]) => ({ finger: Number(i), hash: h })),
		);
		const fp = () =>
			tx
				.request()
				.input('old', sql.VarChar(20), oldId)
				.input('new', sql.VarChar(20), t.id)
				.input('rows', sql.NVarChar(sql.MAX), rows);

		// ── Vân tay: chuyển sang học viên mới, máy đang giữ trên mã cũ thì xoá để nạp lại
		let movedFingers = 0;
		const reloadOn = [];
		if (Object.keys(fingers).length) {
			movedFingers = (
				await fp().query(`
          INSERT INTO trainee_fingerprints
            (trainee_id, finger_index, template_enc, template_hash, size, valid, algo_version, source_device_id)
          SELECT @new, f.finger_index, f.template_enc, f.template_hash, f.size, f.valid, f.algo_version, f.source_device_id
          FROM trainee_fingerprints f
          JOIN jsonb_to_recordset(CAST(@rows AS jsonb)) AS j(finger smallint, hash varchar(64))
            ON f.finger_index = j.finger AND f.template_hash = j.hash
          WHERE f.trainee_id = @old
          ON CONFLICT (trainee_id, finger_index) DO NOTHING
          RETURNING finger_index`)
			).recordset.length;
			await fp().query(`
        DELETE FROM trainee_fingerprints f
        USING jsonb_to_recordset(CAST(@rows AS jsonb)) AS j(finger smallint, hash varchar(64))
        WHERE f.trainee_id = @old AND f.finger_index = j.finger AND f.template_hash = j.hash`);
			const holders = (
				await fp().query(`
          SELECT u.device_id, u.pin, u.fp_hashes, d.push_version,
                 EXISTS (SELECT 1 FROM attendance_device_commands c
                         WHERE c.device_id = u.device_id AND c.trainee_id = @old
                           AND c.kind = 'user_delete' AND c.status IN ('pending', 'sent')) AS deleting
          FROM attendance_device_users u JOIN attendance_devices d ON d.id = u.device_id
          WHERE u.trainee_id = @old AND d.status = 'active'`)
			).recordset.filter((u) => holdsLinkFinger(links.parseFingers(u.fp_hashes), fingers));
			for (const u of holders) {
				reloadOn.push(u.device_id);
				if (u.deleting) continue;
				await commands.enqueue(
					u.device_id,
					[
						{
							kind: 'user_delete',
							traineeId: oldId,
							command: protocol.formatUserDelete({ pin: u.pin, pushVersion: u.push_version }),
						},
					],
					actorId,
					tx,
				);
			}
		}

		await run()
			.input('new', sql.VarChar(20), t.id)
			.input('status', sql.VarChar(10), relinkStatus({ ...link, fingers })).query(`
        UPDATE attendance_device_pin_links SET trainee_id = @new, status = @status,
               updated_at = ${utcNowSql}
        WHERE id = @link_id`);
		if (link.copy_fp) {
			const wanted = new Set(
				(await desiredTrainees(tx, settings.cleanupDays)).map((d) => d.trainee_id),
			);
			if (!wanted.has(t.id))
				await keepOnDevices(tx, [t.id], Math.max(settings.cleanupDays, 1), actorId);
		}

		// ── Điểm danh buổi học lấy giờ từ lượt chấm của mã này (khóa đã chốt điểm thì giữ)
		const run2 = () => run().input('old', sql.VarChar(20), oldId);
		const att = (
			await run2().query(`
        SELECT a.id, a.session_id, a.enrollment_id
        FROM attendance_punches p
        JOIN attendance_devices d ON d.id = p.device_id
        JOIN attendance a ON a.method = 'device'
          AND ((a.checked_in_at = p.punched_at AND a.checkin_device_id = 'zk:' || d.serial_no)
            OR (a.checked_out_at = p.punched_at AND a.checkout_device_id = 'zk:' || d.serial_no))
        JOIN course_enrollments e ON e.id = a.enrollment_id AND e.trainee_id = @old
        WHERE p.device_id = @id AND p.pin = @pin AND p.trainee_id = @old
          AND ${coveringLinkId('p')} = @link_id`)
		).recordset;
		const locked = att.length
			? await gradebook().lockedEnrollmentIds([...new Set(att.map((a) => a.enrollment_id))])
			: new Set();
		const removable = att.filter((a) => !locked.has(a.enrollment_id));
		if (removable.length)
			await tx
				.request()
				.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(removable.map((a) => a.id)))
				.query(`DELETE FROM attendance WHERE id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`);

		// ── Điểm danh hội nghị lấy giờ từ lượt chấm của mã này. Người đã được cấp số CME thì giữ
		// (như khóa đã chốt điểm ở trên): bỏ điểm danh sau khi đã có số + giấy chứng nhận làm hồ
		// sơ lệch nhau (H033) — ban tổ chức thu hồi số CME trước nếu thật sự cấp nhầm.
		const seminarLocked = Number(
			(
				await run2().query(`
        SELECT COUNT(DISTINCT sp.id) AS n
        FROM attendance_punches p
        JOIN attendance_devices d ON d.id = p.device_id
        JOIN seminar_participants sp ON sp.id = p.seminar_participant_id
        WHERE p.device_id = @id AND p.pin = @pin AND p.trainee_id = @old
          AND ${coveringLinkId('p')} = @link_id
          AND sp.checkin_method = 'device' AND sp.cme_seq IS NOT NULL
          AND sp.checked_in_at = p.punched_at AND sp.checkin_device_id = 'zk:' || d.serial_no`)
			).recordset[0]?.n ?? 0,
		);
		const seminarReset = (
			await run2().query(`
        UPDATE seminar_participants sp
        SET checked_in_at = NULL, checkin_method = NULL, checkin_device_id = NULL
        FROM attendance_punches p JOIN attendance_devices d ON d.id = p.device_id
        WHERE p.device_id = @id AND p.pin = @pin AND p.trainee_id = @old
          AND ${coveringLinkId('p')} = @link_id
          AND sp.id = p.seminar_participant_id AND sp.checkin_method = 'device'
          AND sp.checked_in_at = p.punched_at AND sp.checkin_device_id = 'zk:' || d.serial_no
          AND sp.cme_seq IS NULL
        RETURNING sp.id`)
		).recordset.map((r) => r.id);

		// ── Lượt chấm của mã về chưa ghép (ghép lại cho người mới sau transaction)
		const moved = (
			await run2().query(`
        UPDATE attendance_punches SET trainee_id = NULL, session_id = NULL, match_status = 'pending',
               matched_at = NULL, seminar_id = NULL, seminar_participant_id = NULL
        WHERE device_id = @id AND pin = @pin AND trainee_id = @old
          AND ${coveringLinkId('attendance_punches')} = @link_id
        RETURNING id`)
		).recordset.map((r) => r.id);
		// Lượt chưa nhận ra của mã (vd chấm lúc người cũ không có buổi nào) cũng ghép lại
		const unmatched = (
			await run().query(`
        SELECT id FROM attendance_punches
        WHERE device_id = @id AND pin = @pin AND trainee_id IS NULL AND seminar_id IS NULL
          AND ${coveringLinkId('attendance_punches')} = @link_id`)
		).recordset.map((r) => r.id);

		// Lượt khác của người cũ ở các buổi / hội nghị vừa bỏ điểm danh ⇒ ghép lại giữ đúng giờ của họ
		const sessions = [...new Set(removable.map((a) => a.session_id))];
		const others = [];
		if (sessions.length || seminarReset.length) {
			const r = (
				await tx
					.request()
					.input('old', sql.VarChar(20), oldId)
					.input('sessions', sql.NVarChar(sql.MAX), JSON.stringify(sessions))
					.input('parts', sql.NVarChar(sql.MAX), JSON.stringify(seminarReset)).query(`
            SELECT id, seminar_participant_id FROM attendance_punches
            WHERE trainee_id = @old
              AND (session_id IN ${jsonValues('@sessions', { type: 'VARCHAR(20)' })}
                   OR seminar_participant_id IN ${jsonValues('@parts', { type: 'VARCHAR(24)' })})`)
			).recordset;
			others.push(...r.map((p) => p.id));
			const semIds = r.filter((p) => p.seminar_participant_id).map((p) => p.id);
			// matchSeminarPunches chỉ ghép lượt chưa có hội nghị
			if (semIds.length)
				await tx
					.request()
					.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(semIds))
					.query(
						`UPDATE attendance_punches SET seminar_id = NULL, seminar_participant_id = NULL
             WHERE id IN ${jsonValues('@ids', { type: 'BIGINT' })}`,
					);
		}

		return {
			oldName: (
				await tx
					.request()
					.input('id', sql.VarChar(20), oldId)
					.query('SELECT full_name FROM trainees WHERE id = @id')
			).recordset[0]?.full_name,
			moved_fingers: movedFingers,
			reloading_devices: reloadOn.length,
			punches: moved.length,
			attendance_removed: removable.length,
			attendance_locked: att.length - removable.length,
			seminar_reset: seminarReset.length,
			seminar_locked: seminarLocked,
			rematchIds: [...new Set([...moved, ...unmatched, ...others])].slice(0, links.REMATCH_LIMIT),
			sessions,
			copy: link.copy_fp,
		};
	});

	const { rematchIds, sessions, copy, oldName, ...result } = out;
	// Ghép lại chạy nền; buổi vừa bỏ điểm danh mà không ai ghép lại vẫn phải tính lại tiến độ
	if (rematchIds.length || sessions.length)
		(async () => {
			if (rematchIds.length) await matcher().matchPunches(rematchIds);
			for (const sessionId of sessions) await lessonProgress().recompute({ sessionId });
		})().catch((e) =>
			logger.error(`[attendanceDevices] Ghép lại lượt chấm sau khi đổi học viên lỗi: ${e.message}`),
		);
	// Mã học viên mới chưa có ngón nào cần chép (đã có sẵn) ⇒ xong / xoá mã cũ ngay
	if (copy) {
		await links.progress(deviceId);
		broadcast('update', { entity: links.PIN_LINK_ENTITY });
	}
	if (result.attendance_removed) broadcast('update', { entity: 'attendance' });
	if (result.seminar_reset) broadcast('update', { entity: 'seminar' });
	broadcast('update', { entity: 'attendance_device' });
	logger.info(
		`[attendanceDevices] Đổi mã ${pin} ở máy #${deviceId}: ${oldName ?? '?'} → ${t.id} (${actorId ?? 'hệ thống'})`,
	);
	return { ...result, previous_trainee_name: oldName ?? null, trainee_name: t.full_name };
};

module.exports = { relinkPin, holdsLinkFinger, relinkStatus };
