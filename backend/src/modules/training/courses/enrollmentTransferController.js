// "Chuyển lớp / khóa" 1 hồ sơ ghi danh (enrollmentTransferService). Phạm vi khóa nguồn do
// courseScoped('approve') ở route kiểm (theo :enrollmentId); khóa đích kiểm trong service.
const { asyncHandler } = require('../../../utils/asyncHandler');
const { success } = require('../../../utils/response');
const enrollmentTransferService = require('./enrollmentTransferService');

const listTargets = asyncHandler(async (req, res) =>
	success(res, await enrollmentTransferService.listTargets(req.params.enrollmentId, req.user)),
);

const transfer = asyncHandler(async (req, res) => {
	const r = await enrollmentTransferService.transfer(
		req.params.enrollmentId,
		{ courseId: req.body.course_id, classId: req.body.class_id || null },
		req.user,
	);
	const where = r.class_no ? `lớp ${r.class_no} — ${r.course_name}` : r.course_name;
	return success(res, r, `Đã chuyển sang ${where}`);
});

module.exports = { listTargets, transfer };
