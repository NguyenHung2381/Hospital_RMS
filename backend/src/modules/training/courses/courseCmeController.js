const { asyncHandler } = require('../../../utils/asyncHandler');
const { success } = require('../../../utils/response');
const courseCmeService = require('./courseCmeService');
const lecturerCmeApprovalService = require('./lecturerCmeApprovalService');
const { hasPermission } = require('../../../permissions/authz');

// POST /courses/:id/cme-sync — ghi lại CME tự động của khóa (học viên + giảng viên)
// Dòng CME giảng viên chỉ được 'approved' khi người gọi có cme_records:manage; thiếu quyền thì
// dòng ghi 'pending' và kết quả có lecturers_pending = true để giao diện báo chờ duyệt.
const sync = asyncHandler(async (req, res) =>
	success(
		res,
		await courseCmeService.syncCourse(req.params.id, req.user.id, {
			canApprove: hasPermission(req.user, 'cme_records', 'manage'),
		}),
		'Đã ghi lại CME',
	),
);

// GET / POST /courses/:id/lecturer-cme — số CME dự kiến của giảng viên theo lịch và duyệt
const getLecturerPlan = asyncHandler(async (req, res) =>
	success(res, await lecturerCmeApprovalService.getPlan(req.params.id)),
);
const approveLecturers = asyncHandler(async (req, res) =>
	success(
		res,
		await lecturerCmeApprovalService.approve(req.params.id, req.body.items, req.user.id),
		'Đã duyệt CME giảng viên',
	),
);

module.exports = { sync, getLecturerPlan, approveLecturers };
