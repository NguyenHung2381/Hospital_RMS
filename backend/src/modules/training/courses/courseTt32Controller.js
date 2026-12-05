// Mục Thông tư 32/2023 của khóa học (courseTt32Service) + nhập nhật ký tham dự trực tuyến.
const { asyncHandler } = require('../../../utils/asyncHandler');
const { success } = require('../../../utils/response');
const { httpError } = require('../../../utils/httpError');
const svc = require('./courseTt32Service');
const { parseLog } = require('./onlineAttendanceLog');
const attendance = require('./courseAttendanceService');

const getInfo = asyncHandler(async (req, res) => success(res, await svc.getInfo(req.params.id)));
const update = asyncHandler(async (req, res) => {
	let out;
	if (req.body?.delivery_mode !== undefined)
		out = await svc.setDeliveryMode(req.params.id, req.body.delivery_mode || null, req.user.id);
	if (req.body?.plan_published !== undefined)
		out = await svc.setPlanPublished(req.params.id, req.body.plan_published === true, req.user.id);
	return success(res, out ?? (await svc.getInfo(req.params.id)), 'Đã lưu');
});
const importOnline = asyncHandler(async (req, res) => {
	if (!req.file) throw httpError(400, 'Chưa chọn file nhật ký.');
	const entries = await parseLog(req.file.buffer, req.file.originalname);
	if (!entries.length) throw httpError(400, 'File nhật ký không có dòng nào có email hợp lệ.');
	const min = Number(req.body?.min_minutes);
	const result = await attendance.importOnlineAttendance(
		req.params.sessionId,
		entries,
		req.user.id,
		{
			minMinutes: Number.isFinite(min) && min > 0 ? min : null,
		},
	);
	return success(res, result, `Đã điểm danh trực tuyến ${result.marked} học viên`);
});

module.exports = { getInfo, update, importOnline };
