// Tên người dùng khai trên máy chấm công (attendance_device_people —
// 2027-01-25_ten_nguoi_dung_tren_may.sql). Máy gửi "USER PIN=..\tName=.." qua OPERLOG / USERINFO
// (iclockService.receive); chỉ dùng để HIỂN THỊ: mã trên máy không khớp cán bộ / học viên, và
// màn "Người dùng trên máy" (deviceDataService — kèm quyền trên máy, các ngón có vân tay).
const { getPool, sql, jsonValues } = require('../../config/db');
const { utcNowSql } = require('../../utils/dbTime');
const { PIN_RE } = require('./iclockProtocol');

/** Tên gõ trên máy → chuỗi sạch (bỏ ký tự điều khiển, gộp khoảng trắng, ≤ 100 ký tự) | null */
const cleanName = (v) => {
	const s = String(v ?? '')
		// eslint-disable-next-line no-control-regex
		.replace(/[\u0000-\u001f\u007f]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	return s ? s.slice(0, 100) : null;
};

const cleanPrivilege = (v) => (Number.isInteger(v) && v >= 0 && v <= 32767 ? v : null);

/**
 * Lưu / cập nhật tên người dùng máy vừa gửi (trùng mã trong 1 lô ⇒ lấy dòng sau cùng).
 * @param {number} deviceId
 * @param {{ pin: string, name: string|null, privilege?: number|null }[]} users
 * @returns {Promise<number>} số người đã lưu
 */
const saveFromDevice = async (deviceId, users) => {
	const byPin = new Map();
	for (const u of users || []) {
		const pin = String(u.pin ?? '').trim();
		if (PIN_RE.test(pin))
			byPin.set(pin, { name: cleanName(u.name), pri: cleanPrivilege(u.privilege) });
	}
	if (!byPin.size) return 0;
	const rows = [...byPin].map(([pin, v]) => ({ pin, ...v }));
	const pool = await getPool();
	await pool
		.request()
		.input('device_id', sql.Int, deviceId)
		.input('rows', sql.NVarChar(sql.MAX), JSON.stringify(rows)).query(`
      INSERT INTO attendance_device_people (device_id, pin, name, privilege)
      SELECT @device_id, j.pin, j.name, j.pri
      FROM jsonb_to_recordset(CAST(@rows AS jsonb)) AS j(pin varchar(24), name varchar(100), pri smallint)
      ON CONFLICT (device_id, pin) DO UPDATE SET
        name = EXCLUDED.name, privilege = COALESCE(EXCLUDED.privilege, attendance_device_people.privilege),
        updated_at = ${utcNowSql}`);
	return rows.length;
};

/**
 * Ghi nhận các ngón máy vừa gửi mẫu vân tay theo mã (chỉ CHỈ SỐ ngón, không lưu mẫu) — để màn
 * "Người dùng trên máy" biết mỗi người có mấy vân tay, kể cả người không phải học viên.
 * Gộp với các ngón đã biết (máy gửi vân tay rải nhiều lượt).
 * @param {number} deviceId
 * @param {{ pin: string, fingerIndex: number }[]} fingers
 */
const saveFingers = async (deviceId, fingers) => {
	const byPin = new Map();
	for (const f of fingers || []) {
		const pin = String(f.pin ?? '').trim();
		if (!PIN_RE.test(pin) || !Number.isInteger(f.fingerIndex)) continue;
		if (!byPin.has(pin)) byPin.set(pin, new Set());
		byPin.get(pin).add(f.fingerIndex);
	}
	if (!byPin.size) return 0;
	const rows = [...byPin].map(([pin, set]) => ({ pin, fingers: [...set] }));
	const pool = await getPool();
	await pool
		.request()
		.input('device_id', sql.Int, deviceId)
		.input('rows', sql.NVarChar(sql.MAX), JSON.stringify(rows)).query(`
      INSERT INTO attendance_device_people AS tgt (device_id, pin, finger_indexes)
      SELECT @device_id, j.pin, ARRAY(SELECT DISTINCT CAST(x AS smallint) FROM jsonb_array_elements_text(j.fingers) x ORDER BY 1)
      FROM jsonb_to_recordset(CAST(@rows AS jsonb)) AS j(pin varchar(24), fingers jsonb)
      ON CONFLICT (device_id, pin) DO UPDATE SET
        finger_indexes = ARRAY(SELECT DISTINCT x FROM unnest(tgt.finger_indexes || EXCLUDED.finger_indexes) x ORDER BY 1),
        updated_at = ${utcNowSql}`);
	return rows.length;
};

/** Máy báo đã xoá mã khỏi máy ⇒ bỏ khỏi danh sách người dùng trên máy */
const forget = async (deviceId, pins) => {
	if (!pins.length) return;
	const pool = await getPool();
	await pool
		.request()
		.input('device_id', sql.Int, deviceId)
		.input('pins', sql.NVarChar(sql.MAX), JSON.stringify(pins))
		.query(
			`DELETE FROM attendance_device_people WHERE device_id = @device_id AND pin IN ${jsonValues('@pins', { type: 'VARCHAR(24)' })}`,
		);
};

/**
 * Tên trên máy theo mã (ưu tiên máy cập nhật gần nhất trong các máy cho trước).
 * @param {number[]} deviceIds
 * @param {string[]} pins
 * @returns {Promise<Map<string, string>>}
 */
const namesFor = async (deviceIds, pins) => {
	if (!deviceIds.length || !pins.length) return new Map();
	const pool = await getPool();
	const r = await pool
		.request()
		.input('devices', sql.NVarChar(sql.MAX), JSON.stringify(deviceIds))
		.input('pins', sql.NVarChar(sql.MAX), JSON.stringify(pins)).query(`
      SELECT DISTINCT ON (pin) pin, name
      FROM attendance_device_people
      WHERE device_id IN ${jsonValues('@devices', { type: 'INT' })}
        AND pin IN ${jsonValues('@pins', { type: 'VARCHAR(24)' })}
        AND name IS NOT NULL
      ORDER BY pin, updated_at DESC`);
	return new Map(r.recordset.map((x) => [x.pin, x.name]));
};

module.exports = { saveFromDevice, saveFingers, forget, namesFor, cleanName };
