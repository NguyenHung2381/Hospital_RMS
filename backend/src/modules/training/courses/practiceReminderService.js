/**
 * practiceReminderService.js — job hằng ngày: báo trước khi học viên thực hành GPHN chuyển khoa
 * hoặc kết thúc khóa, để khoa mới / người hướng dẫn (NHD) chủ động liên hệ học viên.
 *
 * Vòng đang học (chưa có kết quả, hồ sơ đã duyệt, đang học) mà hôm nay đã tới ngày báo trước
 * (ngày kết thúc lùi PRACTICE_ROTATION_NOTICE_DAYS ngày làm việc — practiceTimeline):
 *   - còn vòng kế tiếp ⇒ "chuyển khoa": báo trưởng khoa mới (departments.head_user_id), NHD
 *     vòng mới, học viên (tài khoản cổng học viên), NHD vòng hiện tại (nhắc đánh giá);
 *   - hết vòng ⇒ "kết thúc khóa": báo học viên và NHD vòng hiện tại;
 *   - phòng Đào tạo (courses:update phạm vi toàn bộ) nhận 1 thông báo tổng hợp mỗi ngày.
 * Mỗi vòng chỉ báo 1 lần cho mỗi ngày kết thúc (markOnce — job chạy lại / nhiều worker không
 * báo trùng; đổi ngày kết thúc thì báo lại theo ngày mới). Email theo công tắc
 * MAIL_EVENT_PRACTICE_ROTATION (mặc định tắt).
 */
const { getPool, sql, jsonRows } = require('../../../config/db');
const notificationService = require('../../notifications/notificationService');
const { findActiveUserIdsWhere } = require('../../access/permissionService');
const { hasPermission } = require('../../../permissions/authz');
const { markOnce } = require('../../../jobs/dedupe');
const { todayKeyVN, fmtDateUTC: dmy } = require('../../../utils/vnDate');
const logger = require('../../../config/logger');
const { courseScope } = require('./coursePolicy');
const { dayStr, shortDept } = require('./rotationPlanner');
const { noticeDays, workCalendar, noticeDate } = require('./practiceTimeline');

// Số ngày lễ liên tiếp dài nhất cần tính trước (Tết ~ 9 ngày nghỉ liền, gồm cả T7/CN)
const HOLIDAY_SLACK = 14;

const JOB = 'practice_rotation_notice';
const TYPE = 'practice_rotation';
const MAIL_EVENT = 'PRACTICE_ROTATION';
// Số dòng tối đa liệt kê trong thông báo tổng hợp gửi phòng Đào tạo
const SUMMARY_LINES = 15;
const addDays = (ymd, n) => {
	const d = new Date(`${ymd}T00:00:00Z`);
	d.setUTCDate(d.getUTCDate() + n);
	return d.toISOString().slice(0, 10);
};
// "Khoa Phụ Sản" giữ nguyên; tên trong danh mục không có chữ khoa/trung tâm thì thêm "khoa"
const deptLabel = (name) => {
	const n = String(name ?? '').trim();
	if (!n) return 'khoa (chưa chọn)';
	return /^(khoa|trung tâm|phòng|đơn vị)\b/i.test(n) ? n : `khoa ${shortDept(n)}`;
};

/**
 * Vòng tới hạn báo hôm nay, kèm vòng kế tiếp (null = vòng cuối). Thuần đọc — test được.
 * `cal`: lịch ngày lễ (practiceTimeline.workCalendar) — ngày lễ không tính là ngày làm việc.
 * @returns {Promise<Array<{ cur: any, next: any }>>}
 */
const findDue = async (pool, today, n, cal = null) => {
	// Lùi n ngày làm việc ≤ n + 2·⌈n/5⌉ + 2 ngày lịch (+ tối đa HOLIDAY_SLACK ngày lễ liền kề, vd
	// Tết) ⇒ chỉ cần vòng kết thúc tới mốc đó; lọc chính xác bằng noticeDate bên dưới.
	const until = addDays(today, n + 2 * Math.ceil(n / 5) + 2 + (cal ? HOLIDAY_SLACK : 0));
	const cur = (
		await pool.request().input('today', sql.Date, today).input('until', sql.Date, until).query(`
      SELECT r.id, r.enrollment_id, r.seq, r.department_name, r.end_date, r.mentor_user_id,
             e.practice_code, t.full_name AS trainee_name, t.user_id AS trainee_user_id
      FROM enrollment_rotations r
      JOIN course_enrollments e ON e.id = r.enrollment_id
      JOIN trainees t ON t.id = e.trainee_id
      WHERE r.result = 'pending' AND r.start_date <= @today AND r.end_date >= @today AND r.end_date <= @until
        AND e.status = 'approved' AND COALESCE(e.progress_status, 'in_progress') = 'in_progress'
      ORDER BY r.end_date, t.full_name`)
	).recordset.filter((x) => noticeDate(x.end_date, n, cal) <= today);
	if (!cur.length) return [];
	const ids = [...new Set(cur.map((x) => x.enrollment_id))];
	const later = (
		await pool
			.request()
			.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(ids.map((id) => ({ id }))))
			.input('today', sql.Date, today).query(`
        SELECT r.id, r.enrollment_id, r.seq, r.start_date, r.end_date, r.department_name,
               r.mentor_user_id, r.mentor_name, d.name AS current_department_name, d.head_user_id
        FROM enrollment_rotations r
        LEFT JOIN departments d ON d.id = r.department_id
        WHERE r.enrollment_id IN (SELECT j.id FROM ${jsonRows('@ids', 'j', [['id', 'VARCHAR(20)']])})
          AND r.result = 'pending' AND r.start_date > @today
        ORDER BY r.start_date, r.seq`)
	).recordset;
	return cur.map((c) => ({
		cur: c,
		next:
			later.find(
				(x) => x.enrollment_id === c.enrollment_id && dayStr(x.start_date) > dayStr(c.end_date),
			) ?? null,
	}));
};

// Phòng Đào tạo: có quyền sửa khóa học trên toàn bộ khóa (không phải giảng viên phạm vi 'assigned')
const trainingStaff = () =>
	findActiveUserIdsWhere(
		(u) => hasPermission(u, 'courses', 'update') && courseScope(u, 'update') !== 'assigned',
	);

const push = (title, userIds, message, enrollmentId) =>
	notificationService.pushWithEmail(TYPE, title, [...new Set(userIds.filter(Boolean))], {
		message,
		refId: enrollmentId,
		refType: 'practice_record',
		mailEvent: MAIL_EVENT,
	});

/** Gửi thông báo cho 1 vòng tới hạn. Trả dòng tóm tắt cho thông báo tổng hợp + có chuyển khoa không. */
const notifyOne = async ({ cur, next }) => {
	const who = `${cur.trainee_name}${cur.practice_code ? ` (${cur.practice_code})` : ''}`;
	const here = deptLabel(cur.department_name);
	const endText = dmy(cur.end_date);
	// NHD vòng hiện tại: nhắc đánh giá kết quả vòng
	if (cur.mentor_user_id)
		await push(
			`${who} kết thúc vòng tại ${here} ngày ${endText}`,
			[cur.mentor_user_id],
			'Nhắc đánh giá kết quả vòng thực hành ở mục "Hướng dẫn thực hành".',
			cur.enrollment_id,
		);
	if (!next) {
		await push(
			`Khóa thực hành của bạn kết thúc ngày ${endText}`,
			[cur.trainee_user_id],
			`Vòng cuối tại ${here}. Liên hệ phòng Đào tạo để hoàn tất hồ sơ.`,
			cur.enrollment_id,
		);
		return {
			switching: false,
			line: `• ${who}: kết thúc khóa ngày ${endText} (vòng cuối tại ${here})`,
		};
	}
	const there = deptLabel(next.current_department_name || next.department_name);
	const span = `${dmy(next.start_date)}–${dmy(next.end_date)}`;
	const mentor = next.mentor_name || 'chưa phân công';
	await push(
		`Học viên ${who} chuyển đến ${there} từ ${dmy(next.start_date)}`,
		[next.head_user_id, next.mentor_user_id],
		`Thời gian tại khoa: ${span}. Người hướng dẫn: ${mentor}. Đang thực hành tại ${here} đến ${endText}.`,
		cur.enrollment_id,
	);
	await push(
		`Bạn sẽ chuyển sang ${there} từ ${dmy(next.start_date)}`,
		[cur.trainee_user_id],
		`Kết thúc vòng tại ${here} ngày ${endText}. Thời gian tại khoa mới: ${span}. Người hướng dẫn: ${mentor}.`,
		cur.enrollment_id,
	);
	return {
		switching: true,
		line: `• ${who}: ${here} → ${there} từ ${dmy(next.start_date)}${next.mentor_user_id ? '' : ' (chưa có NHD)'}`,
	};
};

const run = async () => {
	const pool = await getPool();
	const today = todayKeyVN();
	const [n, cal] = await Promise.all([noticeDays(), workCalendar()]);
	const due = await findDue(pool, today, n, cal);
	/** @type {Array<{ switching: boolean, line: string }>} */
	const sent = [];
	for (const item of due) {
		if (!(await markOnce(JOB, `${item.cur.id}:${dayStr(item.cur.end_date)}`))) continue;
		try {
			sent.push(await notifyOne(item));
		} catch (err) {
			logger.error(`[job:${JOB}] vòng ${item.cur.id}:`, err.message);
		}
	}
	if (!sent.length) return 0;
	const lines = sent.map((x) => x.line);
	const switching = sent.filter((x) => x.switching).length;
	const finishing = sent.length - switching;
	const title = [
		switching ? `${switching} học viên sắp chuyển khoa` : null,
		finishing ? `${finishing} học viên sắp kết thúc khóa` : null,
	]
		.filter(Boolean)
		.join(', ');
	const shown = lines.slice(0, SUMMARY_LINES);
	const more = lines.length - shown.length;
	await notificationService.pushWithEmail(TYPE, `Thực hành GPHN: ${title}`, await trainingStaff(), {
		message: `${shown.join('\n')}${more > 0 ? `\n… và ${more} học viên khác — xem màn Hồ sơ thực hành GPHN, lọc "Sắp chuyển khoa".` : ''}`,
		refType: 'practice_board',
		mailEvent: MAIL_EVENT,
	});
	logger.info(`[job:${JOB}] Đã báo ${lines.length} học viên sắp chuyển khoa / kết thúc khóa.`);
	return lines.length;
};

module.exports = { run, findDue, deptLabel, trainingStaff, JOB };
