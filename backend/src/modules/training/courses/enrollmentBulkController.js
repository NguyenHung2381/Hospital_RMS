// Tab Học viên của khóa: thao tác hàng loạt (enrollmentBulkService) + lịch sử 1 lượt ghi danh.
const enrollmentBulkService = require('./enrollmentBulkService');
const enrollmentEventService = require('./enrollmentEventService');
const { success } = require('../../../utils/response');
const { asyncHandler } = require('../../../utils/asyncHandler');

const bulkProgress = asyncHandler(async (req, res) => {
	const r = await enrollmentBulkService.bulkProgress(
		req.params.id,
		req.body.enrollment_ids,
		req.body,
		req.user.id,
	);
	return success(res, r, `Đã cập nhật tiến độ ${r.updated} học viên`);
});

const notify = asyncHandler(async (req, res) => {
	const r = await enrollmentBulkService.notify(
		req.params.id,
		req.body.enrollment_ids,
		req.body,
		req.user.id,
	);
	return success(res, r, `Đã gửi thông báo tới ${r.sent} học viên`);
});

const remindDossier = asyncHandler(async (req, res) => {
	const r = await enrollmentBulkService.remindDossier(
		req.params.id,
		req.body.enrollment_ids,
		req.user.id,
	);
	return success(res, r, `Đã gửi nhắc nộp hồ sơ tới ${r.sent} người`);
});

const listEvents = asyncHandler(async (req, res) =>
	success(res, await enrollmentEventService.list(req.params.enrollmentId)),
);

module.exports = { bulkProgress, notify, remindDossier, listEvents };
