const svc = require('./notificationService');
const { success, notFound } = require('../../utils/response');
const { asyncHandler } = require('../../utils/asyncHandler');
const { httpError } = require('../../utils/httpError');
const { splitList } = require('../../utils/sqlFilters');

// Query string là chuỗi tuỳ ý: rác / âm / 0 ⇒ giá trị mặc định (tránh NaN lọt xuống OFFSET/FETCH).
const MAX_LIMIT = 100;
const clampPage = (v) => {
	const n = parseInt(v, 10);
	return Number.isFinite(n) && n >= 1 ? n : 1;
};
const clampLimit = (v, def = 20) => {
	const n = parseInt(v, 10);
	return Number.isFinite(n) && n >= 1 ? Math.min(n, MAX_LIMIT) : def;
};

const getAll = asyncHandler(async (req, res) => {
	const { page = 1, limit = 20, unread_only, types, exclude_types } = req.query;
	const result = await svc.getForUser(req.user.id, {
		page: clampPage(page),
		limit: clampLimit(limit),
		unread_only: unread_only === 'true',
		types: splitList(types),
		exclude_types: splitList(exclude_types),
	});
	success(res, result);
});

const getCount = asyncHandler(async (req, res) => {
	const count = await svc.getUnreadCount(req.user.id);
	success(res, { count });
});

const markOne = asyncHandler(async (req, res) => {
	const ok = await svc.markRead(req.params.id, req.user.id);
	if (!ok) return notFound(res, 'Không tìm thấy thông báo');
	success(res, null, 'Đã đánh dấu đã đọc');
});

const markAll = asyncHandler(async (req, res) => {
	await svc.markAllRead(req.user.id);
	success(res, null, 'Đã đánh dấu tất cả đã đọc');
});

// Loại được gửi tay — các loại còn lại do hệ thống tự phát (mật khẩu hết hạn, học phí,
// chứng thư số…), cho chọn ở đây thì quản trị giả được thông báo hệ thống.
const MANUAL_TYPES = new Set(['broadcast', 'warning', 'deadline_reminder']);

const send = asyncHandler(async (req, res) => {
	const { type, title, message, ref_id, ref_type, target_type, target_ids } = req.body;
	if (!type || !title || !target_type) {
		throw httpError(400, 'Thiếu thông tin bắt buộc');
	}
	if (!MANUAL_TYPES.has(type)) {
		throw httpError(400, 'Loại thông báo này do hệ thống tự gửi, không gửi tay được.');
	}
	const result = await svc.sendBroadcast({
		type,
		title,
		message: message ?? null,
		refId: ref_id ?? null,
		refType: ref_type ?? null,
		targetType: target_type,
		targetIds: target_ids ?? [],
	});
	success(res, result, `Đã gửi thông báo tới ${result.sent} người dùng`);
});

const adminList = asyncHandler(async (req, res) => {
	const { page = 1, limit = 20, type, search } = req.query;
	const result = await svc.adminGetAll({
		page: clampPage(page),
		limit: clampLimit(limit),
		type: type || undefined,
		search: search || undefined,
	});
	success(res, result);
});

const deleteOne = asyncHandler(async (req, res) => {
	const ok = await svc.deleteNotif(req.params.id);
	if (!ok) return notFound(res, 'Không tìm thấy thông báo');
	success(res, null, 'Đã xóa thông báo');
});

const getBatchRecipients = asyncHandler(async (req, res) => {
	const data = await svc.getBatchRecipients(req.params.batchKey);
	success(res, data);
});

const deleteBatch = asyncHandler(async (req, res) => {
	const ok = await svc.deleteBatch(req.params.batchKey);
	if (!ok) return notFound(res, 'Không tìm thấy thông báo');
	success(res, null, 'Đã xóa thông báo');
});

module.exports = {
	getAll,
	getCount,
	markOne,
	markAll,
	send,
	adminList,
	deleteOne,
	getBatchRecipients,
	deleteBatch,
};
