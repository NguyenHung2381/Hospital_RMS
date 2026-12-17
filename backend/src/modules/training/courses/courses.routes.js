const router = require('express').Router();
const { body, param, query } = require('express-validator');
const ctrl = require('./courseController');
const tt32Ctrl = require('./courseTt32Controller');
const practiceCtrl = require('./practiceRecordController');
const waitlistCtrl = require('./waitlistController');
const transferCtrl = require('./enrollmentTransferController');
const registrationCtrl = require('./registrationReviewController');
const { updateRegistrationSettingsRules } = require('./registrationSettings.validators');
const enrollmentExportCtrl = require('./enrollmentExportController');
const enrollmentBulkCtrl = require('./enrollmentBulkController');
const { listPending: tuitionPending } = require('../tuition/tuitionController');
const { uploadExcel } = require('../../../middlewares/uploadMemory');
const { authenticate, authorizePermission } = require('../../../middlewares/auth');
const { requireModule, requireFeature } = require('../../../middlewares/moduleGuard');
const { validate } = require('../../../middlewares/errorHandler');
const { formConfigGuard, bodyVariant } = require('../../forms/formConfigGuard');
const { createTrainingUpload } = require('../../../middlewares/upload');
const coursePolicy = require('./coursePolicy');
const { MODES: ATTENDANCE_MODES } = require('../../../utils/attendanceMode');

// Mục tiêu / yêu cầu đầu vào: mảng CHUỖI ngắn (L-07) — không nhận object lồng.
const stringList = (field) =>
	body(field)
		.optional({ nullable: true })
		.isArray({ max: 100 })
		.withMessage(`${field} phải là mảng`)
		.bail()
		.custom((arr) => arr.every((x) => typeof x === 'string' && x.length <= 1000))
		.withMessage(`${field} chỉ gồm các chuỗi (tối đa 1000 ký tự)`);

const uploadCourseDoc = createTrainingUpload('course_document', {
	maxSizeMB: Number(process.env.TRAINING_MEDIA_MAX_MB || 300),
	allowMedia: true,
});
// Ảnh QR nhóm Zalo của lớp: chỉ ảnh, nhỏ (thư mục training/class_zalo_qr/<mã khóa>)
const uploadClassZaloQr = createTrainingUpload(require('./classZaloGroupService').FILE_ENTITY, {
	maxSizeMB: 5,
	extensions: ['.png', '.jpg', '.jpeg', '.webp'],
});

router.use(authenticate);

// Chống IDOR: mọi route có mã khóa học (:id) hoặc mã bản ghi con (buổi học,
// đăng ký, tài liệu, điểm, chứng chỉ...) chỉ chạy khi khóa học tương ứng nằm
// trong phạm vi người gọi — giảng viên phạm vi 'assigned' chỉ khóa mình được
// phân công (modules/training/courses/coursePolicy.js). Route mới dùng đúng tên tham số dưới
// đây là tự được kiểm tra.
// router.param chỉ kiểm phạm vi XEM. L-03: route ghi gắn thêm courseScoped(action) ngay
// sau authorizePermission(['courses', action]) — kiểm theo đúng quyền route đòi (update /
// approve / create / delete), không theo HTTP verb: vai trò xem 'all' nhưng sửa / duyệt
// 'assigned' vẫn chỉ ghi được khóa mình được phân công. Route ghi mới phải gắn courseScoped
// (test/permissions/writeScope.test.js kiểm mọi route của router này).
const { courseScoped } = coursePolicy;
const inScope = (check) => async (req, _res, next, value) => {
	try {
		await check(value, req.user);
		next();
	} catch (err) {
		next(err);
	}
};
router.param(
	'id',
	inScope((id, user) => coursePolicy.assertCourseInScope(id, user, 'read')),
);
for (const name of Object.keys(coursePolicy.CHILD_COURSE_SQL)) {
	router.param(
		name,
		inScope((id, user) => coursePolicy.assertCourseChildInScope(name, id, user, 'read')),
	);
}

// ─── Courses ──────────────────────────────────────────────────────────────
router.get(
	'/pending-enrollments',
	authorizePermission(['courses', 'read']),
	ctrl.listPendingEnrollments,
);
// Học phí chờ xác nhận ở mọi khóa — trước '/:id' (route theo khóa: courseTuitionRoutes.js)
router.get(
	'/tuition-pending',
	requireModule('TUITION'),
	authorizePermission(['courses', 'approve']),
	tuitionPending,
);
router.get('/', authorizePermission(['courses', 'read']), ctrl.getAll);
// Nhân viên nội viện chưa có hồ sơ học viên — để ghi danh thẳng vào khóa (phải
// khai báo trước '/:id').
router.get(
	'/staff-candidates',
	authorizePermission(['courses', 'create']),
	ctrl.listStaffCandidates,
);
// Lịch học toàn hệ thống theo khoảng ngày (phải khai báo trước '/:id').
router.get(
	'/sessions/calendar',
	authorizePermission(['courses', 'read']),
	[
		query('from').isISO8601().withMessage('Ngày bắt đầu không hợp lệ'),
		query('to').isISO8601().withMessage('Ngày kết thúc không hợp lệ'),
		query('training_type_id').optional().isString().isLength({ max: 20 }),
	],
	validate,
	ctrl.listSessionsInRange,
);
// Thực hành GPHN đang diễn ra vào 1 ngày — theo khoa / người hướng dẫn (trước '/:id').
router.get(
	'/practice-board',
	authorizePermission(['courses', 'read']),
	[query('date').optional({ checkFalsy: true }).isISO8601().withMessage('Ngày không hợp lệ')],
	validate,
	ctrl.getPracticeBoard,
);
// Hồ sơ thực hành GPHN trên mọi khóa — màn "Hồ sơ thực hành GPHN" (trước '/:id').
router.get(
	'/practice-records',
	authorizePermission(['courses', 'read']),
	[
		query('program_id').optional({ checkFalsy: true }).isString().isLength({ max: 20 }),
		query('segments').optional().isIn(['0', '1', 'true', 'false']),
	],
	validate,
	practiceCtrl.listPracticeRecords,
);
router.post(
	'/practice-records/export',
	authorizePermission(['courses', 'read']),
	[
		body('ids').optional().isArray({ max: 5000 }).withMessage('Danh sách hồ sơ không hợp lệ'),
		body('ids.*').isString().isLength({ max: 20 }),
	],
	validate,
	practiceCtrl.exportPracticeRecords,
);
// Thực hành GPHN theo chương trình + báo cáo năm (01/10 → 30/09) — trước '/:id'.
router.get(
	'/practice-programs',
	authorizePermission(['courses', 'read']),
	practiceCtrl.listPracticePrograms,
);
router.get(
	'/practice-report',
	authorizePermission(['courses', 'read']),
	[query('year').optional({ checkFalsy: true }).isInt({ min: 2000, max: 2100 })],
	validate,
	practiceCtrl.getPracticeReport,
);
router.post(
	'/practice-report/export',
	authorizePermission(['courses', 'read']),
	[body('year').optional({ nullable: true }).isInt({ min: 2000, max: 2100 })],
	validate,
	practiceCtrl.exportPracticeReport,
);
// Nhập kết quả vòng hàng loạt (phiếu giấy của NHD) — vòng đã kết thúc chưa đánh giá.
router.get(
	'/practice-results',
	authorizePermission(['courses', 'read']),
	practiceCtrl.listAwaitingResults,
);
router.put(
	'/practice-results/bulk',
	authorizePermission(['courses', 'update']),
	[
		body('rows').isArray({ min: 1, max: 500 }).withMessage('Danh sách kết quả không hợp lệ'),
		body('rows.*.id').isString().notEmpty(),
		body('rows.*.result').isIn(['pending', 'pass', 'fail']).withMessage('Kết quả không hợp lệ'),
		body('rows.*.comment').optional({ nullable: true }).isString().isLength({ max: 1000 }),
	],
	validate,
	practiceCtrl.saveResultsBulk,
);
// Cài đặt form đăng ký công khai (/dang-ky-khoa-hoc): bật/tắt tự kiểm tra file hồ sơ (trước
// '/:id'). Ghi chung khóa TRAINING_REGISTRATION_DOC_CHECK của Cấu hình hệ thống.
router.get(
	'/registration-settings',
	authorizePermission(['courses', 'read']),
	registrationCtrl.getSettings,
);
router.put(
	'/registration-settings',
	authorizePermission(['courses', 'approve']),
	updateRegistrationSettingsRules,
	validate,
	registrationCtrl.updateSettings,
);
// Yêu cầu của người đăng ký về dữ liệu cá nhân (rút đơn, rút đồng ý, xóa, bản sao...) — sổ theo
// dõi + đóng yêu cầu kèm kết quả (registration/registrationDataRequestService). Trước '/:id'.
router.get(
	'/data-requests',
	requireFeature('DATA_REQUESTS'),
	authorizePermission(['courses', 'approve']),
	[query('status').optional().isIn(['open', 'resolved', 'all'])],
	validate,
	registrationCtrl.listDataRequests,
);
router.get(
	'/data-requests/count',
	requireFeature('DATA_REQUESTS'),
	authorizePermission(['courses', 'approve']),
	registrationCtrl.countDataRequests,
);
router.patch(
	'/data-requests/:dataRequestId',
	requireFeature('DATA_REQUESTS'),
	authorizePermission(['courses', 'approve']),
	coursePolicy.courseScoped('approve'),
	[
		param('dataRequestId').isInt({ min: 1 }).withMessage('Mã yêu cầu không hợp lệ'),
		body('status').isIn(['done', 'rejected']).withMessage('Trạng thái xử lý không hợp lệ'),
		body('resolution')
			.isString()
			.trim()
			.isLength({ min: 1, max: 1000 })
			.withMessage('Vui lòng ghi kết quả xử lý (tối đa 1000 ký tự)'),
		body('erase').optional().isBoolean({ strict: true }).withMessage('erase phải là true/false'),
	],
	validate,
	registrationCtrl.resolveDataRequest,
);
router.get('/:id', authorizePermission(['courses', 'read']), ctrl.getById);

router.post(
	'/',
	authorizePermission(['courses', 'create']),
	[
		body('name').trim().notEmpty().withMessage('Tên khóa học không được để trống'),
		body('batch_no')
			.optional({ checkFalsy: true })
			.isInt({ min: 1 })
			.withMessage('Số đợt phải là số nguyên dương'),
		body('is_rolling').optional().isBoolean(),
		// Kiểu chấm công riêng của khóa; rỗng / null = theo loại hình đào tạo
		body('attendance_mode')
			.optional({ values: 'null' })
			.isIn([...ATTENDANCE_MODES, '']),
		// Mẫu ca tuần riêng của khóa; rỗng / null = theo loại hình đào tạo
		body('shift_pattern_id')
			.optional({ values: 'falsy' })
			.isInt({ min: 1 })
			.withMessage('Mẫu ca tuần không hợp lệ'),
		stringList('prerequisites'),
		stringList('objectives'),
		body('program_ids').optional().isArray(),
		// Nhóm lớp Zalo theo chương trình: { [mã chương trình]: link }
		body('zalo_groups').optional({ values: 'null' }).isObject(),
	],
	validate,
	formConfigGuard('course', { variant: bodyVariant('admin'), mode: 'create' }),
	ctrl.createOne,
);

router.put(
	'/:id',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	[
		body('name').optional().trim().notEmpty(),
		body('batch_no')
			.optional({ checkFalsy: true })
			.isInt({ min: 1 })
			.withMessage('Số đợt phải là số nguyên dương'),
		body('is_rolling').optional().isBoolean(),
		// Kiểu chấm công riêng của khóa; rỗng / null = theo loại hình đào tạo
		body('attendance_mode')
			.optional({ values: 'null' })
			.isIn([...ATTENDANCE_MODES, '']),
		// Mẫu ca tuần riêng của khóa; rỗng / null = theo loại hình đào tạo
		body('shift_pattern_id')
			.optional({ values: 'falsy' })
			.isInt({ min: 1 })
			.withMessage('Mẫu ca tuần không hợp lệ'),
		stringList('prerequisites'),
		stringList('objectives'),
		body('program_ids').optional().isArray(),
	],
	validate,
	formConfigGuard('course', { variant: bodyVariant('admin'), mode: 'update' }),
	ctrl.updateOne,
);

router.delete(
	'/:id',
	authorizePermission(['courses', 'delete']),
	courseScoped('delete'),
	ctrl.removeOne,
);
// Trước khi xóa: số ghi danh / buổi học / điểm danh sẽ mất theo + lý do chặn. Cùng quyền với DELETE.
router.get(
	'/:id/delete-impact',
	authorizePermission(['courses', 'delete']),
	courseScoped('delete'),
	ctrl.deleteImpact,
);

// ─── Chốt sổ (khóa đã kết thúc: đóng băng điểm danh / điểm / ghi danh) ─────
router.get('/:id/closing-log', authorizePermission(['courses', 'read']), ctrl.closingHistory);
router.post(
	'/:id/close',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	ctrl.closeCourse,
);
router.post(
	'/:id/reopen',
	authorizePermission(['courses', 'reopen']),
	courseScoped('reopen'),
	[
		body('reason')
			.isString()
			.trim()
			.isLength({ min: 5, max: 500 })
			.withMessage('Ghi lý do mở lại sổ (5–500 ký tự)'),
	],
	validate,
	ctrl.reopenCourse,
);

// ─── Chương trình đào tạo áp dụng (N:N) ────────────────────────────────────
// Gán/gỡ qua program_ids khi tạo/sửa khóa học
router.get('/:id/programs', authorizePermission(['courses', 'read']), ctrl.listProgramLinks);
// Lớp (chương trình trong khóa ĐTLT / CTCV) đủ sĩ số tối thiểu ⇒ cán bộ bấm mở lớp.
const classDateRules = [
	body('program_id').notEmpty().withMessage('Vui lòng chọn chương trình'),
	body('start_date')
		.optional({ nullable: true, checkFalsy: true })
		.isISO8601()
		.withMessage('Ngày bắt đầu không hợp lệ'),
	body('end_date')
		.optional({ nullable: true, checkFalsy: true })
		.isISO8601()
		.withMessage('Ngày kết thúc không hợp lệ'),
];
router.post(
	'/:id/programs/open',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	classDateRules,
	validate,
	ctrl.openClass,
);
// Mở thêm lớp (lúc nào cũng được): thêm lớp cho chương trình, người chờ của khóa vào lớp mới.
router.post(
	'/:id/classes',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	[body('program_id').notEmpty().withMessage('Vui lòng chọn chương trình')],
	validate,
	ctrl.addClass,
);
// Xóa lớp mở thêm (chưa mở, không có buổi riêng): học viên của lớp về danh sách chờ.
router.post(
	'/:id/classes/remove',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	[body('class_id').notEmpty().withMessage('Vui lòng chọn lớp')],
	validate,
	ctrl.removeClass,
);
// Nhóm lớp Zalo của 1 lớp (course_programs): link nhóm + ảnh QR (nếu có). Học viên đã được
// duyệt thấy nhóm của lớp mình ở trang khóa học. multipart: class_id, zalo_group_url ('' = bỏ
// link), qr (ảnh mới), remove_qr=true (bỏ ảnh).
router.post(
	'/:id/classes/zalo-group',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	uploadClassZaloQr.single('qr'),
	[
		body('class_id').isString().notEmpty().withMessage('Vui lòng chọn lớp'),
		body('zalo_group_url').optional({ nullable: true }).isString().trim().isLength({ max: 500 }),
		body('remove_qr').optional().isIn(['true', 'false', true, false]),
	],
	validate,
	ctrl.setClassZaloGroup,
);
// Chuyển học viên đã duyệt sang lớp khác cùng chương trình.
router.post(
	'/:id/classes/move',
	authorizePermission(['courses', 'approve']),
	courseScoped('approve'),
	[
		body('class_id').notEmpty().withMessage('Vui lòng chọn lớp'),
		body('enrollment_ids').isArray({ min: 1, max: 500 }).withMessage('Chưa chọn học viên'),
	],
	validate,
	ctrl.moveToClass,
);
// Tab Học viên — thao tác hàng loạt trên người đã chọn (chỉ lượt ghi danh của khóa :id).
const enrollmentIdsRule = body('enrollment_ids')
	.isArray({ min: 1, max: 500 })
	.withMessage('Chọn từ 1 đến 500 học viên');
router.post(
	'/:id/enrollments/bulk-progress',
	requireFeature('ENROLLMENT_BULK'),
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	[
		enrollmentIdsRule,
		body('progress_status')
			.isIn(['in_progress', 'completed', 'dropped'])
			.withMessage('Tiến độ không hợp lệ'),
		body('progress_date')
			.optional({ nullable: true, checkFalsy: true })
			.isISO8601()
			.withMessage('Ngày không hợp lệ'),
		body('progress_reason').optional({ nullable: true }).isString().isLength({ max: 500 }),
	],
	validate,
	enrollmentBulkCtrl.bulkProgress,
);
router.post(
	'/:id/enrollments/notify',
	requireFeature('ENROLLMENT_BULK'),
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	[
		enrollmentIdsRule,
		body('subject')
			.isString()
			.trim()
			.notEmpty()
			.isLength({ max: 150 })
			.withMessage('Tiêu đề 1–150 ký tự'),
		body('message')
			.isString()
			.trim()
			.notEmpty()
			.isLength({ max: 3000 })
			.withMessage('Nội dung 1–3000 ký tự'),
	],
	validate,
	enrollmentBulkCtrl.notify,
);
router.post(
	'/:id/enrollments/remind-dossier',
	requireFeature('ENROLLMENT_BULK'),
	authorizePermission(['courses', 'approve']),
	courseScoped('approve'),
	[enrollmentIdsRule],
	validate,
	enrollmentBulkCtrl.remindDossier,
);
// Người chờ từ đợt trước (cùng chương trình, nội viện): gợi ý + cán bộ chọn chuyển sang đợt này.
router.get(
	'/:id/waitlist-candidates',
	authorizePermission(['courses', 'read']),
	waitlistCtrl.listCandidates,
);
router.post(
	'/:id/waitlist-transfer',
	authorizePermission(['courses', 'approve']),
	courseScoped('approve'),
	[body('enrollment_ids').isArray({ min: 1, max: 500 }).withMessage('Chưa chọn học viên')],
	validate,
	waitlistCtrl.transfer,
);
// Hủy mở lớp: lớp về trạng thái chờ mở (lớp đã có buổi học thì phải xóa lịch trước).
router.post(
	'/:id/programs/cancel-open',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	[body('program_id').notEmpty().withMessage('Vui lòng chọn chương trình')],
	validate,
	ctrl.cancelOpenClass,
);
// Ngày học của lớp: gợi ý (thời lượng / tiết chương trình, ngày lễ) + đặt / sửa.
router.get(
	'/:id/programs/suggest-dates',
	authorizePermission(['courses', 'read']),
	[query('program_id').notEmpty().withMessage('Vui lòng chọn chương trình')],
	validate,
	ctrl.suggestClassDates,
);
router.put(
	'/:id/programs/dates',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	classDateRules,
	validate,
	ctrl.setClassDates,
);

// ─── Sổ thực hành GPHN (Excel mẫu 3.xlsx) — nhập vào khóa / xuất đúng bố cục sổ.
// Nhập ghi cả hồ sơ học viên và khớp theo CCCD ⇒ controller đòi thêm trainees:import +
// trainees:read_sensitive; xuất có CCCD ⇒ đòi thêm trainees:read_sensitive.
router.post(
	'/:id/practice-book/import',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	uploadExcel.single('file'),
	ctrl.importPracticeBook,
);
router.post(
	'/:id/practice-book/template',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	ctrl.practiceBookTemplate,
);
router.post(
	'/:id/practice-book/export',
	authorizePermission(['courses', 'read']),
	ctrl.exportPracticeBook,
);
// Tự xếp vòng / khoa / NHD cho mọi hồ sơ GPHN của khóa chưa có vòng
router.post(
	'/:id/practice/auto-arrange',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	ctrl.autoArrangeCourse,
);

// ─── Enrollments ──────────────────────────────────────────────────────────
router.get('/:id/enrollments', authorizePermission(['courses', 'read']), ctrl.listEnrollments);
// Xuất danh sách học viên của khóa ra Excel (toàn khóa hoặc mỗi chương trình một sheet)
router.post(
	'/:id/enrollments/export-excel',
	authorizePermission(['courses', 'read']),
	[
		body('mode').optional().isIn(['course', 'program']).withMessage('Cách xuất không hợp lệ'),
		body('program_ids')
			.optional()
			.isArray({ max: 200 })
			.withMessage('Danh sách chương trình không hợp lệ'),
		body('program_ids.*').optional().isString().isLength({ max: 20 }),
		body('statuses')
			.optional()
			.isArray({ max: 4 })
			.withMessage('Danh sách trạng thái không hợp lệ'),
		body('statuses.*')
			.optional()
			.isIn(['pending', 'approved', 'rejected', 'waitlisted'])
			.withMessage('Trạng thái ghi danh không hợp lệ'),
	],
	validate,
	enrollmentExportCtrl.exportEnrollments,
);
router.post(
	'/:id/enrollments',
	authorizePermission(['courses', 'create']),
	courseScoped('create'),
	// trainee_id: học viên có sẵn; user_id: nhân viên nội viện (tự tạo/gắn hồ sơ học viên).
	[
		body('trainee_id')
			.if(body('user_id').not().exists({ checkFalsy: true }))
			.notEmpty()
			.withMessage('Vui lòng chọn học viên'),
	],
	validate,
	// Form "Thêm hồ sơ thực hành" chỉ có khóa / chương trình / học viên + trường tùy chỉnh ⇒
	// kiểm như sửa từng phần (trường hồ sơ khác nhập sau ở trang hồ sơ)
	formConfigGuard('enrollment', { variant: bodyVariant('practice'), mode: 'update' }),
	ctrl.registerTrainee,
);
router.get(
	'/enrollments/:enrollmentId',
	authorizePermission(['courses', 'read']),
	practiceCtrl.getEnrollment,
);
router.put(
	'/enrollments/:enrollmentId/decide',
	authorizePermission(['courses', 'approve']),
	courseScoped('approve'),
	[
		body('status').isIn(['approved', 'rejected']),
		body('note')
			.optional({ nullable: true })
			.isString()
			.isLength({ max: 500 })
			.withMessage('Lý do tối đa 500 ký tự'),
	],
	validate,
	ctrl.decideEnrollment,
);
// Lịch sử 1 lượt ghi danh (duyệt / hủy duyệt, chuyển lớp, tiến độ, thông báo đã gửi…)
router.get(
	'/enrollments/:enrollmentId/events',
	requireFeature('ENROLLMENT_BULK'),
	authorizePermission(['courses', 'read']),
	enrollmentBulkCtrl.listEvents,
);
router.post(
	'/enrollments/bulk-decide',
	authorizePermission(['courses', 'approve']),
	[body('ids').isArray({ min: 1 }), body('status').isIn(['approved', 'rejected'])],
	validate,
	ctrl.bulkDecideEnrollments,
);
// Chuyển lớp / khóa 1 hồ sơ: lớp khác cùng khóa, hoặc khóa khác cùng chương trình.
router.get(
	'/enrollments/:enrollmentId/transfer-targets',
	authorizePermission(['courses', 'approve']),
	courseScoped('approve'),
	transferCtrl.listTargets,
);
router.post(
	'/enrollments/:enrollmentId/transfer',
	authorizePermission(['courses', 'approve']),
	courseScoped('approve'),
	[
		body('course_id')
			.isString()
			.trim()
			.notEmpty()
			.isLength({ max: 20 })
			.withMessage('Vui lòng chọn khóa'),
		body('class_id').optional({ nullable: true, values: 'falsy' }).isString().isLength({ max: 20 }),
	],
	validate,
	transferCtrl.transfer,
);
router.delete(
	'/enrollments/:enrollmentId',
	authorizePermission(['courses', 'delete']),
	courseScoped('delete'),
	ctrl.removeEnrollment,
);
// ─── Bản khai đăng ký (form /dang-ky-khoa-hoc) — xem trước khi duyệt ─────
// Đơn (.docx) và hồ sơ PDF có CCCD ⇒ controller đòi thêm trainees:read_sensitive.
router.get(
	'/enrollments/:enrollmentId/registration',
	authorizePermission(['courses', 'read']),
	registrationCtrl.getRegistration,
);
router.get(
	'/enrollments/:enrollmentId/registration/application',
	authorizePermission(['courses', 'read']),
	registrationCtrl.downloadApplication,
);
router.get(
	'/enrollments/:enrollmentId/registration/consent',
	authorizePermission(['courses', 'read']),
	registrationCtrl.downloadConsent,
);
router.get(
	'/enrollments/:enrollmentId/registration/dossier',
	authorizePermission(['courses', 'read']),
	registrationCtrl.getDossier,
);
// Nhóm nội viện theo khoa + chương trình — Tờ trình cử cán bộ của từng khoa
router.get(
	'/:id/proposals',
	authorizePermission(['courses', 'read']),
	registrationCtrl.listProposals,
);
router.get(
	'/:id/proposals/document',
	authorizePermission(['courses', 'read']),
	[
		query('department_id')
			.isString()
			.trim()
			.notEmpty()
			.isLength({ max: 20 })
			.withMessage('Thiếu khoa'),
		query('program_id').optional({ values: 'falsy' }).isString().isLength({ max: 20 }),
	],
	validate,
	registrationCtrl.downloadProposal,
);
// Chương trình đã chọn, hồ sơ thực hành GPHN, tiến độ của 1 lượt ghi danh;
// bài học tự gắn theo chương trình (ĐTLT) — xem enrollmentProgramService.
router.put(
	'/enrollments/:enrollmentId',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	[
		body('progress_status').optional().isIn(['in_progress', 'completed', 'dropped']),
		body(['start_date', 'end_date', 'progress_date'])
			.optional({ nullable: true, checkFalsy: true })
			.isISO8601()
			.withMessage('Ngày không hợp lệ'),
		body('practice_code').optional({ nullable: true }).isLength({ max: 30 }),
	],
	validate,
	formConfigGuard('enrollment', { variant: bodyVariant('course', 'practice'), mode: 'update' }),
	ctrl.updateEnrollment,
);
router.get(
	'/enrollments/:enrollmentId/lessons',
	authorizePermission(['courses', 'read']),
	ctrl.listEnrollmentLessons,
);
router.post(
	'/enrollments/:enrollmentId/lessons/sync',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	ctrl.syncEnrollmentLessons,
);

// Vòng thực hành + giấy tờ thực hành GPHN (coursePracticeRoutes.js)
require('./coursePracticeRoutes')(router);

// ─── Lecturer assignments ─────────────────────────────────────────────────
router.get(
	'/:id/lecturer-assignments',
	authorizePermission(['courses', 'read']),
	ctrl.listAssignments,
);
// GV khoa của chương trình + nhân viên khoa đó có CCHN (chưa là GV, id 'user:<id>')
router.get(
	'/:id/lecturer-candidates',
	authorizePermission(['courses', 'read']),
	ctrl.listLecturerCandidates,
);
router.post(
	'/:id/lecturer-assignments',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	[body('lecturer_id').notEmpty().withMessage('Vui lòng chọn giảng viên')],
	validate,
	ctrl.assignLecturer,
);
router.delete(
	'/lecturer-assignments/:assignmentId',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	ctrl.removeAssignment,
);
// Bảng Bài học × Giảng viên: bài học của các chương trình trong khóa + đặt GV chính/phụ từng bài
router.get('/:id/lessons', authorizePermission(['courses', 'read']), ctrl.listCourseLessons);
// lesson_id ở body (không phải :lessonId) — bài học không thuộc riêng khóa nào, phạm vi
// đã kiểm qua :id và service chặn bài không thuộc chương trình của khóa.
router.put(
	'/:id/lesson-lecturers',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	[
		body('lesson_id').notEmpty().withMessage('Thiếu bài học'),
		body('assistants').optional().isArray().withMessage('Danh sách giảng viên phụ không hợp lệ'),
	],
	validate,
	ctrl.setLessonLecturers,
);

// ─── Class sessions ───────────────────────────────────────────────────────
router.get('/:id/sessions', authorizePermission(['courses', 'read']), ctrl.listSessions);
router.post(
	'/:id/sessions',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	[body('session_date').notEmpty().withMessage('Vui lòng chọn ngày học')],
	validate,
	formConfigGuard('course_session', { variant: bodyVariant('admin'), mode: 'create' }),
	ctrl.createSession,
);
router.put(
	'/sessions/:sessionId',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	formConfigGuard('course_session', { variant: bodyVariant('admin'), mode: 'update' }),
	ctrl.updateSession,
);
router.delete(
	'/sessions/:sessionId',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	ctrl.removeSession,
);
router.post(
	'/:id/sessions/bulk',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	[
		body('start_date').notEmpty().withMessage('Vui lòng chọn ngày bắt đầu'),
		body('end_date').notEmpty().withMessage('Vui lòng chọn ngày kết thúc'),
		body('weekdays').isArray({ min: 1 }).withMessage('Vui lòng chọn ít nhất 1 thứ trong tuần'),
	],
	validate,
	// Xếp lịch nhiều buổi không có ô "Ngày học" (khoảng ngày + thứ) ⇒ chỉ kiểm trường gửi lên
	formConfigGuard('course_session', { variant: bodyVariant('admin'), mode: 'update' }),
	ctrl.createSessionsBulk,
);
// Nhập giảng viên giảng dạy theo buổi từ Excel (sessionImportRoutes.js)
require('./sessionImportRoutes')(router);

// ─── Attendance ───────────────────────────────────────────────────────────
router.get(
	'/sessions/:sessionId/attendance',
	authorizePermission(['courses', 'read']),
	ctrl.listAttendance,
);
router.put(
	'/sessions/:sessionId/attendance',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	[body('records').isArray()],
	validate,
	ctrl.setAttendance,
);

// Mã QR điểm danh: sinh mã cần quyền courses:update (giảng viên/quản lý hiển
// thị lên màn hình lớp); tự quét chỉ cần đăng nhập (học viên dùng token
// trong QR để chứng minh, không cần quyền courses riêng).
router.get(
	'/sessions/:sessionId/attendance-qr',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	ctrl.getAttendanceQrToken,
);
// Phương thức điểm danh khóa đang dùng (QR / ứng dụng / máy chấm công) — utils/attendanceMethods
router.get(
	'/sessions/:sessionId/attendance-methods',
	authorizePermission(['courses', 'read']),
	ctrl.getAttendanceMethods,
);
router.post(
	'/attendance/check-in',
	[body('token').notEmpty(), body('device_id').isString().isLength({ min: 16, max: 64 })],
	validate,
	ctrl.checkInSelf,
);

// Nhật ký tham dự trực tuyến (Zoom / Meet / Teams, .xlsx hoặc .csv) ⇒ điểm danh 'online' —
// chỉ khóa "trực tiếp kết hợp trực tuyến" (TT 32/2023 Điều 4 khoản 1 điểm c)
const uploadOnlineLog = require('../../../middlewares/secureUpload').secureUpload(
	require('multer')({
		storage: require('multer').memoryStorage(),
		limits: { fileSize: 10 * 1024 * 1024, files: 1 },
		fileFilter: (_req, file, cb) =>
			/\.(xlsx|csv)$/i.test(file.originalname)
				? cb(null, true)
				: cb(require('../../../utils/httpError').httpError(400, 'Chỉ nhận file .xlsx hoặc .csv')),
	}),
	{ quota: false },
);
router.post(
	'/sessions/:sessionId/attendance-online',
	requireFeature('TT32'),
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	uploadOnlineLog.single('file'),
	tt32Ctrl.importOnline,
);

// ─── Thông tư 32/2023: hình thức tổ chức, công khai kế hoạch lớp, cảnh báo tuân thủ ───
router.get(
	'/:id/tt32',
	requireFeature('TT32'),
	authorizePermission(['courses', 'read']),
	tt32Ctrl.getInfo,
);
router.put(
	'/:id/tt32',
	requireFeature('TT32'),
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	[
		body('delivery_mode')
			.optional({ values: 'null' })
			.isIn(['in_person', 'blended', ''])
			.withMessage('Hình thức tổ chức không hợp lệ'),
		body('plan_published').optional().isBoolean(),
	],
	validate,
	tt32Ctrl.update,
);

// ─── Documents (tài liệu riêng của khóa — tài liệu chung gán ở chương trình) ───────────────────────────────────
router.get('/:id/documents', authorizePermission(['courses', 'read']), ctrl.listDocuments);
// Tài liệu của các chương trình khóa áp dụng — gán ở Chương trình đào tạo, khóa chỉ đọc
router.get(
	'/:id/program-documents',
	authorizePermission(['courses', 'read']),
	ctrl.listProgramDocuments,
);
router.post(
	'/:id/documents',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	uploadCourseDoc.single('file'),
	ctrl.addDocument,
);
router.delete(
	'/documents/:docId',
	authorizePermission(['courses', 'update']),
	courseScoped('update'),
	ctrl.removeDocument,
);
router.patch(
	'/documents/:docId/download',
	authorizePermission(['courses', 'read']),
	ctrl.incrementDocumentDownload,
);

// Điểm, giấy chứng nhận, tự cộng CME (courseGradeRoutes.js)
require('./courseGradeRoutes')(router);

// Học phí (training/tuition/ — courseTuitionRoutes.js)
require('./courseTuitionRoutes')(router);

// Tab Vân tay / Chấm công của khóa (courseFingerprint.routes.js, courseTimesheet.routes.js)
require('./courseFingerprint.routes')(router);
require('./courseTimesheet.routes')(router);

module.exports = router;
