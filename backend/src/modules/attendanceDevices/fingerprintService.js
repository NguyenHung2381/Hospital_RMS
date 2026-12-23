// Mẫu vân tay học viên — dữ liệu sinh trắc học (Nghị định 13/2023): chỉ lưu khi bật
// DEVICE_FP_SYNC, mã hóa AES-GCM (utils/secretBox, khóa ngoài DB), không API nào trả ra,
// xóa khi học viên được dọn khỏi mọi máy (deviceSyncService.reconcile).
const { getPool, sql, jsonRows } = require('../../config/db');
const { encrypt, decrypt, isCurrent, keyedHash, BOX_PURPOSE } = require('../../utils/secretBox');
const logger = require('../../config/logger');
const { traineeIdFromPin } = require('./iclockProtocol');
const { getDeviceSettings } = require('../../utils/deviceSettings');
const { desiredTrainees } = require('./desiredTrainees');
const { isTrainingPurpose } = require('./devicePurpose');

// require muộn — devicePinLinkService require ngược file này
const pinLinks = () => require('./devicePinLinkService');
const { nowSql } = require('../../utils/dbTime');

const templateHash = (template) => keyedHash(`fp:${template}`);

// Bản mã mẫu vân tay gắn mục đích + số ngón (secretBox AAD — hardening H075): không dùng
// lại được làm secret TOTP / ký số hay sang ngón khác. KHÔNG gắn trainee_id: gộp hồ sơ
// học viên (traineeMergeService) và ghép lại mã máy (devicePinRelinkService) chuyển dòng
// sang học viên khác bằng SQL (UPDATE / INSERT … SELECT template_enc) mà không giải mã.
const fpBox = (fingerIndex) => ({ purpose: BOX_PURPOSE.FINGERPRINT, id: fingerIndex });

const parseHashes = (s) => {
	try {
		const o = JSON.parse(s || '{}');
		return o && typeof o === 'object' ? o : {};
	} catch {
		return {};
	}
};

/**
 * Lưu mẫu vân tay máy gửi lên (OPERLOG FP / BIODATA). Ghi nhận máy nguồn đã có mẫu này
 * (attendance_device_users.fp_hashes) để không gửi ngược lại. Trả số mẫu mới/đổi.
 * Mã cũ đã ghép với học viên (devicePinLinkService) ⇒ lưu thành vân tay của học viên đó nhưng
 * KHÔNG ghi là máy nguồn đã có (mã học viên trên máy chưa có ngón này ⇒ đồng bộ chép xuống).
 * Máy qua Internet chỉ thêm ngón chưa có, không đè mẫu đã lưu: giao thức không có mật khẩu, máy
 * giả không được tráo vân tay của học viên.
 * @param {{ id: number, fp_algorithm: string|null, purpose?: string, allow_internet?: boolean }} device
 * @param {{ pin: string, fingerIndex: number, size: number|null, valid: number, template: string, majorVer: string|null }[]} fingers
 */
const saveFromDevice = async (device, fingers) => {
	// Máy chỉ dùng cho hội nghị không nhận học viên từ máy chủ (reconcile, devicePinLinkService.
	// canCopy cùng chốt isTrainingPurpose) ⇒ mẫu vân tay mang mã học viên ở đó là đăng ký tại
	// chỗ, không được đè mẫu thật của học viên rồi bị đồng bộ xuống mọi máy đào tạo (rà bảo
	// mật NV01). Vân tay vẫn ở trên máy hội nghị để chấm vào hội nghị.
	if (!fingers.length || !isTrainingPurpose(device.purpose)) return 0;
	const settings = await getDeviceSettings();
	if (!settings.fpSync) return 0;
	const pool = await getPool();
	// Chỉ giữ vân tay của học viên đang cần có trên máy — không lưu của người khác trên máy
	// (máy gửi lại toàn bộ sau lệnh CHECK: cả nhân viên, học viên cũ)
	const wanted = new Set(
		(await desiredTrainees(pool, settings.cleanupDays)).map((d) => d.trainee_id),
	);
	const links = await pinLinks().copyingLinks(pool, device.id);
	const fromLinks = new Map(); // pin → { ngón: hash }
	let changed = 0;
	for (const f of fingers) {
		const link = links.get(f.pin);
		const traineeId = link ? link.trainee_id : traineeIdFromPin(f.pin);
		if (!traineeId || !wanted.has(traineeId)) continue;
		const hash = templateHash(f.template);
		const req = () =>
			pool
				.request()
				.input('trainee_id', sql.VarChar(20), traineeId)
				.input('finger', sql.SmallInt, f.fingerIndex)
				.input('hash', sql.VarChar(64), hash);
		const r = await req()
			.input('enc', sql.NVarChar(sql.MAX), encrypt(f.template, fpBox(f.fingerIndex)))
			.input('size', sql.Int, f.size)
			.input('valid', sql.SmallInt, f.valid)
			.input('algo', sql.VarChar(20), f.majorVer || device.fp_algorithm || null)
			.input('add_only', sql.Bit, !!device.allow_internet)
			.input('device_id', sql.Int, device.id).query(`
        INSERT INTO trainee_fingerprints AS tgt
          (trainee_id, finger_index, template_enc, template_hash, size, valid, algo_version, source_device_id)
        VALUES (@trainee_id, @finger, @enc, @hash, @size, @valid, @algo, @device_id)
        ON CONFLICT (trainee_id, finger_index) DO UPDATE SET
          template_enc = EXCLUDED.template_enc, template_hash = EXCLUDED.template_hash,
          size = EXCLUDED.size, valid = EXCLUDED.valid, algo_version = EXCLUDED.algo_version,
          source_device_id = EXCLUDED.source_device_id,
          updated_at = ${nowSql}
        WHERE tgt.template_hash <> EXCLUDED.template_hash AND NOT CAST(@add_only AS boolean)
        RETURNING trainee_id`);
		if (r.recordset.length) changed += 1;
		if (link) {
			if (!fromLinks.has(f.pin)) fromLinks.set(f.pin, {});
			fromLinks.get(f.pin)[f.fingerIndex] = hash;
			continue;
		}
		// Máy nguồn đã có mẫu này
		const cur = (
			await pool
				.request()
				.input('device_id', sql.Int, device.id)
				.input('trainee_id', sql.VarChar(20), traineeId)
				.query(
					'SELECT fp_hashes FROM attendance_device_users WHERE device_id = @device_id AND trainee_id = @trainee_id',
				)
		).recordset[0];
		const hashes = { ...parseHashes(cur?.fp_hashes), [f.fingerIndex]: hash };
		await req()
			.input('device_id', sql.Int, device.id)
			.input('pin', sql.VarChar(24), f.pin)
			.input('hashes', sql.NVarChar(sql.MAX), JSON.stringify(hashes)).query(`
        INSERT INTO attendance_device_users (device_id, trainee_id, pin, fp_hashes)
        VALUES (@device_id, @trainee_id, @pin, @hashes)
        ON CONFLICT (device_id, trainee_id) DO UPDATE SET fp_hashes = EXCLUDED.fp_hashes`);
	}
	for (const [pin, got] of fromLinks) await pinLinks().recordFingers(pool, device.id, pin, got);
	// Mã học viên trên máy có thể đã có đủ các ngón này (đã chép từ trước) ⇒ xong luôn
	if (fromLinks.size) await pinLinks().progress(device.id);
	if (changed)
		logger.info(`[attendanceDevices] Nhận ${changed} mẫu vân tay mới từ máy #${device.id}`);
	return changed + fromLinks.size;
};

/** Thông tin mẫu vân tay (không giải mã) của các học viên: Map trainee_id → [{ fingerIndex, hash, algo }] */
const fingerMeta = async (runner, traineeIds) => {
	const out = new Map();
	if (!traineeIds.length) return out;
	const r = await runner.request().input('ids', sql.NVarChar(sql.MAX), JSON.stringify(traineeIds))
		.query(`
      SELECT trainee_id, finger_index, template_hash, algo_version
      FROM trainee_fingerprints
      WHERE valid > 0 AND trainee_id IN (SELECT value FROM jsonb_array_elements_text(CAST(@ids AS jsonb)))`);
	for (const row of r.recordset) {
		if (!out.has(row.trainee_id)) out.set(row.trainee_id, []);
		out.get(row.trainee_id).push({
			fingerIndex: row.finger_index,
			hash: row.template_hash,
			algo: row.algo_version,
		});
	}
	return out;
};

// Giải mã 1 dòng trainee_fingerprints ({ template_enc, size, valid }); null nếu không giải mã được
const decodeTemplate = async (row, traineeId, fingerIndex) => {
	if (!row) return null;
	let template;
	try {
		template = decrypt(row.template_enc, fpBox(fingerIndex));
	} catch {
		// Mất / đổi khóa mã hóa, hoặc bản mã không thuộc ngón này ⇒ bỏ qua (học viên quét lại vân tay)
		return null;
	}
	// Bản mã cũ không AAD (v1) ⇒ mã hóa lại (chỉ khi cột chưa bị đổi trong lúc đó). Chạy trên
	// pool, KHÔNG trên `runner` của loadTemplates: nơi gọi có thể đang trong transaction (deviceSyncService) —
	// câu lỗi ở đó làm hỏng cả transaction dù đã bắt lỗi ở JS.
	if (!isCurrent(row.template_enc)) {
		try {
			const pool = await getPool();
			await pool
				.request()
				.input('trainee_id', sql.VarChar(20), traineeId)
				.input('finger', sql.SmallInt, fingerIndex)
				.input('old', sql.NVarChar(sql.MAX), row.template_enc)
				.input('enc', sql.NVarChar(sql.MAX), encrypt(template, fpBox(fingerIndex)))
				.query(
					`UPDATE trainee_fingerprints SET template_enc = @enc
					 WHERE trainee_id = @trainee_id AND finger_index = @finger AND template_enc = @old`,
				);
		} catch (err) {
			logger.warn(`[attendanceDevices] Không mã hóa lại được mẫu vân tay: ${err.message}`);
		}
	}
	return { template, size: row.size, valid: row.valid };
};

const templateKey = (traineeId, fingerIndex) => `${traineeId}|${fingerIndex}`;
const TEMPLATE_KEYS = jsonRows('@keys', 'k', [
	['trainee_id', 'NVARCHAR(MAX)'],
	['finger', 'INT'],
]);

/**
 * Mẫu vân tay đã giải mã — chỉ dùng nội bộ để dựng lệnh gửi xuống máy. Nạp 1 câu cho cả lô,
 * giải mã từng ngón khi gọi `get` (null nếu không có / không giải mã được).
 * @param {{ traineeId: string, fingerIndex?: number }[]} keys
 * @returns {Promise<{ get: (traineeId: string, fingerIndex: number) => Promise<{ template: string, size: number|null, valid: number }|null> }>}
 */
const loadTemplates = async (runner, keys) => {
	const rows = new Map();
	if (keys.length) {
		const r = await runner
			.request()
			.input(
				'keys',
				sql.NVarChar(sql.MAX),
				JSON.stringify(keys.map((k) => ({ trainee_id: k.traineeId, finger: k.fingerIndex }))),
			).query(`
        SELECT f.trainee_id, f.finger_index, f.template_enc, f.size, f.valid
        FROM trainee_fingerprints f
        WHERE EXISTS (SELECT 1 FROM ${TEMPLATE_KEYS}
                      WHERE k.trainee_id = f.trainee_id AND k.finger = f.finger_index)`);
		for (const row of r.recordset) rows.set(templateKey(row.trainee_id, row.finger_index), row);
	}
	return {
		get: (traineeId, fingerIndex) =>
			decodeTemplate(rows.get(templateKey(traineeId, fingerIndex)), traineeId, fingerIndex),
	};
};

module.exports = {
	saveFromDevice,
	fingerMeta,
	loadTemplates,
	templateHash,
	parseHashes,
};
