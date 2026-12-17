const { signToken, verifyToken } = require('../../../utils/keys');
const {
	getPool,
	sql,
	withTransaction,
	jsonValues,
	nowSql,
	utcNowSql,
} = require('../../../config/db');
const { genAttendanceId } = require('../../../utils/idGenerator');
const { broadcast } = require('../../events/eventService');
const { httpError } = require('../../../utils/httpError');
const { SESSION_IN_PROGRAM_SQL } = require('./sessionScope');
const { CLASS_NO_SQL } = require('./programClassService');
const { courseModeSql, usesSessions } = require('../../../utils/attendanceMode');
const attendanceMethods = require('../../../utils/attendanceMethods');
const { getDeviceSettings } = require('../../../utils/deviceSettings');
const { sessionWindow } = require('../../../utils/sessionWindow');
const lessonProgressService = require('./lessonProgressService');
const { TRAINEE_OF_USER_SQL } = require('../trainees/traineeOfUser');
const logger = require('../../../config/logger');

// require muộn — gradebookService kéo theo certificateService / courseCmeService
const gradebook = () => require('./gradebookService');

// Điểm tổng đã khóa ⇒ không đổi trạng thái điểm danh (chuyên cần là đầu vào kết quả — L-11,
// audit run-5); lưu lại đúng trạng thái cũ (chỉ sửa ghi chú) vẫn được.
const assertAttendanceEditable = async (sessionId, records) => {
	const locked = await gradebook().lockedEnrollmentIds(records.map((r) => r.enrollment_id));
	if (!locked.size) return;
	const r = await (
		await getPool()
	)
		.request()
		.input('session_id', sql.VarChar(20), sessionId)
		.input('ids', sql.NVarChar(sql.MAX), JSON.stringify([...locked]))
		.query(
			`SELECT enrollment_id, status FROM attendance
       WHERE session_id = @session_id AND enrollment_id IN ${jsonValues('@ids')}`,
		);
	const cur = new Map(r.recordset.map((x) => [x.enrollment_id, x.status]));
	// Dòng if_missing mà đã có điểm danh thì sẽ không ghi (writeAttendance) ⇒ không tính là đổi
	const changes = (x) =>
		cur.has(x.enrollment_id) ? !x.if_missing && cur.get(x.enrollment_id) !== x.status : true;
	if (records.some((x) => locked.has(x.enrollment_id) && changes(x)))
		throw httpError(
			409,
			'Điểm của học viên đã khóa — cần mở khóa điểm (grades:unlock) trước khi sửa điểm danh.',
		);
};

// Mã QR điểm danh: JWT ngắn hạn ký chính session_id (mirror utils/captcha.js)
// — không trạng thái, không cần lưu DB, hết hạn nhanh. FE làm mới QR mỗi 28s;
// TTL 75s để mã vừa biến khỏi màn hình vẫn còn ≥45s — đủ cho đường "chụp ảnh
// mã QR" (mở camera → chụp → xác nhận → tải lên) khi không có HTTPS để quét trực tiếp.
const ATTENDANCE_QR_TTL = '75s';
const ATTENDANCE_QR_PURPOSE = 'course_attendance_qr';
const DEVICE_TAKEN_MSG =
	'Thiết bị này đã dùng để điểm danh cho người khác trong buổi này. Vui lòng dùng thiết bị của chính bạn hoặc liên hệ giảng viên.';

// ─── Điểm danh ───────────────────────────────────────────────────────────
// Học viên đã duyệt của khóa đang theo học chương trình có buổi này (khóa nhiều
// chương trình: chỉ lớp của bài học — xem sessionScope) + trạng thái điểm danh
// (chưa điểm danh thì status = null để FE phân biệt "chưa điểm danh" và "vắng").
const ROSTER_FROM = `
    FROM class_sessions sess
    JOIN course_enrollments e ON e.course_id = sess.course_id AND e.status = 'approved'
    JOIN trainees t ON t.id = e.trainee_id`;
const ROSTER_WHERE = `sess.id = @session_id AND ${SESSION_IN_PROGRAM_SQL('sess', 'e')}`;

const listAttendance = async (sessionId) => {
	const pool = await getPool();
	const r = await pool.request().input('session_id', sql.VarChar(20), sessionId).query(`
    SELECT e.id AS enrollment_id, t.full_name AS trainee_name,
           tp.code AS program_code, tp.name AS program_name,
           ${CLASS_NO_SQL('e')} AS class_no,
           a.id AS attendance_id, a.status, a.note, a.method, a.checked_in_at, a.checked_out_at
    ${ROSTER_FROM}
    LEFT JOIN training_programs tp ON tp.id = e.program_id
    LEFT JOIN attendance a ON a.session_id = sess.id AND a.enrollment_id = e.id
    WHERE ${ROSTER_WHERE}
    ORDER BY t.full_name
  `);
	return r.recordset;
};

// Dòng điểm danh hiện có của lượt ghi danh ở buổi này (khóa dòng tới hết giao dịch) — null nếu chưa có
const currentAttendance = async (tx, sessionId, enrollmentId) =>
	(
		await tx
			.request()
			.input('session_id', sql.VarChar(20), sessionId)
			.input('enrollment_id', sql.VarChar(20), enrollmentId)
			.query(
				`SELECT status, method, checked_in_at FROM attendance
         WHERE session_id = @session_id AND enrollment_id = @enrollment_id FOR UPDATE`,
			)
	).recordset[0] ?? null;

const RECOMPUTE_WARNING =
	'Đã lưu điểm danh nhưng chưa tính lại được tiến độ bài học — mở lại điểm danh buổi này và bấm Lưu để tính lại.';

// Tính lại tiến độ bài học SAU KHI điểm danh đã lưu: bước này lỗi không làm hỏng lần lưu,
// chỉ trả cảnh báo cho bên gọi.
const recomputeProgress = async (sessionId) => {
	try {
		await lessonProgressService.recompute({ sessionId });
		return {};
	} catch (err) {
		logger.warn(`[attendance] ${sessionId}: tính lại tiến độ bài học lỗi — ${err?.message ?? err}`);
		return { warning: RECOMPUTE_WARNING };
	}
};

// Ghi 1 dòng điểm danh tay trong giao dịch tx của bên gọi.
//   - note không gửi (undefined) ⇒ giữ ghi chú cũ; null / chuỗi rỗng ⇒ xóa ghi chú.
//   - đổi trạng thái (kể cả dòng QR / máy chấm công) ⇒ method = 'manual' để đồng bộ máy chấm
//     công sau đó không ghi đè (recordDevicePunch); giờ chấm cũ giữ lại để tra cứu.
//   - ifMissing: chỉ tạo khi buổi này chưa có dòng của học viên — FE gửi trạng thái mặc định
//     "Có mặt" của dòng chưa điểm danh mà giảng viên không chọn; đã có dòng thì không đụng.
const writeAttendance = async (
	tx,
	sessionId,
	{ enrollmentId, status, note, ifMissing = false },
	actorId,
) => {
	const keepNote = note === undefined;
	const req = () =>
		tx
			.request()
			.input('session_id', sql.VarChar(20), sessionId)
			.input('enrollment_id', sql.VarChar(20), enrollmentId)
			.input('status', sql.VarChar(10), status)
			.input('note', sql.NVarChar(255), note || null)
			.input('actor_id', sql.VarChar(20), actorId);
	const cur = await currentAttendance(tx, sessionId, enrollmentId);
	if (!cur) {
		await req().input('new_id', sql.VarChar(20), await genAttendanceId(tx)).query(`
        INSERT INTO attendance (id, session_id, enrollment_id, status, note, method, created_by, updated_by, updated_at)
        VALUES (@new_id, @session_id, @enrollment_id, @status, @note, 'manual', @actor_id, @actor_id, ${nowSql})`);
		return;
	}
	if (ifMissing) return;
	const statusChanged = cur.status !== status;
	if (!statusChanged && keepNote) return;
	const sets = ['status = @status'];
	if (statusChanged) sets.push("method = 'manual'");
	if (!keepNote) sets.push('note = @note');
	await req().query(`
      UPDATE attendance SET ${sets.join(', ')}, updated_at = ${nowSql}, updated_by = @actor_id
      WHERE session_id = @session_id AND enrollment_id = @enrollment_id`);
};

// Điểm danh tay 1 học viên. Trả { warning } khi đã lưu nhưng tính lại tiến độ lỗi.
const setAttendance = async (
	sessionId,
	enrollmentId,
	status,
	note,
	actorId,
	{ recompute = true } = {},
) => {
	await assertAttendanceEditable(sessionId, [{ enrollment_id: enrollmentId, status }]);
	await withTransaction((tx) =>
		writeAttendance(tx, sessionId, { enrollmentId, status, note }, actorId),
	);
	broadcast('update', { entity: 'attendance' });
	// Bài học "đã học" tính theo điểm danh (quyết định 13)
	return recompute ? recomputeProgress(sessionId) : {};
};

// Lưu điểm danh tay cả lô trong 1 giao dịch — cùng thành hoặc cùng hỏng. FE chỉ gửi các dòng
// giảng viên đã sửa (+ dòng chưa điểm danh kèm if_missing); dòng không gửi giữ nguyên.
// Tiến độ bài học tính lại 1 lần sau khi giao dịch thành công; lỗi bước đó chỉ trả cảnh báo.
const bulkSetAttendance = async (sessionId, records, actorId) => {
	const pool = await getPool();
	const roster = new Set(
		(
			await pool
				.request()
				.input('session_id', sql.VarChar(20), sessionId)
				.query(`SELECT e.id ${ROSTER_FROM} WHERE ${ROSTER_WHERE}`)
		).recordset.map((x) => x.id),
	);
	if (records.some((rec) => !roster.has(rec.enrollment_id))) {
		throw httpError(400, 'Có học viên không thuộc lớp (chương trình) của buổi học này.');
	}
	// Kiểm cả lô trước khi ghi dòng nào
	await assertAttendanceEditable(sessionId, records);
	if (records.length) {
		await withTransaction(async (tx) => {
			for (const rec of records) {
				await writeAttendance(
					tx,
					sessionId,
					{
						enrollmentId: rec.enrollment_id,
						status: rec.status,
						note: rec.note,
						ifMissing: rec.if_missing === true,
					},
					actorId,
				);
			}
		});
		broadcast('update', { entity: 'attendance' });
	}
	return recomputeProgress(sessionId);
};

// Phương thức điểm danh dùng được ở buổi học (utils/attendanceMethods) + kiểu chấm công của khóa
// — modal điểm danh dùng để ẩn nút "Hiện mã QR" khi khóa không nhận QR.
const sessionMethods = async (sessionId) => {
	const [methods, course] = await Promise.all([
		attendanceMethods.forSession(sessionId),
		getPool().then((pool) =>
			pool.request().input('session_id', sql.VarChar(20), sessionId).query(`
        SELECT ${courseModeSql('c')} AS attendance_mode, sess.start_time, sess.end_time
        FROM class_sessions sess JOIN courses c ON c.id = sess.course_id
        WHERE sess.id = @session_id`),
		),
	]);
	if (!methods) throw httpError(404, 'Không tìm thấy buổi học.');
	const row = course.recordset[0];
	const mode = row?.attendance_mode ?? null;
	// Khung giờ chấm vào / ra trên máy của buổi này (hộp điểm danh giải thích cho giảng viên)
	let deviceWindow = null;
	if (methods.device && usesSessions(mode)) {
		const settings = await getDeviceSettings();
		const w = sessionWindow(row?.start_time, row?.end_time, settings);
		if (w)
			deviceWindow = {
				require_out: settings.requireOut,
				in_from: hhmm(w.inFrom),
				late_after: hhmm(w.lateTo),
				out_from: hhmm(w.outFrom),
				out_to: hhmm(w.outTo),
			};
	}
	// QR chỉ có nghĩa với khóa chấm theo buổi học
	return {
		...methods,
		qr: methods.qr && usesSessions(mode),
		attendance_mode: mode,
		device_window: deviceWindow,
	};
};

// Phút trong ngày → 'HH:mm' (khung giờ lấn sang ngày trước / sau thì chặn ở 00:00 / 23:59)
const hhmm = (min) => {
	const m = Math.min(Math.max(min, 0), 24 * 60 - 1);
	return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

// Sinh mã QR điểm danh cho 1 buổi học — giảng viên/quản lý (đã qua
// authorizePermission courses:update ở route) hiển thị lên màn hình lớp,
// học viên tự quét bằng tài khoản đã đăng nhập (checkInSelf).
// Khóa không nhận QR (phương thức bị tắt / chấm theo ca) ⇒ không phát mã.
const generateAttendanceQrToken = async (sessionId) => {
	const methods = await sessionMethods(sessionId);
	if (!methods.qr) {
		if (!usesSessions(methods.attendance_mode))
			throw httpError(409, 'Khóa học này không điểm danh theo buổi học nên không dùng mã QR.');
		attendanceMethods.assertTraining(methods, 'qr', await attendanceMethods.systemTraining());
	}
	return signToken(
		'attendance-qr',
		{ session_id: sessionId, purpose: ATTENDANCE_QR_PURPOSE },
		ATTENDANCE_QR_TTL,
	);
};

// Học viên tự điểm danh bằng mã QR vừa quét — actor phải là tài khoản đã được
// gắn với 1 trainee (tài khoản học viên hoặc nhân viên nội viện — traineeOfUser) có ghi danh 'approved' vào
// khóa của buổi học này, đúng chương trình (lớp) có buổi đó.
const checkInSelf = async (token, deviceId, actor) => {
	let decoded;
	try {
		decoded = verifyToken('attendance-qr', token);
	} catch {
		throw httpError(401, 'Mã QR đã hết hạn, vui lòng thử lại.');
	}
	if (decoded.purpose !== ATTENDANCE_QR_PURPOSE) {
		throw httpError(401, 'Mã QR không hợp lệ.');
	}

	const pool = await getPool();
	// Khóa chấm công theo ca / không chấm công: buổi học không nhận QR (giảng viên vẫn điểm danh tay)
	const course = (
		await pool.request().input('session_id', sql.VarChar(20), decoded.session_id).query(`
      SELECT ${courseModeSql('c')} AS attendance_mode, c.name AS course_name, s.title AS subject_name,
             sess.session_date, sess.start_time
      FROM class_sessions sess JOIN courses c ON c.id = sess.course_id
      LEFT JOIN program_lessons s ON s.id = sess.subject_id
      WHERE sess.id = @session_id`)
	).recordset[0];
	if (course && !usesSessions(course.attendance_mode)) {
		throw httpError(
			409,
			course.attendance_mode === 'shift'
				? 'Khóa học này chấm công theo ca — vui lòng điểm danh vào/ra ở mục Điểm danh, không quét QR buổi học.'
				: 'Khóa học này không điểm danh bằng mã QR.',
		);
	}
	// Phương thức QR bị tắt (toàn hệ thống / loại hình) — mã đã phát trước khi tắt cũng không nhận
	const methods = await attendanceMethods.forSession(decoded.session_id);
	if (methods)
		attendanceMethods.assertTraining(methods, 'qr', await attendanceMethods.systemTraining());
	// Học viên học nhiều lớp trong khóa: buổi chung (không gắn bài) khớp nhiều lượt
	// ghi danh ⇒ quét 1 lần ghi đủ các lượt đó.
	const enrollRes = await pool
		.request()
		.input('session_id', sql.VarChar(20), decoded.session_id)
		.input('user_id', sql.VarChar(20), actor.id).query(`
      SELECT e.id AS enrollment_id, e.trainee_id, t.full_name ${ROSTER_FROM}
      WHERE ${ROSTER_WHERE} AND ${TRAINEE_OF_USER_SQL('t', '@user_id')}
    `);
	if (!enrollRes.recordset.length) {
		throw httpError(403, 'Bạn không có trong danh sách học viên của buổi học này.');
	}
	// Lượt ghi danh đã khóa điểm: không tự điểm danh thêm (L-11)
	const locked = await gradebook().lockedEnrollmentIds(
		enrollRes.recordset.map((e) => e.enrollment_id),
	);
	const enrollments = enrollRes.recordset.filter((e) => !locked.has(e.enrollment_id));
	if (!enrollments.length) {
		throw httpError(409, 'Điểm khóa học của bạn đã khóa, không điểm danh thêm được.');
	}

	// 1 thiết bị chỉ điểm danh cho 1 học viên mỗi buổi — chặn cầm máy đăng nhập
	// lần lượt tài khoản người khác để điểm danh hộ. Chính học viên quét lại
	// (kể cả từ máy khác) vẫn được, ghi đè mã thiết bị (trạng thái / giờ quét đầu giữ nguyên).
	for (const enrollment of enrollments) {
		const deviceTaken = await withTransaction(async (tx) => {
			const req = () =>
				tx
					.request()
					.input('session_id', sql.VarChar(20), decoded.session_id)
					.input('enrollment_id', sql.VarChar(20), enrollment.enrollment_id)
					.input('trainee_id', sql.VarChar(20), enrollment.trainee_id)
					.input('device_id', sql.VarChar(64), deviceId)
					.input('actor_id', sql.VarChar(20), actor.id);
			const taken = await req().query(`
        SELECT 1 AS x FROM attendance a JOIN course_enrollments ae ON ae.id = a.enrollment_id
        WHERE a.session_id = @session_id AND a.checkin_device_id = @device_id
          AND ae.trainee_id <> @trainee_id`);
			if (taken.recordset.length) return true;
			const cur = await currentAttendance(tx, decoded.session_id, enrollment.enrollment_id);
			if (cur) {
				// Giảng viên đã chốt tay ⇒ giữ nguyên. Dòng QR / máy chấm công: quét lại không đổi
				// trạng thái, giữ giờ chấm đầu tiên — chỉ ghi nhận thiết bị vừa quét.
				if (cur.method === 'manual') return false;
				await req().query(`
          UPDATE attendance SET checked_in_at = COALESCE(checked_in_at, ${utcNowSql}),
                 checkin_device_id = @device_id, updated_at = ${nowSql}, updated_by = @actor_id
          WHERE session_id = @session_id AND enrollment_id = @enrollment_id`);
			} else {
				await req().input('new_id', sql.VarChar(20), await genAttendanceId(tx)).query(`
          INSERT INTO attendance (id, session_id, enrollment_id, status, method, checked_in_at, checkin_device_id, created_by, updated_by, updated_at)
          VALUES (@new_id, @session_id, @enrollment_id, 'present', 'qr', ${utcNowSql}, @device_id, @actor_id, @actor_id, ${nowSql})`);
			}
			return false;
		});
		if (deviceTaken) {
			throw httpError(403, DEVICE_TAKEN_MSG);
		}
	}
	broadcast('update', { entity: 'attendance' });
	await lessonProgressService.recompute({ sessionId: decoded.session_id });
	// Màn quét hiện "<tên> đã điểm danh lúc <giờ>" — giờ chấm đầu tiên (quét lại giữ giờ cũ);
	// giảng viên đã chốt tay mà chưa có giờ chấm ⇒ null
	const checkedInAt = (
		await pool
			.request()
			.input('session_id', sql.VarChar(20), decoded.session_id)
			.input('enrollment_id', sql.VarChar(20), enrollments[0].enrollment_id)
			.query(
				'SELECT checked_in_at FROM attendance WHERE session_id = @session_id AND enrollment_id = @enrollment_id',
			)
	).recordset[0]?.checked_in_at;
	return {
		session_id: decoded.session_id,
		full_name: enrollments[0].full_name,
		course_name: course?.course_name ?? null,
		subject_name: course?.subject_name ?? null,
		session_date: course?.session_date ?? null,
		start_time: course?.start_time ?? null,
		checked_in_at: checkedInAt ?? null,
	};
};

const ATTENDED = new Set(['present', 'late']);

/**
 * Trạng thái điểm danh từ 2 lượt chấm máy — VÀO đầu buổi, RA cuối buổi (hàm thuần — test riêng).
 *   inStatus: trạng thái theo giờ vào ('present' | 'late'); null = chưa chấm vào.
 *   Bắt buộc chấm ra: thiếu lượt nào cũng là Vắng — đang học (chưa tới giờ ra) cũng tạm Vắng,
 *   chấm ra là tự thành Có mặt / Muộn. Không bắt buộc: có lượt vào là đủ.
 *   Chỉ có lượt ra (vào lớp lúc gần hết buổi): Vắng. Giờ đã chấm vẫn ghi để giảng viên xem.
 */
const deviceStatus = ({ inStatus, hasOut, requireOut }) =>
	inStatus && (hasOut || !requireOut) ? inStatus : 'absent';

// Điểm danh từ máy chấm công vân tay (modules/attendanceDevices/punchMatcher). Không tự
// broadcast / tính lại tiến độ — bên gọi làm 1 lần sau cả lô. Trả kết quả cho lượt chấm:
//   'locked'      điểm đã khóa (L-11) — không ghi
//   'kept_manual' giảng viên đã điểm danh tay buổi này — giữ nguyên, không ghi đè
//   'matched'     đã ghi; giữ lượt VÀO sớm nhất (kể cả giờ quét QR) và lượt RA muộn nhất
/**
 * @param {{ sessionId: string, enrollmentId: string, kind: 'in'|'out', punchedAt: Date,
 *   deviceTag: string, inStatusOf: (d: Date) => 'present'|'late', requireOut?: boolean }} p
 */
const recordDevicePunch = async ({
	sessionId,
	enrollmentId,
	kind,
	punchedAt,
	deviceTag,
	inStatusOf,
	requireOut = false,
}) => {
	if ((await gradebook().lockedEnrollmentIds([enrollmentId])).size) return 'locked';
	return withTransaction(async (tx) => {
		const cur = (
			await tx
				.request()
				.input('session_id', sql.VarChar(20), sessionId)
				.input('enrollment_id', sql.VarChar(20), enrollmentId).query(`
        SELECT method, status, checked_in_at, checked_out_at FROM attendance
        WHERE session_id = @session_id AND enrollment_id = @enrollment_id FOR UPDATE`)
		).recordset[0];
		if (cur?.method === 'manual') return 'kept_manual';
		let inAt = cur?.checked_in_at ?? null;
		let outAt = cur?.checked_out_at ?? null;
		if (kind === 'out') {
			if (outAt && outAt.getTime() >= punchedAt.getTime()) return 'matched';
			outAt = punchedAt;
		} else {
			if (inAt && inAt.getTime() <= punchedAt.getTime()) return 'matched';
			inAt = punchedAt;
		}
		// Lượt ra đến sau: dòng đang Có mặt / Muộn (QR, máy khi chưa bắt buộc chấm ra) ⇒ giữ trạng
		// thái đó; dòng đang Vắng vì chờ chấm ra ⇒ tính lại theo giờ vào
		const inStatus = !inAt
			? null
			: kind === 'out' && cur && ATTENDED.has(cur.status)
				? cur.status
				: inStatusOf(inAt);
		const req = () =>
			tx
				.request()
				.input('session_id', sql.VarChar(20), sessionId)
				.input('enrollment_id', sql.VarChar(20), enrollmentId)
				.input('status', sql.VarChar(10), deviceStatus({ inStatus, hasOut: !!outAt, requireOut }))
				.input('checked_in_at', sql.DateTime2, inAt)
				.input('checked_out_at', sql.DateTime2, outAt)
				.input('device_id', sql.VarChar(64), deviceTag);
		if (!cur) {
			const [inDev, outDev] = kind === 'in' ? ['@device_id', 'NULL'] : ['NULL', '@device_id'];
			await req().input('new_id', sql.VarChar(20), await genAttendanceId(tx)).query(`
        INSERT INTO attendance (id, session_id, enrollment_id, status, method, checked_in_at, checkin_device_id,
                                checked_out_at, checkout_device_id, updated_at)
        VALUES (@new_id, @session_id, @enrollment_id, @status, 'device', @checked_in_at, ${inDev},
                @checked_out_at, ${outDev}, ${nowSql})`);
			return 'matched';
		}
		const deviceCol = kind === 'in' ? 'checkin_device_id' : 'checkout_device_id';
		await req().query(`
        UPDATE attendance SET status = @status, method = 'device', checked_in_at = @checked_in_at,
               checked_out_at = @checked_out_at, ${deviceCol} = @device_id, updated_at = ${nowSql}
        WHERE session_id = @session_id AND enrollment_id = @enrollment_id`);
		return 'matched';
	});
};

/**
 * Điểm danh phần học trực tuyến từ nhật ký tham dự (onlineAttendanceLog.parseLog): khớp học viên
 * của buổi theo email; ai đủ `minMinutes` (để trống = có mặt trong nhật ký là đủ) ⇒ "Có mặt",
 * method 'online', ghi chú số phút. Dòng đã "Có mặt" giữ nguyên. Chỉ buổi của khóa "trực tiếp
 * kết hợp trực tuyến" (courses.delivery_mode = 'blended').
 * @param {string} sessionId
 * @param {{ email: string, name?: string, minutes: number|null }[]} entries
 * @param {string} actorId
 * @param {{ minMinutes?: number|null }} [opts]
 */
const importOnlineAttendance = async (sessionId, entries, actorId, { minMinutes = null } = {}) => {
	const pool = await getPool();
	const mode = await pool
		.request()
		.input('session_id', sql.VarChar(20), sessionId)
		.query(
			'SELECT c.delivery_mode FROM class_sessions s JOIN courses c ON c.id = s.course_id WHERE s.id = @session_id',
		);
	if (!mode.recordset[0]) throw httpError(404, 'Không tìm thấy buổi học.');
	if (mode.recordset[0].delivery_mode !== 'blended')
		throw httpError(
			409,
			'Chỉ nhập nhật ký trực tuyến cho khóa có hình thức "Trực tiếp kết hợp trực tuyến" (chọn ở phần tóm tắt đầu trang khóa học).',
		);
	const roster = (
		await pool
			.request()
			.input('session_id', sql.VarChar(20), sessionId)
			.query(
				`SELECT e.id AS enrollment_id, LOWER(TRIM(t.email)) AS email, t.full_name, a.status ${ROSTER_FROM}
         LEFT JOIN attendance a ON a.session_id = sess.id AND a.enrollment_id = e.id
         WHERE ${ROSTER_WHERE}`,
			)
	).recordset;
	const byEmail = new Map(roster.filter((x) => x.email).map((x) => [x.email, x]));
	const matched = [];
	const tooShort = [];
	const unmatched = [];
	for (const en of entries) {
		const rec = byEmail.get(en.email);
		if (!rec) unmatched.push(en.email);
		else if (minMinutes && (en.minutes ?? 0) < minMinutes)
			tooShort.push({ name: rec.full_name, minutes: en.minutes });
		else matched.push({ rec, minutes: en.minutes });
	}
	const toWrite = matched.filter((m) => m.rec.status !== 'present');
	await assertAttendanceEditable(
		sessionId,
		toWrite.map((m) => ({ enrollment_id: m.rec.enrollment_id, status: 'present' })),
	);
	if (toWrite.length) {
		await withTransaction(async (tx) => {
			for (const { rec, minutes } of toWrite) {
				const note =
					minutes === null || minutes === undefined
						? 'Nhật ký trực tuyến'
						: `Nhật ký trực tuyến: ${Math.round(minutes)} phút`;
				const q = tx
					.request()
					.input('session_id', sql.VarChar(20), sessionId)
					.input('enrollment_id', sql.VarChar(20), rec.enrollment_id)
					.input('note', sql.NVarChar(255), note)
					.input('actor_id', sql.VarChar(20), actorId);
				if (rec.status) {
					await q.query(`UPDATE attendance SET status = 'present', method = 'online', note = @note,
              updated_at = ${nowSql}, updated_by = @actor_id
            WHERE session_id = @session_id AND enrollment_id = @enrollment_id`);
				} else {
					await q.input('new_id', sql.VarChar(20), await genAttendanceId(tx)).query(`
            INSERT INTO attendance (id, session_id, enrollment_id, status, note, method, created_by, updated_by, updated_at)
            VALUES (@new_id, @session_id, @enrollment_id, 'present', @note, 'online', @actor_id, @actor_id, ${nowSql})`);
				}
			}
		});
		broadcast('update', { entity: 'attendance' });
	}
	const progress = toWrite.length ? await recomputeProgress(sessionId) : {};
	return {
		marked: toWrite.length,
		already_present: matched.length - toWrite.length,
		too_short: tooShort,
		unmatched,
		...progress,
	};
};

module.exports = {
	importOnlineAttendance,
	recordDevicePunch,
	deviceStatus,
	listAttendance,
	setAttendance,
	bulkSetAttendance,
	generateAttendanceQrToken,
	sessionMethods,
	checkInSelf,
};
