const router = require('express').Router();
const portalService = require('./portalService');
const { getUserCycleSafe } = require('../cme/cmeCycleService');
const cmePersonalExport = require('../cme/cmePersonalExportController');
const { authenticate } = require('../../middlewares/auth');
const { requireModule } = require('../../middlewares/moduleGuard');
const { success, created } = require('../../utils/response');
const { asyncHandler } = require('../../utils/asyncHandler');
const { body, param, query } = require('express-validator');
const { validate } = require('../../middlewares/errorHandler');
const { formConfigGuard } = require('../forms/formConfigGuard');
const formCustomValueService = require('../forms/formCustomValueService');
const classSessionService = require('../training/courses/classSessionService');
const traineeRecordService = require('../training/trainees/traineeRecordService');
const holidaySync = require('../settings/holidaySync');

router.use(authenticate);

// Tự phục vụ theo module: tắt module thì mọi route của module đó (kể cả đăng ký khóa học
// và khai CME tự phục vụ) trả 403 MODULE_DISABLED. Gắn theo tiền tố đường dẫn để không
// route nào sót — riêng điểm danh (ATTENDANCE) đã gắn công tắc ở từng route bên dưới.
router.use(
	[
		'/training',
		'/courses',
		'/documents',
		'/program-documents',
		'/course-registrations',
		'/department-proposals',
	],
	requireModule('TRAINING'),
);
router.use(['/cme', '/cme-cycle', '/cme-categories', '/cme-records'], requireModule('SEMINAR'));

router.get(
	'/training',
	asyncHandler(async (req, res) => {
		return success(res, await portalService.getMyTraining(req.user));
	}),
);

// Ngày nghỉ lễ đang áp dụng (Cấu hình hệ thống → Ngày nghỉ lễ) — các lịch học tô ngày lễ.
// Mọi tài khoản đã đăng nhập đều xem được; không trả cấu hình gốc, chỉ ngày + tên lễ.
router.get(
	'/holidays',
	[query('year').isInt({ min: 1900, max: 2199 }).withMessage('Năm không hợp lệ')],
	validate,
	asyncHandler(async (req, res) => {
		// Express 5: req.query chỉ đọc — .toInt() không đổi được, tự ép số (vnHolidays cộng trừ theo năm)
		return success(res, await holidaySync.effectiveHolidays(Number(req.query.year)));
	}),
);

// Học viên xem lịch học / điểm danh / điểm của chính mình (tài khoản học viên hoặc nhân viên nội viện đã ghi danh — traineeOfUser) —
// cùng dữ liệu với hồ sơ học viên phía cán bộ.
router.get(
	'/training/schedule',
	[
		query('from').isISO8601().withMessage('Ngày bắt đầu không hợp lệ'),
		query('to').isISO8601().withMessage('Ngày kết thúc không hợp lệ'),
	],
	validate,
	asyncHandler(async (req, res) => {
		const { from, to } = req.query;
		return success(
			res,
			await classSessionService.listTraineeSessions({ from, to, userId: req.user.id }),
		);
	}),
);
router.get(
	'/training/attendance',
	asyncHandler(async (req, res) => {
		const traineeId = await traineeRecordService.myTraineeId(req.user.id);
		return success(res, await traineeRecordService.attendance(traineeId));
	}),
);
router.get(
	'/training/profile',
	asyncHandler(async (req, res) => {
		return success(res, await traineeRecordService.myProfile(req.user.id));
	}),
);
// Form đăng ký khóa học (/dang-ky-khoa-hoc) cho nhân viên nội viện đã đăng nhập: điền sẵn từ
// hồ sơ học viên + bản khai gần nhất + tài khoản; gửi đăng ký xong thì cập nhật lại hồ sơ học
// viên của CHÍNH tài khoản này. Tài khoản không phải nhân viên (học viên, tài khoản khoa) ⇒ 404.
const registrationProfileService = require('../public/registrationProfileService');
const { profileUpdate: profileUpdateRules } = require('../public/courseRegistration.validators');
router.get(
	'/training/registration-profile',
	asyncHandler(async (req, res) =>
		success(res, await registrationProfileService.getMine(req.user)),
	),
);
router.put(
	'/training/registration-profile',
	profileUpdateRules,
	validate,
	asyncHandler(async (req, res) =>
		success(
			res,
			await registrationProfileService.updateMine(req.user, req.body ?? {}),
			'Đã cập nhật hồ sơ học viên',
		),
	),
);
router.get(
	'/training/grades',
	asyncHandler(async (req, res) => {
		const traineeId = await traineeRecordService.myTraineeId(req.user.id);
		return success(res, await traineeRecordService.grades(traineeId));
	}),
);

router.get(
	'/courses/:id',
	asyncHandler(async (req, res) => {
		return success(res, await portalService.getMyCourse(req.params.id, req.user));
	}),
);

router.patch(
	'/documents/:docId/download',
	asyncHandler(async (req, res) => {
		return success(res, await portalService.openDocument(req.params.docId, req.user));
	}),
);

router.patch(
	'/program-documents/:docId/download',
	asyncHandler(async (req, res) => {
		return success(res, await portalService.openDocument(req.params.docId, req.user, 'program'));
	}),
);

router.post(
	'/courses/:id/register',
	asyncHandler(async (req, res) => {
		return created(
			res,
			await portalService.registerCourse(req.params.id, req.user, req.body?.program_id || null),
			'Đã gửi đăng ký, chờ duyệt',
		);
	}),
);

// ─── Đơn đăng ký khóa đào tạo liên tục của tôi (form /dang-ky-khoa-hoc) ───────
// registrationPortalService: bản khai của người khác / nhóm không được xem trả 404.
const registrationPortalService = require('./registrationPortalService');
// Nộp / thay từng file hồ sơ (PDF / JPG / PNG): registrationUpload.js ghi tạm, service chuyển
// sang uploads/training/course_registration/<enrollmentId>/ (nội viện) hoặc hồ sơ học viên (ngoại viện)
const { registrationFileUpload } = require('../training/registration/registrationUpload');
const { UPLOADABLE_KINDS } = require('../training/registration/registrationFileKinds');
const signingService = require('../signing/signingService');

// ?sign=1: ký file Word bằng chứng thư cá nhân của chính người tải (signingService)
const maybeSign = (req, out, docRef) =>
	signingService.wantsSign(req.query.sign)
		? signingService.signDocxDownload(req.user, out, { docType: 'registration_document', docRef })
		: out;

// File .docx tải về (Đơn đăng ký, Tờ trình) — tên có dấu nên dùng filename*
const sendDocx = (res, out) => {
	res.setHeader('Content-Type', out.mime);
	res.setHeader(
		'Content-Disposition',
		`attachment; filename*=UTF-8''${encodeURIComponent(out.filename)}`,
	);
	res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
	return res.end(out.buffer);
};

router.get(
	'/course-registrations',
	asyncHandler(async (req, res) =>
		success(res, await registrationPortalService.listMine(req.user)),
	),
);
router.get(
	'/course-registrations/:enrollmentId/application',
	asyncHandler(async (req, res) =>
		sendDocx(
			res,
			await maybeSign(
				req,
				await registrationPortalService.myApplication(req.params.enrollmentId, req.user),
				`${req.params.enrollmentId}:don`,
			),
		),
	),
);
// Kiểm tra bản khai của mình / loại hồ sơ / trạng thái đơn TRƯỚC khi multer ghi file
const ownFileTarget = asyncHandler(async (req, _res, next) => {
	await registrationPortalService.assertCanUploadFile(
		req.params.enrollmentId,
		req.params.kind,
		req.user,
	);
	next();
});
router.post(
	'/course-registrations/:enrollmentId/files/:kind',
	[param('kind').isIn(UPLOADABLE_KINDS).withMessage('Loại hồ sơ không hợp lệ')],
	validate,
	ownFileTarget,
	registrationFileUpload,
	asyncHandler(async (req, res) => {
		if (!req.file)
			return res.status(400).json({ success: false, message: 'Vui lòng chọn file cần nộp.' });
		return success(
			res,
			await registrationPortalService.uploadMyFile(
				req.params.enrollmentId,
				req.params.kind,
				req.file,
				req.user,
			),
			'Đã nộp hồ sơ, chờ Trung tâm Đào tạo xét duyệt',
		);
	}),
);
router.get(
	'/department-proposals',
	asyncHandler(async (req, res) =>
		success(res, await registrationPortalService.departmentProposals(req.user)),
	),
);
router.get(
	'/department-proposals/document',
	[
		query('course_id')
			.isString()
			.trim()
			.notEmpty()
			.isLength({ max: 20 })
			.withMessage('Thiếu khóa học'),
		query(['program_id', 'department_id'])
			.optional({ values: 'falsy' })
			.isString()
			.isLength({ max: 20 }),
	],
	validate,
	asyncHandler(async (req, res) =>
		sendDocx(
			res,
			await maybeSign(
				req,
				await registrationPortalService.departmentProposalDocument(req.user, {
					course_id: String(req.query.course_id),
					program_id: req.query.program_id ? String(req.query.program_id) : null,
					department_id: req.query.department_id ? String(req.query.department_id) : null,
				}),
				`${String(req.query.course_id)}:to-trinh`,
			),
		),
	),
);

router.get(
	'/cme',
	asyncHandler(async (req, res) => {
		// ?year=all → toàn bộ các năm
		const year =
			req.query.year === 'all' ? null : Number(req.query.year) || new Date().getFullYear();
		return success(res, await portalService.getMyCme(req.user, year));
	}),
);

// Chỉ chu kỳ 05 năm (trang chủ cổng nhân viên) — /cme?year=all kéo theo mọi hội nghị + bản ghi CME.
router.get(
	'/cme-cycle',
	asyncHandler(async (req, res) => success(res, await getUserCycleSafe(req.user.id))),
);

// Tự khai CME (chờ admin duyệt). Chỉ thao tác trên bản ghi của chính mình.
const cmeRecordService = require('../cme/cmeRecordService');
const { updateRules } = require('../cme/cmeRecordValidators');
const { createTrainingUpload } = require('../../middlewares/uploadTraining');
const uploadEvidence = createTrainingUpload('cme_evidence');
const handle = (fn) =>
	asyncHandler(async (req, res) => {
		return await fn(req, res);
	});

router.get(
	'/cme-categories',
	handle(async (_req, res) => success(res, await portalService.getCmeCategories())),
);
router.post(
	'/cme-records',
	[
		body('title').trim().notEmpty().withMessage('Vui lòng nhập tên hoạt động'),
		body('year')
			.custom((v, { req }) => !!v || !!req.body.activity_date)
			.withMessage('Vui lòng nhập năm hoặc ngày hoạt động'),
		...updateRules,
	],
	validate,
	formConfigGuard('cme_record', { variant: 'portal', mode: 'create' }),
	handle(async (req, res) => {
		const rec = await cmeRecordService.createMine(req.body, req.user.id);
		const custom = await formCustomValueService.save(
			'cme_record',
			rec.id,
			req.formCustom,
			req.user.id,
		);
		return created(res, custom ? { ...rec, custom } : rec, 'Đã gửi, chờ duyệt');
	}),
);
router.put(
	'/cme-records/:id',
	updateRules,
	validate,
	formConfigGuard('cme_record', { variant: 'portal', mode: 'update' }),
	handle(async (req, res) => {
		// updateMine kiểm quyền sở hữu trước — lưu trường tùy chỉnh sau đó
		const rec = await cmeRecordService.updateMine(req.params.id, req.body, req.user.id);
		const custom = await formCustomValueService.save(
			'cme_record',
			req.params.id,
			req.formCustom,
			req.user.id,
		);
		return success(res, custom && rec ? { ...rec, custom } : rec, 'Đã gửi lại, chờ duyệt');
	}),
);
router.delete(
	'/cme-records/:id',
	handle(async (req, res) => {
		await cmeRecordService.removeMine(req.params.id, req.user.id);
		return success(res, null, 'Đã xóa');
	}),
);
// kiểm tra quyền sở hữu TRƯỚC khi nhận file (multer ghi đĩa ngay)
const ownPendingRecord = asyncHandler(async (req, res, next) => {
	const rec = await cmeRecordService.getById(req.params.id);
	if (!rec || rec.user_id !== req.user.id || rec.approval_status === 'approved') {
		return res.status(404).json({ success: false, message: 'Không tìm thấy ghi nhận CME' });
	}
	next();
});
router.post(
	'/cme-records/:id/evidence',
	ownPendingRecord,
	uploadEvidence.single('file'),
	handle(async (req, res) => {
		if (!req.file)
			return res.status(400).json({ success: false, message: 'Vui lòng chọn file minh chứng' });
		return success(
			res,
			await cmeRecordService.addEvidenceMine(req.params.id, req.file, req.user.id),
		);
	}),
);

// File kết quả bổ sung — chỉ khi ghi nhận ĐÃ duyệt; kiểm tra trước khi multer ghi file.
const uploadResult = createTrainingUpload('cme_result');
const ownApprovedRecord = asyncHandler(async (req, _res, next) => {
	await cmeRecordService.assertApprovedMine(req.params.id, req.user.id);
	next();
});
router.post(
	'/cme-records/:id/result-files',
	ownApprovedRecord,
	uploadResult.single('file'),
	handle(async (req, res) => {
		if (!req.file) return res.status(400).json({ success: false, message: 'Vui lòng chọn file' });
		return success(
			res,
			await cmeRecordService.addResultFileMine(req.params.id, req.file, req.user.id),
			'Đã tải lên file bổ sung',
		);
	}),
);
router.delete(
	'/cme-records/:id/result-files/:fileId',
	handle(async (req, res) => {
		await cmeRecordService.removeResultFileMine(req.params.id, req.params.fileId, req.user.id);
		return success(res, null, 'Đã xóa file');
	}),
);

// Phiếu theo dõi CME cá nhân (Excel) của chính mình — Body: { year }
router.post('/cme/export-excel', cmePersonalExport.exportMine);

// ─── Điểm danh của học viên (IP bệnh viện + GPS, theo khóa đang học) — staffAttendanceService ──
// GET không chặn theo module và nhận mọi tài khoản (is_trainee = false): trang Cấu hình cần
// nó để hiện IP hiện tại trước khi bật. POST chỉ nhận tài khoản học viên.
const staffAttendanceService = require('../attendance/staffAttendanceService');
router.get(
	'/attendance',
	handle(async (req, res) =>
		success(res, await staffAttendanceService.getMine(req.user.id, req.ip)),
	),
);
router.post(
	'/attendance/check',
	requireModule('ATTENDANCE'),
	[
		body('lat').isFloat({ min: -90, max: 90 }).toFloat(),
		body('lng').isFloat({ min: -180, max: 180 }).toFloat(),
		body('accuracy').isFloat({ min: 0 }).toFloat(),
		// Ca cần điểm danh khi lúc đó có nhiều ca mở (vd hết ca sáng, vào ca chiều); shift_id null = điểm danh tự do
		body('work_date').optional({ values: 'null' }).isISO8601({ strict: true }),
		body('shift_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
	],
	validate,
	handle(async (req, res) => {
		const { lat, lng, accuracy, shift_id, work_date } = req.body;
		const data = await staffAttendanceService.check(req.user.id, {
			ip: req.ip,
			lat,
			lng,
			accuracy,
			shift_id,
			work_date,
		});
		return success(res, data, data.action === 'check_in' ? 'Đã điểm danh vào' : 'Đã điểm danh ra');
	}),
);

// ─── Đơn xin nghỉ / xin đi muộn của học viên — leaveRequestService ───────────
const leaveRequestService = require('../attendance/leaveRequestService');
router.get(
	'/attendance/leave-requests',
	handle(async (req, res) => success(res, await leaveRequestService.listMine(req.user.id))),
);
// Body: { type: 'absent'|'late', from_date, to_date?, shift_id?, arrive_time? (late), reason }
router.post(
	'/attendance/leave-requests',
	requireModule('ATTENDANCE'),
	[
		body('type').isIn(['absent', 'late']).withMessage('Loại đơn không hợp lệ'),
		body('from_date').isISO8601({ strict: true }).withMessage('Ngày không hợp lệ'),
		body('to_date').optional({ values: 'falsy' }).isISO8601({ strict: true }),
		body('shift_id').optional({ values: 'null' }).isInt({ min: 1 }).toInt(),
		body('arrive_time')
			.optional({ values: 'falsy' })
			.matches(/^([01]\d|2[0-3]):[0-5]\d$/)
			.withMessage('Giờ có mặt phải dạng HH:mm'),
		body('reason')
			.isString()
			.trim()
			.isLength({ min: 5, max: 1000 })
			.withMessage('Lý do 5–1000 ký tự'),
	],
	validate,
	formConfigGuard('leave_request', { variant: 'portal', mode: 'create' }),
	handle(async (req, res) => {
		const saved = await leaveRequestService.createMine(req.user.id, req.body);
		const custom = await formCustomValueService.save(
			'leave_request',
			saved.id,
			req.formCustom,
			req.user.id,
		);
		return created(res, custom ? { ...saved, custom } : saved, 'Đã gửi đơn xin phép');
	}),
);
router.patch(
	'/attendance/leave-requests/:id/cancel',
	requireModule('ATTENDANCE'),
	[param('id').isInt({ min: 1 }).toInt()],
	validate,
	handle(async (req, res) => {
		await leaveRequestService.cancelMine(req.user.id, req.params.id);
		return success(res, null, 'Đã hủy đơn xin phép');
	}),
);

module.exports = router;
