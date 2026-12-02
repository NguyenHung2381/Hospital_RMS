/**
 * practiceCompletionService.js — báo khi hồ sơ thực hành GPHN chuyển tiến độ "Hoàn thành":
 *   - học viên (tài khoản cổng học viên): đã hoàn thành, liên hệ phòng Đào tạo nhận giấy tờ
 *     để làm hồ sơ đề nghị cấp giấy phép hành nghề;
 *   - phòng Đào tạo (courses:update phạm vi toàn bộ): 1 thông báo tổng hợp mỗi lượt job
 *     practice_complete — danh sách học viên vừa hoàn thành, để cấp giấy chứng nhận.
 * Hai đường vào: job tự chuyển (practiceAutoService.completeFinished, có tổng hợp) và cán bộ
 * đổi tay ở form hồ sơ (enrollmentProgramService.updateEnrollment — chỉ báo học viên, người
 * đổi đã biết). Nhập sổ thực hành (practiceBookWriter) KHÔNG báo: đó là dữ liệu cũ.
 * Mỗi hồ sơ báo 1 lần (markOnce) — đổi qua lại "Đang học" ↔ "Hoàn thành" không báo lặp.
 * Email theo công tắc MAIL_EVENT_PRACTICE_ROTATION như các thông báo thực hành khác.
 */
const { getPool, sql, jsonRows } = require('../../../config/db');
const notificationService = require('../../notifications/notificationService');
const { markOnce } = require('../../../jobs/dedupe');
const logger = require('../../../config/logger');
const { dayStr } = require('./rotationPlanner');
const { todayKeyVN } = require('../../../utils/vnDate');

const JOB = 'practice_completed_notice';
const TYPE = 'practice_completed';
const MAIL_EVENT = 'PRACTICE_ROTATION';
const GPHN_TYPE = 'TRNTP-GPHN';
// Số dòng tối đa liệt kê trong thông báo tổng hợp gửi phòng Đào tạo
const SUMMARY_LINES = 15;

const dmy = (v) => {
	const d = dayStr(v);
	return d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '';
};

/** Hồ sơ thực hành (khóa GPHN / rolling) đang ở tiến độ "Hoàn thành" trong `ids`. */
const loadCompleted = async (ids) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids.map((id) => ({ id }))))
		.input('gphn', sql.VarChar(20), GPHN_TYPE).query(`
      SELECT e.id, e.practice_code, e.progress_date, e.end_date,
             t.full_name AS trainee_name, t.user_id AS trainee_user_id,
             tp.name AS program_name
      FROM course_enrollments e
      JOIN courses c ON c.id = e.course_id
      JOIN trainees t ON t.id = e.trainee_id
      LEFT JOIN training_programs tp ON tp.id = e.program_id
      WHERE e.id IN (SELECT j.id FROM ${jsonRows('@ids', 'j', [['id', 'VARCHAR(20)']])})
        AND e.progress_status = 'completed'
        AND (c.is_rolling = 'true' OR c.training_type_id = @gphn)
      ORDER BY t.full_name`);
	return r.recordset;
};

const notifyTrainee = (e) => {
	const program = e.program_name ? ` — ${e.program_name}` : '';
	const code = e.practice_code ? ` ${e.practice_code}` : '';
	const day = dmy(e.progress_date || e.end_date) || dmy(todayKeyVN());
	return notificationService.pushWithEmail(
		TYPE,
		'Bạn đã hoàn thành thực hành GPHN',
		[e.trainee_user_id],
		{
			message: `Hồ sơ thực hành${code}${program} hoàn thành ngày ${day}. Liên hệ phòng Đào tạo để nhận giấy chứng nhận / giấy xác nhận quá trình thực hành và làm hồ sơ đề nghị cấp giấy phép hành nghề.`,
			refId: e.id,
			refType: 'practice_record',
			mailEvent: MAIL_EVENT,
		},
	);
};

/**
 * Báo các hồ sơ vừa chuyển "Hoàn thành". Lỗi gửi 1 hồ sơ không chặn hồ sơ khác, không ném
 * ra ngoài (việc lưu tiến độ đã xong).
 * @param {string[]} ids
 * @param {{ summary?: boolean }} [opts] summary: gửi thêm bản tổng hợp cho phòng Đào tạo
 * @returns {Promise<number>} số hồ sơ đã báo
 */
const notifyCompleted = async (ids, { summary = false } = {}) => {
	if (!ids?.length) return 0;
	try {
		const rows = await loadCompleted([...new Set(ids)]);
		/** @type {string[]} */
		const lines = [];
		for (const e of rows) {
			if (!(await markOnce(JOB, e.id))) continue;
			const who = `${e.trainee_name}${e.practice_code ? ` (${e.practice_code})` : ''}`;
			lines.push(
				`• ${who}${e.program_name ? `: ${e.program_name}` : ''}${e.trainee_user_id ? '' : ' (chưa có tài khoản học viên)'}`,
			);
			if (!e.trainee_user_id) continue;
			try {
				await notifyTrainee(e);
			} catch (err) {
				logger.error(`[${JOB}] hồ sơ ${e.id}:`, err.message);
			}
		}
		if (summary && lines.length) {
			// require muộn: practiceReminderService kéo theo cấu hình / quyền
			const staff = await require('./practiceReminderService').trainingStaff();
			const shown = lines.slice(0, SUMMARY_LINES);
			const more = lines.length - shown.length;
			await notificationService.pushWithEmail(
				TYPE,
				`Thực hành GPHN: ${lines.length} học viên đã hoàn thành`,
				staff,
				{
					message: `${shown.join('\n')}${more > 0 ? `\n… và ${more} học viên khác.` : ''}\nCấp giấy chứng nhận ở màn Hồ sơ thực hành GPHN, lọc "Hoàn thành".`,
					refType: 'practice_completed',
					mailEvent: MAIL_EVENT,
				},
			);
		}
		if (lines.length) logger.info(`[${JOB}] Đã báo ${lines.length} hồ sơ hoàn thành thực hành.`);
		return lines.length;
	} catch (err) {
		logger.error(`[${JOB}]`, err.message);
		return 0;
	}
};

module.exports = { notifyCompleted, JOB, TYPE };
