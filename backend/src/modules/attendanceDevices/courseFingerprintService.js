// Học viên của khóa đã / chưa đăng ký vân tay trên máy chấm công (tab "Vân tay" của khóa học).
// Chỉ đọc, chỉ trả SỐ NGÓN và tên máy — không bao giờ trả mẫu vân tay (dữ liệu sinh trắc học).
//
// Học viên = ghi danh đang hiệu lực của khóa (training/courses/activeEnrollment — như desiredTrainees,
// những người hệ thống đẩy xuống máy). Một học viên "đã có vân tay" khi có ít nhất 1 ngón ở một trong các nguồn:
//   - trainee_fingerprints: mẫu máy chủ đã lưu (chỉ khi bật đồng bộ vân tay DEVICE_FP_SYNC);
//   - máy dùng cho đào tạo (devicePurpose) báo có vân tay cho mã của học viên trên máy:
//       mã = 8 số của mã HV (iclockProtocol.pinFromTraineeId), hoặc mã cũ đã ghép với học viên
//       (attendance_device_pin_links, lần ghép đang dùng);
//     ngón lấy từ attendance_device_people.finger_indexes (máy gửi lên) và
//     attendance_device_users.fp_hashes (hệ thống đã chép xuống máy).
// on_device: máy có mã của học viên (đã đẩy xuống / máy báo có) — chưa có vân tay mà đã có tên
// trên máy ⇒ chỉ cần ra máy lấy vân tay; chưa có tên ⇒ thường là khóa chưa tới ngày đồng bộ.
const { getPool, sql, jsonValues, boolExpr } = require('../../config/db');
const { INTERNAL_TRAINEE_SQL } = require('../training/trainees/traineeInternal');
const { ACTIVE_ENROLLMENT_SQL } = require('../training/courses/activeEnrollment');
const { httpError } = require('../../utils/httpError');
const { pinFromTraineeId } = require('./iclockProtocol');
const { trainingDeviceSql } = require('./devicePurpose');
const attendanceMethods = require('../../utils/attendanceMethods');

const FINGER_RE = /^\d{1,2}$/;

/** Các ngón trong fp_hashes ('{"0":"…","6":"…"}') — chuỗi hỏng ⇒ không ngón nào */
const fingersOfHashes = (s) => {
	try {
		const o = JSON.parse(s || '{}');
		return o && typeof o === 'object'
			? Object.keys(o)
					.filter((k) => FINGER_RE.test(k))
					.map(Number)
			: [];
	} catch {
		return [];
	}
};

const deviceLabel = (r) => r.device_name || r.serial_no;

/**
 * Gộp ngón / máy theo từng học viên.
 * @param {any[]} deviceRows mỗi dòng = 1 mã của 1 học viên trên 1 máy
 * @param {any[]} serverFingers { trainee_id, finger_index }
 */
const fingerStates = (deviceRows, serverFingers) => {
	const byTrainee = new Map();
	const stateOf = (id) => {
		if (!byTrainee.has(id))
			byTrainee.set(id, { fingers: new Set(), devices: new Set(), onDevice: false, last: null });
		return byTrainee.get(id);
	};
	for (const f of serverFingers) stateOf(f.trainee_id).fingers.add(Number(f.finger_index));
	for (const r of deviceRows) {
		const st = stateOf(r.trainee_id);
		const fingers = [...(r.finger_indexes || []).map(Number), ...fingersOfHashes(r.fp_hashes)];
		fingers.forEach((x) => st.fingers.add(x));
		if (fingers.length) st.devices.add(deviceLabel(r));
		if (r.on_device === true || r.on_device === 'true') st.onDevice = true;
		const t = r.last_punch_at ? new Date(r.last_punch_at).getTime() : null;
		if (t && (!st.last || t > st.last)) st.last = t;
	}
	return byTrainee;
};

/**
 * Gộp dữ liệu thô thành từng học viên (hàm thuần — test riêng).
 * @param {any[]} enrollments
 * @param {any[]} deviceRows
 * @param {any[]} serverFingers
 */
const summarize = (enrollments, deviceRows, serverFingers) => {
	const byTrainee = fingerStates(deviceRows, serverFingers);
	// 1 học viên có thể học 2 chương trình trong cùng khóa (2 ghi danh): vân tay là của người,
	// nên gộp thành 1 dòng, ghép tên các chương trình — tổng / còn thiếu đếm theo người
	const people = new Map();
	for (const e of enrollments) {
		const p = people.get(e.trainee_id);
		if (!p) people.set(e.trainee_id, { ...e, programs: e.program_name ? [e.program_name] : [] });
		else if (e.program_name && !p.programs.includes(e.program_name))
			p.programs.push(e.program_name);
	}
	const items = [...people.values()].map((e) => {
		const st = byTrainee.get(e.trainee_id);
		const fingers = st ? st.fingers.size : 0;
		return {
			enrollment_id: e.enrollment_id,
			trainee_id: e.trainee_id,
			full_name: e.full_name,
			internal: e.internal === true || e.internal === 'true',
			program_id: e.program_id ?? null,
			program_name: e.programs.length ? e.programs.join(', ') : null,
			// Mã người học gõ trên máy khi đăng ký vân tay; null = mã học viên cũ không đưa được lên máy
			pin: pinFromTraineeId(e.trainee_id),
			fingers,
			registered: fingers > 0,
			on_device: !!st?.onDevice,
			devices: st ? [...st.devices].sort() : [],
			last_punch_at: st?.last ? new Date(st.last).toISOString() : null,
		};
	});
	const registered = items.filter((x) => x.registered).length;
	return { total: items.length, registered, missing: items.length - registered, items };
};

/** Dữ liệu vân tay thô của các học viên: dòng máy × mã + ngón máy chủ đã lưu. */
const loadFingerRows = async (pool, traineeIds) => {
	if (!traineeIds.length) return [[], []];
	const idsJson = JSON.stringify(traineeIds);
	const rs = await Promise.all([
		pool.request().input('ids', sql.NVarChar(sql.MAX), idsJson).query(`
          WITH pins AS (
            SELECT j.value AS trainee_id, d.id AS device_id, substring(j.value FROM 3) AS pin
            FROM ${jsonValues('@ids', { type: 'VARCHAR(20)' })} j
            CROSS JOIN attendance_devices d
            WHERE ${trainingDeviceSql('d')} AND j.value ~ '^HV[0-9]{8}$'
            UNION
            SELECT l.trainee_id, l.device_id, l.pin
            FROM attendance_device_pin_links l
            JOIN attendance_devices d ON d.id = l.device_id
            WHERE ${trainingDeviceSql('d')} AND l.old_deleted_at IS NULL
              AND l.trainee_id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}
          )
          SELECT x.trainee_id, x.device_id, d.name AS device_name, d.serial_no,
                 pp.finger_indexes, u.fp_hashes,
                 (pp.pin IS NOT NULL OR u.pin IS NOT NULL) AS on_device,
                 (SELECT MAX(p.punched_at) FROM attendance_punches p
                   WHERE p.device_id = x.device_id AND p.pin = x.pin) AS last_punch_at
          FROM pins x
          JOIN attendance_devices d ON d.id = x.device_id
          LEFT JOIN attendance_device_people pp ON pp.device_id = x.device_id AND pp.pin = x.pin
          LEFT JOIN attendance_device_users u ON u.device_id = x.device_id AND u.pin = x.pin
          WHERE pp.pin IS NOT NULL OR u.pin IS NOT NULL`),
		pool
			.request()
			.input('ids', sql.NVarChar(sql.MAX), idsJson)
			.query(
				`SELECT trainee_id, finger_index FROM trainee_fingerprints WHERE trainee_id IN ${jsonValues('@ids', { type: 'VARCHAR(20)' })}`,
			),
	]);
	return rs.map((r) => r.recordset);
};

/**
 * Tình trạng vân tay của các học viên bất kỳ (cột "Vân tay" màn Thực hành GPHN).
 * Người không có trong kết quả = chưa có tên trên máy, chưa có vân tay.
 * @param {string[]} traineeIds
 */
const listForTrainees = async (traineeIds) => {
	const [deviceRows, serverFingers] = await loadFingerRows(await getPool(), traineeIds);
	const states = fingerStates(deviceRows, serverFingers);
	return [...states].map(([trainee_id, st]) => ({
		trainee_id,
		fingers: st.fingers.size,
		on_device: st.onDevice,
		devices: [...st.devices].sort(),
	}));
};

/**
 * @param {string} courseId
 * @param {{ programId?: string | null }} [opts]
 */
const listForCourse = async (courseId, { programId = null } = {}) => {
	const pool = await getPool();
	const course = (
		await pool.request().input('id', sql.VarChar(20), courseId).query(`
      SELECT c.id, tt.attendance_methods
      FROM courses c LEFT JOIN training_types tt ON tt.id = c.training_type_id
      WHERE c.id = @id`)
	).recordset[0];
	if (!course) throw httpError(404, 'Không tìm thấy khóa học');

	const req = pool.request().input('id', sql.VarChar(20), courseId);
	if (programId) req.input('program_id', sql.VarChar(20), programId);
	const enrollments = (
		await req.query(`
      SELECT e.id AS enrollment_id, e.trainee_id, t.full_name,
             ${boolExpr(INTERNAL_TRAINEE_SQL('t'))} AS internal,
             e.program_id, tp.name AS program_name
      FROM course_enrollments e
      JOIN courses c ON c.id = e.course_id
      JOIN trainees t ON t.id = e.trainee_id
      LEFT JOIN training_programs tp ON tp.id = e.program_id
      WHERE e.course_id = @id AND ${ACTIVE_ENROLLMENT_SQL('e', 'c', { t: 't' })}${programId ? ' AND e.program_id = @program_id' : ''}
      ORDER BY t.full_name, e.id`)
	).recordset;

	const [devices, system] = await Promise.all([
		pool
			.request()
			.query(
				`SELECT COUNT(*) AS n FROM attendance_devices d WHERE d.status = 'active' AND ${trainingDeviceSql('d')}`,
			),
		attendanceMethods.systemTraining(),
	]);
	const methods = attendanceMethods.forTypeValue(system, course.attendance_methods ?? null);

	const [deviceRows, serverFingers] = await loadFingerRows(pool, [
		...new Set(enrollments.map((e) => e.trainee_id)),
	]);

	return {
		// Khóa có chấm bằng máy vân tay không (công tắc hệ thống + loại hình đào tạo)
		device_method: !!methods.device,
		training_devices: Number(devices.recordset[0]?.n ?? 0),
		...summarize(enrollments, deviceRows, serverFingers),
	};
};

module.exports = { listForCourse, listForTrainees, summarize, fingersOfHashes };
