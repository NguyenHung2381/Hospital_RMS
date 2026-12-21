const router = require('express').Router();
const { body, param, query } = require('express-validator');
const staffAttendanceService = require('./staffAttendanceService');
const shiftService = require('./shiftService');
const leaveRequestService = require('./leaveRequestService');
const { authenticate, authorizePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/errorHandler');
const { success } = require('../../utils/response');
const { asyncHandler } = require('../../utils/asyncHandler');
const { httpError } = require('../../utils/httpError');
const { validateRule } = require('../../utils/dutySettings');

router.use(authenticate);

// Điểm danh học viên theo khóa đào tạo (đường dẫn / quyền giữ tên staff_attendance từ thời điểm danh nhân viên)
// GET /staff-attendance?date=YYYY-MM-DD (mặc định hôm nay) — phạm vi khoa: chỉ học viên khoa mình
router.get(
	'/',
	authorizePermission(['staff_attendance', 'read']),
	[query('date').optional({ values: 'falsy' }).isISO8601()],
	validate,
	asyncHandler(async (req, res) => {
		return success(res, await staffAttendanceService.getByDate(req.query.date, req.user));
	}),
);

// ─── Đơn xin nghỉ / xin đi muộn của học viên — leaveRequestService ───────────
// GET /staff-attendance/leave-requests?status=&from=&to= — phạm vi khoa theo quyền duyệt (hoặc quyền xem)
router.get(
	'/leave-requests',
	authorizePermission(['staff_attendance', 'read'], ['staff_attendance', 'approve']),
	[
		query('status')
			.optional({ values: 'falsy' })
			.isIn(['pending', 'approved', 'rejected', 'cancelled']),
		query('from').optional({ values: 'falsy' }).isISO8601({ strict: true }),
		query('to').optional({ values: 'falsy' }).isISO8601({ strict: true }),
	],
	validate,
	asyncHandler(async (req, res) =>
		success(res, await leaveRequestService.list(req.query, req.user)),
	),
);
// Body: { decision: 'approved'|'rejected', note? } — từ chối bắt buộc có lý do
router.put(
	'/leave-requests/:id/review',
	authorizePermission(['staff_attendance', 'approve']),
	[
		param('id').isInt({ min: 1 }).toInt(),
		body('decision').isIn(['approved', 'rejected']),
		body('note').optional({ values: 'null' }).isString().isLength({ max: 500 }),
	],
	validate,
	asyncHandler(async (req, res) =>
		success(
			res,
			await leaveRequestService.review(req.params.id, req.body, req.user),
			req.body.decision === 'approved' ? 'Đã duyệt đơn xin phép' : 'Đã từ chối đơn xin phép',
		),
	),
);

// ─── Ca làm việc, mẫu ca tuần — shiftService (phân ca theo ngày đã bỏ) ────────
const canManage = authorizePermission(['staff_attendance', 'manage']);
// Danh sách ca cần cho cả người cấu hình lẫn người phân ca
const canManageOrRoster = authorizePermission(
	['staff_attendance', 'manage'],
	['staff_attendance', 'roster'],
);
const idParam = [param('id').isInt({ min: 1 }).toInt()];
const minutes = (field) => body(field).isInt({ min: 0, max: 720 }).toInt();

router.get(
	'/shifts',
	canManageOrRoster,
	asyncHandler(async (req, res) => success(res, await shiftService.listShifts())),
);
const shiftBody = [
	body('name').isString().trim().isLength({ min: 1, max: 100 }).withMessage('Tên ca 1–100 ký tự'),
	body('code').isString().trim().isLength({ min: 1, max: 10 }).withMessage('Ký hiệu ca 1–10 ký tự'),
	body('start_time')
		.matches(/^([01]\d|2[0-3]):[0-5]\d$/)
		.withMessage('Giờ vào phải dạng HH:mm'),
	body('end_time')
		.matches(/^([01]\d|2[0-3]):[0-5]\d$/)
		.withMessage('Giờ ra phải dạng HH:mm'),
	minutes('checkin_before_min'),
	minutes('checkout_after_min'),
	body('grace_min').isInt({ min: 0, max: 240 }).toInt(),
	body('is_active').optional().isBoolean().toBoolean(),
];
router.post(
	'/shifts',
	canManage,
	shiftBody,
	validate,
	asyncHandler(async (req, res) =>
		success(res, await shiftService.saveShift(null, req.body, req.user.id), 'Đã thêm ca', 201),
	),
);
router.put(
	'/shifts/:id',
	canManage,
	[...idParam, ...shiftBody],
	validate,
	asyncHandler(async (req, res) =>
		success(
			res,
			await shiftService.saveShift(req.params.id, req.body, req.user.id),
			'Đã cập nhật ca',
		),
	),
);
router.delete(
	'/shifts/:id',
	canManage,
	idParam,
	validate,
	asyncHandler(async (req, res) => {
		await shiftService.removeShift(req.params.id);
		return success(res, null, 'Đã xóa ca');
	}),
);

// Khung giờ ca trực { in_from, in_to, out_from, out_to, grace_min } — utils/dutySettings
router.get(
	'/duty',
	canManageOrRoster,
	asyncHandler(async (req, res) => success(res, await shiftService.getDutyRule())),
);
router.put(
	'/duty',
	canManage,
	asyncHandler(async (req, res) => {
		const { in_from, in_to, out_from, out_to, grace_min } = req.body;
		const rule = { in_from, in_to, out_from, out_to, grace_min };
		const invalid = validateRule(rule);
		if (invalid) throw httpError(400, invalid);
		return success(res, await shiftService.setDutyRule(rule, req.user.id), 'Đã cập nhật ca trực');
	}),
);

router.get(
	'/patterns',
	canManageOrRoster,
	asyncHandler(async (req, res) => success(res, await shiftService.listPatterns())),
);
// Khóa học để gán mẫu ca tuần
router.get(
	'/patterns/courses',
	canManage,
	asyncHandler(async (req, res) => success(res, await shiftService.listCourses())),
);
const patternBody = [
	body('name').isString().trim().isLength({ min: 1, max: 100 }).withMessage('Tên mẫu 1–100 ký tự'),
	body('days').isObject().withMessage('Thiếu ca theo ngày trong tuần'),
	body('is_default').optional().isBoolean().toBoolean(),
];
router.post(
	'/patterns',
	canManage,
	patternBody,
	validate,
	asyncHandler(async (req, res) =>
		success(res, await shiftService.savePattern(null, req.body), 'Đã thêm mẫu ca tuần', 201),
	),
);
router.put(
	'/patterns/:id',
	canManage,
	[...idParam, ...patternBody],
	validate,
	asyncHandler(async (req, res) =>
		success(
			res,
			await shiftService.savePattern(req.params.id, req.body),
			'Đã cập nhật mẫu ca tuần',
		),
	),
);
router.delete(
	'/patterns/:id',
	canManage,
	idParam,
	validate,
	asyncHandler(async (req, res) => {
		await shiftService.removePattern(req.params.id);
		return success(res, null, 'Đã xóa mẫu ca tuần');
	}),
);
// Body: { course_ids: string[] } — đúng danh sách khóa học dùng mẫu này
router.put(
	'/patterns/:id/courses',
	canManage,
	[
		...idParam,
		body('course_ids').isArray({ max: 5000 }),
		body('course_ids.*').isString().isLength({ min: 1, max: 20 }),
	],
	validate,
	asyncHandler(async (req, res) => {
		await shiftService.setPatternCourses(req.params.id, req.body.course_ids);
		return success(res, null, 'Đã cập nhật khóa học áp dụng mẫu ca');
	}),
);

module.exports = router;
