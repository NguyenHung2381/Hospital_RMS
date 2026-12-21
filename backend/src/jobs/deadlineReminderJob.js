const { getPool, sql } = require('../config/db');
const notificationService = require('../modules/notifications/notificationService');
const { markOnce, unmark } = require('./dedupe');
const { todayVN } = require('../utils/vnDate');
const logger = require('../config/logger');
const { findActiveUserIdsWhere } = require('../modules/access/permissionService');
const { hasPermission } = require('../permissions/authz');

// Job nền: quét round_deadlines mỗi ngày, chủ động nhắc TRƯỚC khi tới hạn
// (thay vì chỉ chặn PHẢN ỨNG như deadlineGuard.js) — mirror
// cron_nckh_nhac_viec.php của hệ thống NCKH bệnh viện.
const UPCOMING_DAYS_BEFORE = 3;
// Máy chủ tắt đúng giờ chạy thì các đêm sau nhắc bù trong chừng này ngày (mỗi mốc vẫn chỉ nhắc 1 lần)
const OVERDUE_DAYS_AFTER = 3;

const addDays = (d, n) => new Date(d.getTime() + n * 86400000);
const dateOnly = (d) => {
	const dt = d instanceof Date ? d : new Date(d);
	return new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
};

// Người nhận: chủ nhiệm/thư ký các đề tài đang thuộc đợt đó. Riêng mốc
// "Đăng ký đề tài" (topic_registration) chưa có đề tài nào để tra cứu thành
// viên ⇒ gửi cho mọi tài khoản có quyền tạo đề tài.
const getRecipients = async (pool, deadline) => {
	// Qua permCache (findActiveUserIdsWhere) — superuser là cờ roles.is_superuser, không phải
	// dòng 'system:manage' trong role_permissions, nên SQL đọc thẳng bảng quyền bỏ sót.
	if (deadline.deadline_type === 'topic_registration')
		return findActiveUserIdsWhere((u) => hasPermission(u, 'topics', 'create'));
	const res = await pool.request().input('round_id', sql.VarChar(10), deadline.round_id).query(`
			SELECT DISTINCT tm.user_id AS id
			FROM topic_members tm
			JOIN topics t ON t.id = tm.topic_id
			WHERE t.round_id = @round_id
			  AND tm.role IN ('leader', 'secretary')
			  AND tm.user_id IS NOT NULL
		`);
	return res.recordset.map((r) => r.id);
};

const run = async () => {
	const pool = await getPool();
	const today = todayVN();

	const deadlines = (
		await pool
			.request()
			.input('from', sql.Date, addDays(today, -OVERDUE_DAYS_AFTER))
			.input('to', sql.Date, addDays(today, UPCOMING_DAYS_BEFORE)).query(`
				SELECT rd.id, rd.round_id, rd.name, rd.deadline_date, rd.deadline_type,
				       r.name AS round_name
				FROM round_deadlines rd
				JOIN research_rounds r ON r.id = rd.round_id
				WHERE CAST(rd.deadline_date AS DATE) BETWEEN @from AND @to
			`)
	).recordset;

	let sentCount = 0;
	for (const dl of deadlines) {
		const days = Math.round((dateOnly(dl.deadline_date).getTime() - today.getTime()) / 86400000);
		const isUpcoming = days >= 0;
		const kind = isUpcoming ? 'upcoming' : 'overdue';
		const dedupeKey = `${dl.id}:${kind}`;
		let marked = false;

		try {
			// Đọc người nhận TRƯỚC khi ghi dấu: DB lỗi ở đây thì chưa có dấu, đêm sau nhắc lại được
			const userIds = await getRecipients(pool, dl);
			if (!userIds.length) continue;
			marked = await markOnce('deadline_reminder', dedupeKey);
			if (!marked) continue; // đã nhắc rồi

			const title = isUpcoming ? `Sắp tới hạn: ${dl.name}` : `Đã quá hạn: ${dl.name}`;
			const message = isUpcoming
				? `Mốc "${dl.name}" của đợt "${dl.round_name}" sẽ hết hạn ${days ? `trong ${days} ngày nữa` : 'hôm nay'}.`
				: `Mốc "${dl.name}" của đợt "${dl.round_name}" đã quá hạn ${-days} ngày.`;

			await notificationService.pushWithEmail('deadline_reminder', title, userIds, {
				message,
				refId: dl.round_id,
				refType: 'round',
				mailEvent: 'DEADLINE_REMINDER',
			});
			sentCount += userIds.length;
		} catch (err) {
			// Bỏ dấu của chính lần này để đêm sau nhắc lại; lỗi 1 mốc không chặn mốc sau
			logger.error(`[job:deadline_reminder] Mốc ${dl.id}: ${err.message}`);
			if (marked) await unmark('deadline_reminder', dedupeKey).catch(() => {});
		}
	}

	if (sentCount > 0) logger.info(`[job:deadline_reminder] Đã gửi ${sentCount} lượt nhắc hạn nộp.`);
};

module.exports = { run };
