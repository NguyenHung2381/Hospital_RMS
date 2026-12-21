const { getPool, sql, withTransaction, jsonValues, nowSql } = require('../../../config/db');
const { genAttendanceId } = require('../../../utils/idGenerator');
const { broadcast } = require('../../events/eventService');
const { httpError } = require('../../../utils/httpError');
const { SESSION_IN_PROGRAM_SQL } = require('./sessionScope');
const { CLASS_NO_SQL } = require('./programClassService');
const lessonProgressService = require('./lessonProgressService');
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
//   - đổi trạng thái (kể cả dòng QR / máy chấm công cũ) ⇒ method = 'manual'; giờ chấm cũ giữ lại
//     để tra cứu.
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

module.exports = {
	listAttendance,
	setAttendance,
	bulkSetAttendance,
};
