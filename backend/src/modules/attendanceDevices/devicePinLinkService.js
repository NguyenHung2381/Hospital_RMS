// Ghép mã người dùng có sẵn trên máy chấm công với học viên (2027-01-26_ghep_ma_tren_may.sql).
//   Máy chỉ nhận ra học viên theo PIN = 8 số của mã HV; người đã đăng ký vân tay trên máy từ
//   trước (mã tuỳ ý) thì quản trị chọn học viên cho mã đó:
//     1. Lượt chấm của mã ở máy đó tính cho học viên (punchMatcher / seminarPunchMatcher đọc
//        bảng ghép), lượt cũ chưa khớp được ghép lại ngay.
//     2. copy_fp (máy dùng cho đào tạo + bật DEVICE_FP_SYNC): xếp lệnh CHECK để máy gửi lại vân
//        tay; vân tay của mã cũ lưu thành vân tay học viên (fingerprintService.saveFromDevice),
//        đồng bộ chép xuống máy này theo mã học viên và sang máy khác như thường.
//     3. Chép xong mọi ngón (progress — gọi khi máy báo xong lệnh) ⇒ delete_old thì xoá mã cũ
//        khỏi máy (lệnh user_delete không gắn học viên), không thì xong.
//   Học viên chưa thuộc khóa đang học được đẩy tay xuống máy (attendance_device_manual) để
//   đồng bộ giữ trên máy và không dọn mất vân tay vừa nhận.
const { getPool, sql, withTransaction, jsonValues, ilike } = require('../../config/db');
const { httpError } = require('../../utils/httpError');
const logger = require('../../config/logger');
const { broadcast } = require('../events/eventService');
const protocol = require('./iclockProtocol');
const commands = require('./deviceCommandService');
const { getDeviceSettings } = require('../../utils/deviceSettings');
const { desiredTrainees, keepOnDevices } = require('./desiredTrainees');
const { isTrainingPurpose } = require('./devicePurpose');
const { ACTIVE } = require('./pinLinkSql');
const { internetFpEnabled } = require('./iclockGuard');

// require muộn — punchMatcher kéo theo courseAttendanceService / gradebook...
// (không require deviceSyncService / fingerprintService: 2 file đó require file này — đồng bộ
// được gọi qua sự kiện PIN_LINK_ENTITY, deviceSyncService nghe bằng onUpdate)
const matcher = () => require('./punchMatcher');
const { utcNowSql } = require('../../utils/dbTime');

const { PIN_RE } = protocol;
const REMATCH_LIMIT = 5000;
const PIN_LINK_ENTITY = 'attendance_device_pin_link';

/** JSON { "<ngón>": "<hash>" } → object (hỏng ⇒ {}) — dùng cho cả fingers lẫn fp_hashes */
const parseFingers = (s) => {
	try {
		const o = JSON.parse(s || '{}');
		return o && typeof o === 'object' && !Array.isArray(o) ? o : {};
	} catch {
		return {};
	}
};

/**
 * Bảng ghép của 1 máy — chỉ các mã đang chép vân tay (copy_fp, chưa xoá mã cũ).
 * @returns {Promise<Map<string, { trainee_id: string, status: string, fingers: Record<string, string> }>>}
 */
const copyingLinks = async (runner, deviceId) => {
	const r = await runner
		.request()
		.input('device_id', sql.Int, deviceId)
		.query(
			`SELECT pin, trainee_id, status, fingers FROM attendance_device_pin_links
       WHERE device_id = @device_id AND copy_fp AND old_deleted_at IS NULL`,
		);
	return new Map(
		r.recordset.map((l) => [
			l.pin,
			{ trainee_id: l.trainee_id, status: l.status, fingers: parseFingers(l.fingers) },
		]),
	);
};

/**
 * Máy vừa gửi vân tay của mã cũ ⇒ ghi các ngón đã nhận, chuyển sang "đang chép" (đăng ký lại
 * ngón trên mã cũ khi đã xong cũng chép lại). Đang xoá mã cũ thì giữ nguyên.
 * @param {Record<string, string>} received { ngón: hash }
 */
const recordFingers = async (runner, deviceId, pin, received) => {
	await runner
		.request()
		.input('device_id', sql.Int, deviceId)
		.input('pin', sql.VarChar(24), pin)
		.input('fingers', sql.NVarChar(sql.MAX), JSON.stringify(received)).query(`
      UPDATE attendance_device_pin_links SET
        fingers = CAST(COALESCE(CAST(fingers AS jsonb), '{}'::jsonb) || CAST(@fingers AS jsonb) AS text),
        status = CASE WHEN status = 'deleting' THEN status ELSE 'copying' END,
        updated_at = ${utcNowSql}
      WHERE device_id = @device_id AND pin = @pin AND ${ACTIVE}`);
};

/**
 * Hàm thuần — mã đã chép xong chưa: mọi ngón hợp lệ nhận từ mã cũ đều đã có trên mã học viên
 * của máy này (đủ ngón là được — mẫu có thể đã được thay bằng bản mới hơn từ máy khác).
 * @param {Record<string, string>} linkFingers ngón nhận từ mã cũ
 * @param {Set<number>} validFingers ngón học viên đang có mẫu hợp lệ trên hệ thống
 * @param {Record<string, string>} deviceHashes ngón đã chép xuống mã học viên trên máy
 * @returns {'wait'|'copied'|'nothing'} nothing = không có ngón hợp lệ nào để chép
 */
const copyState = (linkFingers, validFingers, deviceHashes) => {
	const need = Object.keys(linkFingers).filter((i) => validFingers.has(Number(i)));
	if (!need.length) return 'nothing';
	return need.every((i) => deviceHashes[i] !== undefined) ? 'copied' : 'wait';
};

/**
 * Sau khi máy báo xong lệnh chép vân tay: mã nào chép đủ ngón thì xếp lệnh xoá mã cũ
 * (delete_old) hoặc đánh dấu xong. Không có ngón hợp lệ nào ⇒ giữ mã cũ, chỉ ghép lượt chấm.
 * @param {number} deviceId
 */
const progress = async (deviceId) => {
	const pool = await getPool();
	const links = (
		await pool.request().input('device_id', sql.Int, deviceId).query(`
      SELECT l.pin, l.trainee_id, l.fingers, l.delete_old, d.push_version, u.fp_hashes
      FROM attendance_device_pin_links l
      JOIN attendance_devices d ON d.id = l.device_id
      LEFT JOIN attendance_device_users u ON u.device_id = l.device_id AND u.trainee_id = l.trainee_id
      WHERE l.device_id = @device_id AND l.status = 'copying' AND l.${ACTIVE}`)
	).recordset;
	if (!links.length) return 0;
	const valid = (
		await pool
			.request()
			.input(
				'ids',
				sql.NVarChar(sql.MAX),
				JSON.stringify([...new Set(links.map((l) => l.trainee_id))]),
			)
			.query(
				`SELECT trainee_id, finger_index FROM trainee_fingerprints
         WHERE valid > 0 AND trainee_id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`,
			)
	).recordset;
	const validOf = (tid) =>
		new Set(valid.filter((v) => v.trainee_id === tid).map((v) => v.finger_index));
	let changed = 0;
	for (const l of links) {
		const state = copyState(
			parseFingers(l.fingers),
			validOf(l.trainee_id),
			parseFingers(l.fp_hashes),
		);
		if (state === 'wait') continue;
		const deleting = state === 'copied' && l.delete_old;
		if (deleting)
			await commands.enqueue(deviceId, [
				{
					kind: 'user_delete',
					traineeId: null,
					command: protocol.formatUserDelete({ pin: l.pin, pushVersion: l.push_version }),
				},
			]);
		await pool
			.request()
			.input('device_id', sql.Int, deviceId)
			.input('pin', sql.VarChar(24), l.pin)
			.input('status', sql.VarChar(10), deleting ? 'deleting' : 'done')
			.query(
				`UPDATE attendance_device_pin_links SET status = @status, updated_at = ${utcNowSql}
         WHERE device_id = @device_id AND pin = @pin AND status = 'copying' AND ${ACTIVE}`,
			);
		changed += 1;
	}
	if (changed) broadcast('update', { entity: 'attendance_device' });
	return changed;
};

/**
 * Máy báo đã xoá 1 mã không phải học viên (xoá mã cũ sau khi chép vân tay, hoặc xoá ở màn Người
 * dùng trên máy) ⇒ lần ghép đang dùng của mã xong hẳn: chỉ còn tính lượt chấm trước lúc này.
 * Máy có thể cấp lại mã cho người đăng ký mới — người đó là mã chưa ghép, ghép lần mới được.
 * (Dòng tên máy gửi lên — attendance_device_people — người gọi đã bỏ: deviceSyncService.applyCompleted)
 */
const onPinDeleted = async (deviceId, pin) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('device_id', sql.Int, deviceId)
		.input('pin', sql.VarChar(24), pin).query(`
      UPDATE attendance_device_pin_links SET status = 'done',
        old_deleted_at = ${utcNowSql}, updated_at = ${utcNowSql}
      WHERE device_id = @device_id AND pin = @pin AND ${ACTIVE}
      RETURNING pin`);
	return r.recordset.length > 0;
};

const getDevice = async (runner, id) => {
	const d = (
		await runner
			.request()
			.input('id', sql.Int, id)
			.query('SELECT id, status, purpose, allow_internet FROM attendance_devices WHERE id = @id')
	).recordset[0];
	if (!d) throw httpError(404, 'Không tìm thấy máy chấm công');
	return d;
};

/**
 * Lần ghép của 1 mã: theo linkId (lần đã xoá mã cũ — màn ghép gửi kèm), không có thì lần đang
 * dùng. Không thấy ⇒ 404.
 * @param {any} runner pool hoặc transaction
 * @param {number} deviceId
 * @param {string} pin
 * @param {number|null} [linkId]
 * @param {{ lock?: boolean }} [opts] lock: FOR UPDATE (trong transaction)
 */
const findLink = async (runner, deviceId, pin, linkId = null, { lock = false } = {}) => {
	const r = runner
		.request()
		.input('device_id', sql.Int, deviceId)
		.input('pin', sql.VarChar(24), pin);
	if (linkId) r.input('link_id', sql.BigInt, linkId);
	const link = (
		await r.query(`
      SELECT id, trainee_id, status, copy_fp, delete_old, fingers, old_deleted_at
      FROM attendance_device_pin_links
      WHERE device_id = @device_id AND pin = @pin AND ${linkId ? 'id = @link_id' : ACTIVE}
      ${lock ? 'FOR UPDATE' : ''}`)
	).recordset[0];
	if (!link) throw httpError(404, 'Mã này chưa được ghép');
	return { ...link, id: Number(link.id) };
};

/**
 * Có chép vân tay cho mã ghép ở máy này không (máy đào tạo + bật đồng bộ vân tay). Máy qua
 * Internet chưa khai ICLOCK_FP_CIDRS thì không nhận vân tay gửi xuống ⇒ chỉ ghép lượt chấm, giữ mã cũ.
 */
const canCopy = (device, settings) =>
	settings.fpSync &&
	isTrainingPurpose(device.purpose) &&
	(!device.allow_internet || internetFpEnabled());

/**
 * Danh sách mã trên máy KHÔNG tự khớp học viên (tên khai trên máy, lượt chấm chưa nhận ra)
 * + các mã đang ghép + các lần ghép đã xoá mã cũ khỏi máy (retired — dòng riêng: máy có thể
 * đã cấp lại mã cho người mới, người đó hiện là mã chưa ghép).
 * @param {number} deviceId
 */
const listPins = async (deviceId) => {
	const pool = await getPool();
	const device = await getDevice(pool, deviceId);
	const [settings, { recordset: rows }, meta] = await Promise.all([
		getDeviceSettings(),
		pool.request().input('id', sql.Int, deviceId).query(`
      WITH pins AS (
        SELECT pin FROM attendance_device_people WHERE device_id = @id
        UNION SELECT pin FROM attendance_device_pin_links WHERE device_id = @id AND ${ACTIVE}
        UNION SELECT DISTINCT pin FROM attendance_punches
          WHERE device_id = @id AND trainee_id IS NULL AND seminar_id IS NULL
      ), rows AS (
        -- Mã đang có trên máy / đang ghép: 1 dòng mỗi mã, kèm lần ghép đang dùng
        SELECT x.pin, l.id AS link_id FROM pins x
        LEFT JOIN attendance_device_pin_links l ON l.device_id = @id AND l.pin = x.pin AND l.${ACTIVE}
        -- Lần ghép đã xoá mã cũ khỏi máy: dòng riêng (mã có thể đã cấp cho người khác)
        UNION ALL
        SELECT r.pin, r.id FROM attendance_device_pin_links r
        WHERE r.device_id = @id AND r.old_deleted_at IS NOT NULL
      )
      SELECT x.pin, l.id AS link_id, (l.old_deleted_at IS NOT NULL) AS retired,
             CASE WHEN l.old_deleted_at IS NULL THEN pp.name END AS device_name,
             l.trainee_id, t.full_name AS trainee_name, l.status, l.copy_fp, l.delete_old,
             l.fingers, l.created_at AS linked_at, l.old_deleted_at, u.fp_hashes,
             COALESCE(pc.n, 0) AS unmatched_punches, pc.last_at AS last_punch_at,
             CASE WHEN l.old_deleted_at IS NULL THEN st.full_name END AS staff_name
      FROM rows x
      LEFT JOIN attendance_device_pin_links l ON l.id = x.link_id
      LEFT JOIN attendance_device_people pp ON pp.device_id = @id AND pp.pin = x.pin
      LEFT JOIN trainees t ON t.id = l.trainee_id
      LEFT JOIN attendance_device_users u ON u.device_id = @id AND u.trainee_id = l.trainee_id
      LEFT JOIN LATERAL (
        SELECT COUNT(*) AS n, MAX(p.punched_at) AS last_at FROM attendance_punches p
        WHERE l.old_deleted_at IS NULL
          AND p.device_id = @id AND p.pin = x.pin AND p.trainee_id IS NULL AND p.seminar_id IS NULL
      ) pc ON TRUE
      LEFT JOIN LATERAL (
        SELECT us.full_name FROM users us
        WHERE us.staff_number = CASE WHEN x.pin ~ '^[0-9]{1,9}$' THEN CAST(x.pin AS integer) END
        LIMIT 1
      ) st ON TRUE
      WHERE l.id IS NOT NULL
         OR NOT EXISTS (SELECT 1 FROM trainees tt WHERE x.pin ~ '^[0-9]{8}$' AND tt.id = 'HV' || x.pin)
      ORDER BY (l.id IS NOT NULL), (l.old_deleted_at IS NOT NULL), pc.last_at DESC NULLS LAST,
               x.pin, l.old_deleted_at DESC`),
		pool
			.request()
			.input('id', sql.Int, deviceId)
			.input('cmd', sql.VarChar(20), protocol.CHECK_COMMAND)
			.query(
				`
        SELECT (SELECT MAX(updated_at) FROM attendance_device_people WHERE device_id = @id) AS people_updated_at,
               EXISTS (SELECT 1 FROM attendance_device_commands
                       WHERE device_id = @id AND command = @cmd AND status IN ('pending', 'sent')) AS check_pending`,
			)
			.then((r) => r.recordset[0]),
	]);
	return {
		device_status: device.status,
		can_copy: canCopy(device, settings),
		fp_sync: settings.fpSync,
		people_updated_at: meta.people_updated_at,
		check_pending: !!meta.check_pending,
		pins: rows.map(({ fingers, fp_hashes, ...r }) => {
			const got = Object.keys(parseFingers(fingers));
			const onDevice = parseFingers(fp_hashes);
			const retired = r.retired === true || r.retired === 'true';
			const copied = got.filter((i) => onDevice[i] !== undefined).length;
			return {
				...r,
				link_id: r.link_id === null || r.link_id === undefined ? null : Number(r.link_id),
				retired,
				unmatched_punches: Number(r.unmatched_punches),
				fingers_received: got.length,
				fingers_copied: copied,
				// Mã cũ đã xoá, vân tay đã sang mã học viên ⇒ người này giờ dùng mã học viên trên máy.
				// Xoá mã cũ trước khi chép xong (màn Người dùng trên máy) ⇒ null: chưa có mã mới.
				moved_to_pin: retired && copied > 0 ? protocol.pinFromTraineeId(r.trainee_id) : null,
			};
		}),
	};
};

/**
 * Ghép mã → học viên.
 * @param {number} deviceId
 * @param {{ pin: string, trainee_id: string }[]} items
 * @param {{ deleteOld?: boolean, actorId?: string|null }} opts
 */
const linkPins = async (deviceId, items, { deleteOld = true, actorId = null } = {}) => {
	const pool = await getPool();
	const device = await getDevice(pool, deviceId);
	commands.requireActive(device);
	const settings = await getDeviceSettings();
	const copy = canCopy(device, settings);
	const list = items.map((i) => ({
		pin: String(i.pin ?? '').trim(),
		trainee_id: String(i.trainee_id ?? '').trim(),
	}));
	if (new Set(list.map((i) => i.pin)).size !== list.length)
		throw httpError(400, 'Một mã trên máy chỉ ghép với một học viên');
	for (const i of list)
		if (!PIN_RE.test(i.pin)) throw httpError(400, `Mã trên máy không hợp lệ: ${i.pin}`);

	const [traineeRows, existingRows, selfRows] = await Promise.all([
		pool
			.request()
			.input(
				'ids',
				sql.NVarChar(sql.MAX),
				JSON.stringify([...new Set(list.map((i) => i.trainee_id))]),
			)
			.query(
				`SELECT id, full_name, is_active FROM trainees WHERE id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`,
			),
		pool
			.request()
			.input('id', sql.Int, deviceId)
			.input('pins', sql.NVarChar(sql.MAX), JSON.stringify(list.map((i) => i.pin)))
			.query(
				`SELECT l.pin, l.trainee_id, t.full_name FROM attendance_device_pin_links l
         JOIN trainees t ON t.id = l.trainee_id
         WHERE l.device_id = @id AND l.${ACTIVE}
           AND l.pin IN ${jsonValues('@pins', { type: 'VARCHAR(24)' })}`,
			),
		// PIN đúng dạng mã học viên đang có ⇒ hệ thống đã tự nhận, không ghép đè
		pool
			.request()
			.input(
				'ids',
				sql.NVarChar(sql.MAX),
				JSON.stringify(list.map((i) => protocol.traineeIdFromPin(i.pin)).filter(Boolean)),
			)
			.query(`SELECT id FROM trainees WHERE id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`),
	]);
	const trainees = new Map(traineeRows.recordset.map((t) => [t.id, t]));
	const existing = new Map(existingRows.recordset.map((l) => [l.pin, l]));
	const selfMatched = new Set(selfRows.recordset.map((t) => t.id));

	const todo = [];
	for (const i of list) {
		const t = trainees.get(i.trainee_id);
		if (!t) throw httpError(404, `Không tìm thấy học viên ${i.trainee_id}`);
		if (!t.is_active) throw httpError(409, `${t.full_name}: học viên đang bị khóa`);
		if (copy && !protocol.pinFromTraineeId(t.id))
			throw httpError(
				409,
				`${t.full_name}: mã học viên không đúng dạng HV + 8 số nên không đưa lên máy được`,
			);
		const self = protocol.traineeIdFromPin(i.pin);
		if (self && selfMatched.has(self))
			throw httpError(
				409,
				`Mã ${i.pin} đã là mã của học viên ${self} — hệ thống tự nhận, không cần ghép`,
			);
		const ex = existing.get(i.pin);
		if (ex && ex.trainee_id !== t.id)
			throw httpError(
				409,
				`Mã ${i.pin} đang ghép với ${ex.full_name} — gỡ ghép trước khi ghép người khác`,
			);
		if (!ex) todo.push(i);
	}
	if (!todo.length) return { linked: 0, rematching: 0, check_queued: false };

	await withTransaction(async (tx) => {
		await tx
			.request()
			.input('device_id', sql.Int, deviceId)
			.input('rows', sql.NVarChar(sql.MAX), JSON.stringify(todo))
			.input('copy', sql.Bit, copy)
			.input('delete_old', sql.Bit, copy && !!deleteOld)
			.input('status', sql.VarChar(10), copy ? 'waiting' : 'done')
			.input('actor_id', sql.VarChar(20), actorId).query(`
        INSERT INTO attendance_device_pin_links (device_id, pin, trainee_id, copy_fp, delete_old, status, created_by)
        SELECT @device_id, j.pin, j.trainee_id, @copy, @delete_old, @status, @actor_id
        FROM jsonb_to_recordset(CAST(@rows AS jsonb)) AS j(pin varchar(24), trainee_id varchar(20))`);
		if (!copy) return;
		// Học viên chưa cần có trên máy (chưa thuộc khóa đang học) ⇒ đẩy tay để đồng bộ giữ lại
		const wanted = new Set(
			(await desiredTrainees(tx, settings.cleanupDays)).map((d) => d.trainee_id),
		);
		const missing = [...new Set(todo.map((i) => i.trainee_id))].filter((id) => !wanted.has(id));
		if (missing.length)
			await keepOnDevices(tx, missing, Math.max(settings.cleanupDays, 1), actorId);
	});

	let checkQueued = false;
	if (copy) {
		// Máy gửi lại toàn bộ người dùng + vân tay ⇒ nhận được vân tay của mã cũ
		checkQueued = await commands.queueCheck(deviceId, actorId);
		// Đồng bộ ngay (học viên vừa được đẩy tay xuống máy) — deviceSyncService nghe sự kiện này
		broadcast('update', { entity: PIN_LINK_ENTITY });
	}
	const rematching = await rematchPins(
		deviceId,
		todo.map((i) => i.pin),
	);
	broadcast('update', { entity: 'attendance_device' });
	return { linked: todo.length, rematching, check_queued: checkQueued };
};

/** Ghép lại (chạy nền) lượt chấm chưa nhận ra của các mã vừa ghép */
const rematchPins = async (deviceId, pins) => {
	const pool = await getPool();
	const ids = (
		await pool
			.request()
			.input('id', sql.Int, deviceId)
			.input('pins', sql.NVarChar(sql.MAX), JSON.stringify(pins))
			.input('n', sql.Int, REMATCH_LIMIT).query(`
        SELECT id FROM attendance_punches
        WHERE device_id = @id AND trainee_id IS NULL
          AND pin IN ${jsonValues('@pins', { type: 'VARCHAR(24)' })}
        ORDER BY punched_at DESC LIMIT @n`)
	).recordset.map((r) => r.id);
	if (ids.length)
		matcher()
			.matchPunches(ids)
			.catch((e) =>
				logger.error(`[attendanceDevices] Ghép lại lượt chấm của mã vừa ghép lỗi: ${e.message}`),
			);
	return ids.length;
};

/**
 * Gỡ ghép: lượt chấm mới của mã không còn tính cho học viên (lượt đã ghép giữ nguyên), bỏ
 * mẫu vân tay nhận từ mã này (nếu chưa bị thay), huỷ lệnh xoá mã cũ còn chờ.
 * @param {number} deviceId
 * @param {string} pin
 * @param {number|null} [linkId] lần ghép đã xoá mã cũ (không có ⇒ lần đang dùng)
 */
const unlinkPin = async (deviceId, pin, linkId = null) => {
	const pool = await getPool();
	await getDevice(pool, deviceId);
	const link = await findLink(pool, deviceId, pin, linkId);
	const active = !link.old_deleted_at;
	const fingers = Object.entries(parseFingers(link.fingers)).map(([i, h]) => ({
		finger: Number(i),
		hash: h,
	}));
	await withTransaction(async (tx) => {
		await tx
			.request()
			.input('link_id', sql.BigInt, link.id)
			.query('DELETE FROM attendance_device_pin_links WHERE id = @link_id');
		if (fingers.length)
			await tx
				.request()
				.input('trainee_id', sql.VarChar(20), link.trainee_id)
				.input('rows', sql.NVarChar(sql.MAX), JSON.stringify(fingers)).query(`
          DELETE FROM trainee_fingerprints f
          USING jsonb_to_recordset(CAST(@rows AS jsonb)) AS j(finger smallint, hash varchar(64))
          WHERE f.trainee_id = @trainee_id AND f.finger_index = j.finger AND f.template_hash = j.hash`);
		// Lệnh xoá mã cũ còn chờ (chỉ lần ghép đang dùng — mã của lần đã xoá có thể đã thuộc
		// người khác). PIN chỉ gồm chữ / số (PIN_RE) ⇒ ghép thẳng vào regex an toàn
		if (active)
			await tx
				.request()
				.input('id', sql.Int, deviceId)
				.input('re', sql.VarChar(80), `(^|\\s)PIN=${pin}(\\s|$)`).query(`
        UPDATE attendance_device_commands SET status = 'cancelled'
        WHERE device_id = @id AND status = 'pending' AND kind = 'user_delete'
          AND trainee_id IS NULL AND command ~ @re`);
	});
	broadcast('update', { entity: 'attendance_device' });
};

/**
 * Tìm học viên để ghép (tên / mã / số điện thoại) — tối đa 20, ưu tiên học viên đang cần có
 * trên máy (đang học). Tên tìm không dấu (unaccent — 00_extensions.sql): tên gõ trên máy
 * thường không dấu ("Nguyen Van Thu" khớp "Nguyễn Văn Thử"). Bảng nhỏ ⇒ không cần index.
 * @param {string} q
 */
const searchTrainees = async (q) => {
	const s = String(q || '').trim();
	if (s.length < 2) return [];
	const pool = await getPool();
	const { cleanupDays } = await getDeviceSettings();
	const rows = (
		await pool.request().input('q', sql.NVarChar(160), `%${s}%`).query(`
      SELECT t.id, t.full_name, t.dob
      FROM trainees t
      WHERE t.is_active AND t.id ~ '^HV[0-9]{8}$'
        AND (unaccent(lower(t.full_name)) LIKE unaccent(lower(@q))
             OR ${ilike('t.id', '@q')} OR ${ilike('t.phone', '@q')})
      ORDER BY t.full_name, t.id
      LIMIT 50`)
	).recordset;
	if (!rows.length) return [];
	const wanted = new Set((await desiredTrainees(pool, cleanupDays)).map((d) => d.trainee_id));
	return rows
		.map((r) => ({ ...r, on_devices: wanted.has(r.id) }))
		.sort((a, b) => Number(b.on_devices) - Number(a.on_devices))
		.slice(0, 20);
};

module.exports = {
	copyingLinks,
	recordFingers,
	copyState,
	progress,
	onPinDeleted,
	listPins,
	linkPins,
	unlinkPin,
	searchTrainees,
	parseFingers,
	getDevice,
	findLink,
	PIN_LINK_ENTITY,
	REMATCH_LIMIT,
};
