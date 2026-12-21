const { getPool, sql, jsonValues } = require('../../config/db');
const { scopeOf, hasPermission } = require('../../permissions/authz');
const { effectiveScope } = require('../../permissions/actionScope');
const { httpError } = require('../../utils/httpError');

// Phạm vi xem đề tài: không có quyền topics nào ⇒ chỉ đề tài mình tham gia.
// `action` ≠ 'read' (update/delete/create): lấy phạm vi HIỆU LỰC của hành động
// (hẹp hơn giữa lượt cấp của hành động và phạm vi xem) — L-03.
const topicScope = (actor, action = 'read') =>
	(action === 'read' ? scopeOf(actor, 'topics') : effectiveScope(actor, 'topics', action)) ?? 'own';

// Phạm vi 'department': cùng khoa VÀ cả hai bên đều có khoa. NULL === NULL không
// phải "cùng khoa" (tài khoản chưa gán khoa / đề tài mồ côi khoa sau khi xóa khoa)
// — fail closed, khớp với vị từ SQL `t.department_id = @actor_dept` của danh sách
// (không bao giờ khớp NULL) và với privilegeGuard / userController ở module users.
const inDepartmentScope = (topicDepartmentId, actor) =>
	topicDepartmentId != null &&
	actor?.department_id != null &&
	topicDepartmentId === actor.department_id;

// ─── Kiểm tra theo bản ghi (chống IDOR) ─────────────────────────────────────
// authorizePermission ở route chỉ biết actor CÓ quyền topics:xxx, không biết
// đề tài cụ thể có nằm trong phạm vi của họ không: 'department' = cùng khoa,
// 'own' = là thành viên, 'all' = mọi đề tài. Mọi API thao tác theo mã đề tài
// phải qua 1 trong 2 hàm dưới (modules/topics/topics.routes.js gắn qua router.param).
const assertTopicInScope = async (topicId, actor, action = 'read') => {
	const scope = topicScope(actor, action);
	if (scope === 'all') return;
	const pool = await getPool();
	// Người tạo cũng là người tham gia: đăng ký ở cổng tạo đề tài TRƯỚC rồi mới thêm
	// thành viên (khớp danh sách đề tài & bộ lọc participant_id)
	const row = (
		await pool
			.request()
			.input('id', sql.VarChar(15), String(topicId))
			.input('uid', sql.VarChar(20), actor.id).query(`
				SELECT t.department_id,
				       CASE WHEN EXISTS (SELECT 1 FROM topic_members
				                         WHERE topic_id = t.id AND user_id = @uid)
				              OR t.created_by = @uid
				            THEN 1 ELSE 0 END AS is_member
				FROM topics t WHERE t.id = @id
			`)
	).recordset[0];
	if (!row) throw httpError(404, 'Đề tài không tồn tại.');
	const allowed =
		scope === 'department' ? inDepartmentScope(row.department_id, actor) : row.is_member === 1;
	if (!allowed) {
		throw httpError(403, 'Không có quyền thao tác trên đề tài này');
	}
};

// Middleware gắn NGAY SAU authorizePermission(['topics', action]) trên từng route ghi có mã
// đề tài (:id / :topic_id): kiểm đề tài theo phạm vi HIỆU LỰC của đúng quyền route đòi
// (update / delete / approve), không suy ra từ HTTP verb (H079/H080, cùng cách sửa C07 bên
// khóa học). Trước đây router.param chọn action theo verb: POST ⇒ 'read' nên vai trò xem
// 'all' nhưng sửa / duyệt 'own' hoặc 'department' vẫn thêm thành viên, nộp, duyệt, cấp tài
// khoản ở đề tài ngoài phạm vi; DELETE thành viên (quyền topics:update) lại bị xét theo
// topics:delete. router.param giờ chỉ kiểm phạm vi XEM.
// `topicScopeAction` để test đối chiếu với quyền của route.
const topicScoped = (action) => {
	const middleware = async (req, _res, next) => {
		try {
			const topicId = req.params.id ?? req.params.topic_id;
			if (topicId != null) await assertTopicInScope(topicId, req.user, action);
			next();
		} catch (err) {
			next(err);
		}
	};
	middleware.topicScopeAction = action;
	return middleware;
};

// Lọc danh sách mã đề tài (xuất dữ liệu theo lô) — chỉ giữ đề tài trong phạm vi.
// Cùng điều kiện với assertTopicInScope (phạm vi xem), 1 câu cho cả lô; giữ thứ tự gửi lên.
const idsInScope = async (ids, actor) => {
	const list = [...new Set((Array.isArray(ids) ? ids : []).map(String))].slice(0, 2000);
	const scope = topicScope(actor);
	if (!list.length || scope === 'all') return list;
	const pool = await getPool();
	const { recordset } = await pool
		.request()
		.input('ids', sql.NVarChar(sql.MAX), JSON.stringify(list))
		.input('uid', sql.VarChar(20), actor.id).query(`
			SELECT t.id, t.department_id,
			       CASE WHEN EXISTS (SELECT 1 FROM topic_members
			                         WHERE topic_id = t.id AND user_id = @uid)
			              OR t.created_by = @uid
			            THEN 1 ELSE 0 END AS is_member
			FROM topics t WHERE t.id IN ${jsonValues('@ids', { type: 'TEXT' })}
		`);
	const byId = new Map(recordset.map((r) => [r.id, r]));
	// ngoài phạm vi / không tồn tại — bỏ qua, không báo lỗi cho cả lô
	return list.filter((id) => {
		const row = byId.get(id);
		if (!row) return false;
		return scope === 'department'
			? inDepartmentScope(row.department_id, actor)
			: row.is_member === 1;
	});
};

// Cấp tài khoản thành viên (topicMemberService.grantAccounts) tạo / mở lại / nâng quyền
// tài khoản người khác và TRẢ MẬT KHẨU TẠM cho người gọi ⇒ là thao tác quản trị tài
// khoản (quản trị / quản lý NCKH), không phải sửa nội dung đề tài. Trước đây chỉ đòi
// topics:update nên chủ nhiệm đề tài (topics:update phạm vi 'own') — kể cả khi chỉ là
// thành viên thường của đề tài — nhận được mật khẩu tạm của đồng nghiệp.
// Điều kiện: có users:create VÀ topics:update với phạm vi hiệu lực khác 'own'.
const canGrantAccounts = (actor) =>
	hasPermission(actor, 'topics', 'update') &&
	hasPermission(actor, 'users', 'create') &&
	topicScope(actor, 'update') !== 'own';

// Thông tin tài khoản liên kết của thành viên đề tài (username, trạng thái, hạn dùng, cờ
// "đã có tài khoản" / "khác họ tên") chỉ dành cho người quản lý tài khoản: người xem được
// danh bạ tài khoản (users:read) hoặc người cấp được tài khoản thành viên. Thành viên đề tài
// khác (chủ nhiệm, thư ký...) chỉ thấy account_granted — trước đây GET /topics/:id/members
// trả cho mọi thành viên cả username, trạng thái khóa, hạn dùng của tài khoản đồng nghiệp
// và cờ "mã NV này đã có tài khoản" (dò được mã NV nào đã có tài khoản) — H083.
const MEMBER_ACCOUNT_FIELDS = [
	'username',
	'account_is_active',
	'account_expires_at',
	'has_existing_account',
	'existing_account_match',
	'existing_account_name_mismatch',
];
const canSeeMemberAccounts = (actor) =>
	hasPermission(actor, 'users', 'read') || canGrantAccounts(actor);
const narrowMemberAccounts = (members, actor) => {
	if (canSeeMemberAccounts(actor)) return members;
	return members.map((m) => {
		const out = { ...m };
		for (const k of MEMBER_ACCOUNT_FIELDS) delete out[k];
		return out;
	});
};

// Danh sách hành động hợp lệ cho đề tài theo status + quyền của actor — nguồn
// chân lý duy nhất để frontend ẩn/hiện nút phê duyệt/từ chối/bổ sung/nộp lại/
// cấp tài khoản, thay vì tự suy luận theo topic.status rải rác ở nhiều nơi
// (ApprovalDetailPanel.tsx, useTopicDrawer.ts...). Khớp ĐÚNG điều kiện mà mỗi
// route thật sự kiểm tra (vd 'submit' không đòi phải là leader/secretary vì
// backend /submit cũng không kiểm tra điều đó) — allowedActions không được
// lỏng/chặt hơn quyền thật ở route.
// Route ghi xét phạm vi HIỆU LỰC của đúng quyền (topicScoped — H079/H080) ⇒ ở đây cũng vậy:
// vai trò xem 'all' nhưng duyệt 'department' / sửa 'own' không được mời duyệt / nộp / cấp
// tài khoản cho đề tài ngoài phạm vi (trước đây "Việc của tôi" liệt kê cả đề tài khoa khác
// là "chờ bạn duyệt", bấm vào thì route trả 403).
// Phạm vi 'own' cần biết actor có là thành viên không: `topic.is_member` (danh sách —
// topicService.getAll) hoặc `topic.members[].user_id` (chi tiết). Không có ⇒ coi là không (fail closed).
const isTopicMember = (topic, actor) => {
	if (topic.is_member != null) return Number(topic.is_member) === 1 || topic.is_member === true;
	if (topic.created_by && topic.created_by === actor.id) return true;
	return Array.isArray(topic.members) && topic.members.some((m) => m.user_id === actor.id);
};
const actionInScope = (topic, actor, action) => {
	const scope = topicScope(actor, action);
	if (scope === 'all') return true;
	if (scope === 'department') return inDepartmentScope(topic.department_id, actor);
	return isTopicMember(topic, actor);
};

const computeAllowedActions = (topic, actor) => {
	if (!actor) return [];
	const actions = [];
	if (
		topic.status === 'submitted' &&
		hasPermission(actor, 'topics', 'approve') &&
		actionInScope(topic, actor, 'approve')
	) {
		actions.push('approve', 'reject', 'request_supplement');
	}
	if (
		topic.status === 'supplement' &&
		hasPermission(actor, 'topics', 'update') &&
		actionInScope(topic, actor, 'update')
	) {
		actions.push('submit');
	}
	// Đề tài nhập bổ sung: đợt cũ đã hết hạn — cấp tài khoản sẽ đặt hạn tài khoản
	// thành viên theo ngày kết thúc đợt (đã qua) nên không cho cấp.
	if (
		topic.status === 'approved' &&
		!topic.is_legacy &&
		canGrantAccounts(actor) &&
		actionInScope(topic, actor, 'update')
	) {
		actions.push('grant_accounts');
	}
	return actions;
};

module.exports = {
	assertTopicInScope,
	topicScoped,
	canGrantAccounts,
	narrowMemberAccounts,
	idsInScope,
	topicScope,
	inDepartmentScope,
	computeAllowedActions,
};
