// Phần dùng chung của 2 đường duyệt đề tài: 1 bước (topicApprovalService) và nhiều bước
// (workflowEngineService). Không require 2 file đó hay topicService (tránh vòng phụ thuộc).
const { getPool, sql } = require('../../config/db');
const notifSvc = require('../notifications/notificationService');
const { httpError } = require('../../utils/httpError');
const { genProgressId } = require('../../utils/idGenerator');

// Dòng tiến độ ghi kèm mỗi quyết định
const PROGRESS_TEXT = {
	approved: 'Đề tài được phê duyệt',
	supplement: 'Đề tài cần bổ sung, chỉnh sửa',
	rejected: 'Đề tài bị từ chối',
};

const STATUS_LABEL = {
	draft: 'Nháp',
	submitted: 'Chờ duyệt',
	supplement: 'Đang chờ bổ sung',
	approved: 'Đã duyệt',
	rejected: 'Đã từ chối',
	cancelled: 'Đã hủy',
	completed: 'Hoàn thành',
};
// Tiêu đề thông báo (cũng là tiêu đề email) kèm tên đề tài — trước chỉ ghi "Đề tài của bạn…",
// người nhận nhiều đề tài không biết đề tài nào. Cột notification_batches.title là
// NVarChar(255): cắt tên theo ký tự (code point, như độ dài varchar của PG), thêm "…".
const NOTIF_TITLE_MAX = 255;
const withTopicName = (prefix, name) => {
	const n = Array.from(
		String(name ?? '')
			.replace(/\s+/g, ' ')
			.trim(),
	);
	if (!n.length) return prefix;
	const head = `${prefix}: "`;
	const room = NOTIF_TITLE_MAX - Array.from(head).length - 1; // 1 = dấu " đóng
	const shown = n.length > room ? `${n.slice(0, room - 1).join('')}…` : n.join('');
	return `${head}${shown}"`;
};

const notDecidable = (status) =>
	httpError(
		409,
		`Đề tài đang ở trạng thái "${STATUS_LABEL[status] ?? status}" — chỉ duyệt được đề tài đang chờ duyệt.`,
	);

// Kiểm trước (không khoá) — dùng trước bước tốn kém như ký số phiếu duyệt, để không ký
// phiếu cho quyết định chắc chắn bị từ chối. approve() vẫn kiểm lại trong transaction.
const assertDecidable = async (topicId, from = ['submitted']) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('topic_id', sql.VarChar(15), topicId)
		.query('SELECT status FROM topics WHERE id = @topic_id');
	const row = r.recordset[0];
	if (!row) throw httpError(404, 'Không tìm thấy đề tài');
	if (!from.includes(row.status)) throw notDecidable(row.status);
};

// Phần "sau khi chốt kết quả" — DÙNG CHUNG cho đường duyệt 1 bước (approve ở trên) và quy
// trình nhiều bước (workflowEngineService.applyOutcomeToEntity, ở bước cuối). Chạy trong
// transaction của người gọi, SAU câu đổi trạng thái đề tài: ghi phiếu duyệt (kết quả + nhận
// xét) và 1 dòng topic_progress (lịch sử duyệt — getApprovals — dựng từ đây). Trước đây engine chỉ đồng bộ phiếu ⇒ bật quy trình nhiều bước thì lịch sử duyệt
// thiếu dòng và thành viên không nhận thông báo kết quả (notifyTopicDecision, sau commit).
// Đóng quy trình đang chạy là việc của người gọi (approve; engine tự đóng quy trình của mình).
const finalizeTopicDecision = async (tx, topicId, status, comment, actorId) => {
	const req = () =>
		tx
			.request()
			.input('topic_id', sql.VarChar(15), topicId)
			.input('decision', sql.VarChar(15), status)
			.input('comment', sql.NVarChar(sql.MAX), comment || null)
			.input('actor_id', sql.VarChar(20), actorId);
	await req().query(
		'UPDATE approvals SET status = @decision, comment = @comment WHERE topic_id = @topic_id',
	);
	await req()
		.input('id', sql.VarChar(22), await genProgressId(tx, topicId))
		.input('note_status', sql.NVarChar(255), PROGRESS_TEXT[status]).query(`
        INSERT INTO topic_progress (id, topic_id, status, note, created_by)
        VALUES (@id, @topic_id, @note_status, @comment, @actor_id)`);
};

// Thông báo kết quả duyệt (kèm email TOPIC_RESULT) cho người tạo + thành viên có tài khoản.
// Gọi SAU KHI transaction ghi quyết định đã commit (cả 2 đường duyệt).
const notifyTopicDecision = async (topicId, status, comment) => {
	const pool = await getPool();

	// Notify topic creator + all members who have accounts
	const [userRes, nameRes] = await Promise.all([
		pool.request().input('topic_id', sql.VarChar(15), topicId).query(`
      SELECT DISTINCT uid FROM (
        SELECT created_by AS uid FROM topics WHERE id = @topic_id
        UNION
        SELECT user_id FROM topic_members WHERE topic_id = @topic_id AND user_id IS NOT NULL
      ) x
    `),
		pool
			.request()
			.input('topic_id', sql.VarChar(15), topicId)
			.query('SELECT title FROM topics WHERE id = @topic_id'),
	]);
	const ids = userRes.recordset.map((r) => r.uid).filter(Boolean);
	const type =
		status === 'approved'
			? 'topic_approved'
			: status === 'supplement'
				? 'topic_supplement_requested'
				: 'topic_rejected';
	const title = withTopicName(
		status === 'approved'
			? 'Đề tài của bạn đã được phê duyệt'
			: status === 'supplement'
				? 'Đề tài của bạn cần bổ sung thông tin'
				: 'Đề tài của bạn bị từ chối',
		nameRes.recordset[0]?.title,
	);
	await notifSvc.pushWithEmail(type, title, ids, {
		message: comment || null,
		refId: topicId,
		refType: 'topic',
		mailEvent: 'TOPIC_RESULT',
	});
};

module.exports = {
	PROGRESS_TEXT,
	withTopicName,
	notDecidable,
	assertDecidable,
	finalizeTopicDecision,
	notifyTopicDecision,
};
