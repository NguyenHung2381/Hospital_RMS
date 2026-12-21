const { getPool, sql, crossApply, dateAdd } = require('../config/db');
const topicApprovalService = require('../modules/topics/topicApprovalService');
const { todayVN, fmtDateVN } = require('../utils/vnDate');
const logger = require('../config/logger');

// Đề tài "Yêu cầu bổ sung" quá hạn mốc bổ sung của đợt ⇒ tự TỪ CHỐI (quyết
// định nghiệp vụ 18/10/2026). Thay phần B của proc SQL cũ sp_process_daily_deadlines
// (proc đó tự DUYỆT, và chỉ chạy nếu có SQL Agent job).
//
// Từ chối qua đúng đường của người duyệt (topicApprovalService.approve):
// cập nhật approvals, trạng thái, topic_progress, thông báo chủ nhiệm + thành viên.
// Chặt hơn proc cũ:
//   - Xét mốc bổ sung MUỘN NHẤT của đợt (đợt có nhiều mốc bổ sung thì chưa
//     từ chối khi mốc sau còn hạn).
//   - Bỏ qua (ghi log, để xử lý tay) đề tài được yêu cầu bổ sung SAU khi mốc
//     đã qua — admin yêu cầu muộn mà không mở mốc mới, không nên bị từ chối ngay.
//   - topic_progress.created_by bắt buộc là tài khoản thật ⇒ ghi theo người đã
//     yêu cầu bổ sung (approvals.updated_by); không xác định được thì bỏ qua.
// Không cần dấu "đã làm": approve chỉ đổi được đề tài còn ở 'supplement' (UPDATE có điều kiện) nên
// chạy trùng không từ chối 2 lần, còn đề tài bị lỗi thì đêm sau tự làm lại.

const JOB = 'supplement_auto_reject';

const findOverdue = async (today) => {
	const pool = await getPool();
	const r = await pool.request().input('today', sql.Date, today).query(`
    SELECT t.id, dl.id AS deadline_id, dl.name AS deadline_name, dl.deadline_date,
           a.updated_by AS requested_by,
           CASE WHEN a.updated_at >= ${dateAdd('DAY', 1, 'dl.deadline_date')}
                THEN 1 ELSE 0 END AS requested_after_deadline,
           EXISTS (SELECT 1 FROM job_execution_log l
                   WHERE l.job_name = '${JOB}' AND l.dedupe_key = CONCAT(t.id, ':', dl.id)) AS tried_before
    FROM topics t
    ${crossApply(
			`
      SELECT rd.id, rd.name, rd.deadline_date
      FROM round_deadlines rd
      WHERE rd.round_id = t.round_id AND rd.deadline_type = 'supplement'
      ORDER BY rd.deadline_date DESC OFFSET 0 ROWS FETCH NEXT 1 ROWS ONLY
    `,
			'dl',
		)}
    LEFT JOIN approvals a ON a.topic_id = t.id AND a.status = 'supplement'
    WHERE t.status = 'supplement' AND dl.deadline_date < @today
  `);
	return r.recordset;
};

// Một đề tài quá hạn: 'reject' | lý do bỏ qua (chuỗi để ghi log)
const decide = (row) => {
	if (!row.requested_by) return 'không xác định người yêu cầu bổ sung (approvals.updated_by trống)';
	if (row.requested_after_deadline) return 'được yêu cầu bổ sung sau khi mốc đã qua';
	// Bản trước 22/12/2026 ghi dấu rồi mới từ chối: có dấu mà còn 'supplement' là đã kẹt / được mở lại,
	// chủ nhiệm khi đó chưa có nút "Nộp lại" ⇒ không tự từ chối hàng loạt ngay đêm đầu triển khai
	if (row.tried_before) return 'đã xử lý một lần ở mốc này (dấu của bản cũ)';
	return 'reject';
};

const run = async () => {
	const rows = await module.exports.findOverdue(todayVN());
	let rejected = 0;
	for (const row of rows) {
		const decision = decide(row);
		if (decision !== 'reject') {
			logger.warn(`[job:${JOB}] Bỏ qua đề tài ${row.id}: ${decision} — cần xử lý tay.`);
			continue;
		}
		const comment = `Tự động từ chối: quá hạn bổ sung "${row.deadline_name}" (${fmtDateVN(row.deadline_date)}) mà chưa được duyệt lại.`;
		// Đề tài đang chờ bổ sung (không phải chờ duyệt) ⇒ khai báo rõ trạng thái nguồn
		try {
			await topicApprovalService.approve(row.id, 'rejected', comment, row.requested_by, {
				from: ['supplement'],
			});
			rejected++;
		} catch (err) {
			// Lỗi 1 đề tài không chặn đề tài sau
			logger.error(`[job:${JOB}] Đề tài ${row.id}: ${err.message}`);
		}
	}
	if (rows.length) {
		logger.info(`[job:${JOB}] ${rows.length} đề tài quá hạn bổ sung, đã từ chối ${rejected}.`);
	}
	return { overdue: rows.length, rejected };
};

module.exports = { run, decide, findOverdue };
