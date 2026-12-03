/**
 * Chốt sổ khoá học (migration 2027-03-01_chot_so_khoa_hoc): khoá đã kết thúc (đã qua end_date,
 * không hủy, không mở liên tục — như display_status 'completed' ở courseService)
 * được chốt ⇒ trigger CSDL chặn mọi thay đổi điểm danh / điểm / ghi danh của khoá. Mở lại sổ cần
 * quyền courses:reopen và lý do; mỗi lần chốt / mở ghi vào course_closing_log.
 */
const { sql, withActorTransaction, getPool, nowSql } = require('../../../config/db');
const { httpError } = require('../../../utils/httpError');
const { vnTodaySql } = require('../../../utils/dbTime');
const { broadcast } = require('../../events/eventService');

const lockCourse = async (tx, courseId) =>
	(
		await tx
			.request()
			.input('id', sql.VarChar(20), courseId)
			.query(
				`SELECT id, status, closed_at,
				        (status <> 'cancelled' AND NOT is_rolling AND end_date IS NOT NULL
				         AND ${vnTodaySql} > end_date) AS ended
				 FROM courses WHERE id = @id FOR UPDATE`,
			)
	).recordset[0];

const writeLog = (tx, courseId, action, actorId, reason = null) =>
	tx
		.request()
		.input('course_id', sql.VarChar(20), courseId)
		.input('action', sql.VarChar(10), action)
		.input('reason', sql.NVarChar(500), reason)
		.input('actor_id', sql.VarChar(20), actorId)
		.query(`INSERT INTO course_closing_log (course_id, action, reason, actor_id)
            VALUES (@course_id, @action, @reason, @actor_id)`);

const changed = (courseId) => broadcast('update', { entity: 'course', id: courseId });

/** Chốt sổ: chỉ khoá đã kết thúc, chưa chốt. */
const close = async (courseId, actorId) => {
	await withActorTransaction(actorId, async (tx) => {
		const c = await lockCourse(tx, courseId);
		if (!c) throw httpError(404, 'Không tìm thấy khóa học');
		if (c.closed_at) throw httpError(409, 'Khóa học đã chốt sổ');
		if (!c.ended)
			throw httpError(
				409,
				'Chỉ chốt sổ được khóa học đã kết thúc (đã qua ngày kết thúc, không hủy)',
			);
		await tx
			.request()
			.input('id', sql.VarChar(20), courseId)
			.input('actor_id', sql.VarChar(20), actorId)
			.query(`UPDATE courses SET closed_at = ${nowSql}, closed_by = @actor_id WHERE id = @id`);
		await writeLog(tx, courseId, 'close', actorId);
	});
	changed(courseId);
};

/** Mở lại sổ (quyền courses:reopen): bắt buộc lý do, ghi nhật ký. */
const reopen = async (courseId, actorId, reason) => {
	const note = String(reason ?? '').trim();
	if (note.length < 5) throw httpError(400, 'Ghi lý do mở lại sổ (ít nhất 5 ký tự)');
	await withActorTransaction(actorId, async (tx) => {
		const c = await lockCourse(tx, courseId);
		if (!c) throw httpError(404, 'Không tìm thấy khóa học');
		if (!c.closed_at) throw httpError(409, 'Khóa học chưa chốt sổ');
		await tx
			.request()
			.input('id', sql.VarChar(20), courseId)
			.query('UPDATE courses SET closed_at = NULL, closed_by = NULL WHERE id = @id');
		await writeLog(tx, courseId, 'reopen', actorId, note.slice(0, 500));
	});
	changed(courseId);
};

/** Nhật ký chốt / mở lại sổ của khoá, mới nhất trước. */
const history = async (courseId) => {
	const pool = await getPool();
	const r = await pool.request().input('course_id', sql.VarChar(20), courseId).query(`
      SELECT l.id, l.action, l.reason, l.actor_id, u.full_name AS actor_name, l.created_at
      FROM course_closing_log l
      LEFT JOIN users u ON u.id = l.actor_id
      WHERE l.course_id = @course_id
      ORDER BY l.created_at DESC, l.id DESC`);
	return r.recordset;
};

module.exports = { close, reopen, history };
