// Học viên CẦN có trên máy chấm công (mã HV + 8 số ⇔ PIN), một trong hai:
//   - ghi danh đang hiệu lực (training/courses/activeEnrollment) của khóa đã/sắp bắt đầu
//     (≤ UPCOMING_DAYS ngày) và chưa quá cleanupDays ngày sau khi kết thúc;
//   - được đẩy tay ở trang Tất cả học viên (attendance_device_manual) và chưa quá until_date.
const { sql, vnTodaySql: VN_TODAY, jsonValues } = require('../../config/db');
const { nowSql } = require('../../utils/dbTime');
const { ACTIVE_ENROLLMENT_SQL } = require('../training/courses/activeEnrollment');

const UPCOMING_DAYS = 7;

/**
 * @param {any} runner pool hoặc transaction
 * @param {number} cleanupDays
 * @param {string} [traineeId] chỉ kiểm 1 học viên
 * @returns {Promise<{ trainee_id: string, full_name: string }[]>}
 */
const desiredTrainees = async (runner, cleanupDays, traineeId) => {
	const req = runner
		.request()
		.input('upcoming', sql.Int, UPCOMING_DAYS)
		.input('cleanup', sql.Int, cleanupDays);
	if (traineeId) req.input('trainee_id', sql.VarChar(20), traineeId);
	return (
		await req.query(`
      SELECT t.id AS trainee_id, t.full_name
      FROM trainees t
      WHERE t.is_active AND t.hidden_at IS NULL AND t.id ~ '^HV[0-9]{8}$'${traineeId ? ' AND t.id = @trainee_id' : ''}
        AND (
          EXISTS (
            SELECT 1 FROM course_enrollments e JOIN courses c ON c.id = e.course_id
            WHERE e.trainee_id = t.id AND ${ACTIVE_ENROLLMENT_SQL('e', 'c')}
              AND (COALESCE(e.start_date, c.start_date) IS NULL
                   OR COALESCE(e.start_date, c.start_date) <= ${VN_TODAY} + @upcoming)
              AND (COALESCE(e.end_date, c.end_date) IS NULL
                   OR COALESCE(e.end_date, c.end_date) + @cleanup >= ${VN_TODAY}))
          OR EXISTS (
            SELECT 1 FROM attendance_device_manual m
            WHERE m.trainee_id = t.id AND m.until_date >= ${VN_TODAY}))`)
	).recordset;
};

/**
 * Đẩy tay học viên xuống máy: giữ trên máy tới hôm nay + days (không rút ngắn hạn đang có).
 * @param {any} runner pool hoặc transaction
 * @param {string[]} traineeIds
 * @param {number} days
 * @param {string|null} actorId
 */
const keepOnDevices = async (runner, traineeIds, days, actorId) => {
	if (!traineeIds.length) return;
	await runner
		.request()
		.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(traineeIds))
		.input('days', sql.Int, days)
		.input('actor_id', sql.VarChar(20), actorId).query(`
      INSERT INTO attendance_device_manual AS tgt (trainee_id, until_date, created_by)
      SELECT j.value, ${VN_TODAY} + @days, @actor_id
      FROM ${jsonValues('@ids', { type: 'VARCHAR(20)' })} j
      ON CONFLICT (trainee_id) DO UPDATE SET
        until_date = GREATEST(tgt.until_date, EXCLUDED.until_date),
        updated_at = ${nowSql}, updated_by = @actor_id`);
};

module.exports = { desiredTrainees, keepOnDevices, UPCOMING_DAYS };
