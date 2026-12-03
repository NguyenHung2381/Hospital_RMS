const router = require('express').Router();
const { body, param, query } = require('express-validator');
const ctrl = require('./traineeController');
const cmeCtrl = require('../../cme/cmeRecordController');
const cmePersonalExport = require('../../cme/cmePersonalExportController');
const { authenticate, authorizePermission } = require('../../../middlewares/auth');
const { validate } = require('../../../middlewares/errorHandler');
const { formConfigGuard, bodyVariant } = require('../../forms/formConfigGuard');
const { createTrainingUpload } = require('../../../middlewares/uploadTraining');

const uploadTraineeDoc = createTrainingUpload('trainee_document');
const uploadExcel = require('../../../middlewares/uploadExcel');

router.use(authenticate);

router.get('/', authorizePermission(['trainees', 'read']), ctrl.getAll);
router.get('/filter-options', authorizePermission(['trainees', 'read']), ctrl.getFilterOptions);

// Gộp học viên trùng — hồ sơ bị gộp bị ẩn như khi xóa ⇒ quyền xóa
const traineeIdsBody = (max) => [
	body('trainee_ids').isArray({ min: 2, max }).withMessage(`Chọn 2–${max} học viên`),
	body('trainee_ids.*').isString().trim().notEmpty().withMessage('Mã học viên không hợp lệ'),
];
router.get('/duplicates', authorizePermission(['trainees', 'read']), ctrl.listDuplicates);
router.post(
	'/duplicates/dismiss',
	authorizePermission(['trainees', 'delete']),
	traineeIdsBody(10),
	validate,
	ctrl.dismissDuplicates,
);
router.post(
	'/merge/preview',
	authorizePermission(['trainees', 'read']),
	traineeIdsBody(10),
	validate,
	ctrl.previewMerge,
);
router.post(
	'/merge',
	authorizePermission(['trainees', 'delete']),
	[
		body('keep_id').isString().trim().notEmpty().withMessage('Chọn hồ sơ giữ lại'),
		body('merge_ids').isArray({ min: 1, max: 9 }).withMessage('Chọn 1–9 hồ sơ để gộp vào'),
		body('merge_ids.*').isString().trim().notEmpty().withMessage('Mã học viên không hợp lệ'),
		body('fields').optional().isObject().withMessage('fields phải là object'),
	],
	validate,
	ctrl.mergeTrainees,
);
// Lịch sử gộp + hoàn tác — :id là 1 dòng trainee_merge_log, hoàn tác cả lần gộp chứa nó
const mergeLogId = [param('id').isInt({ min: 1 }).withMessage('Mã lần gộp không hợp lệ')];
router.get(
	'/merges',
	authorizePermission(['trainees', 'read']),
	[
		query('limit').optional().isInt({ min: 1, max: 200 }),
		query('trainee_id').optional().isString().trim(),
	],
	validate,
	ctrl.listMerges,
);
router.get(
	'/merges/:id/undo',
	authorizePermission(['trainees', 'read']),
	mergeLogId,
	validate,
	ctrl.previewUndoMerge,
);
router.post(
	'/merges/:id/undo',
	authorizePermission(['trainees', 'delete']),
	[...mergeLogId, body('dismiss').optional().isBoolean().withMessage('dismiss phải là true/false')],
	validate,
	ctrl.undoMerge,
);

router.post('/import-template', authorizePermission(['trainees', 'import']), ctrl.importTemplate);
router.post(
	'/import-excel',
	authorizePermission(['trainees', 'import']),
	uploadExcel.single('file'),
	ctrl.importExcel,
);

router.post(
	'/grant-accounts',
	authorizePermission(['trainees', 'manage']),
	[
		body('trainee_ids')
			.isArray({ min: 1, max: 500 })
			.withMessage('Chọn 1–500 học viên cần cấp tài khoản'),
		body('trainee_ids.*').isString().trim().notEmpty().withMessage('Mã học viên không hợp lệ'),
	],
	validate,
	ctrl.grantAccounts,
);

router.get('/:id', authorizePermission(['trainees', 'read']), ctrl.getById);

// Tài khoản học viên cấp riêng — quản lý tại đây, không qua /users (nội viện)
router.post(
	'/:id/account/reset-password',
	authorizePermission(['trainees', 'manage']),
	ctrl.resetAccountPassword,
);
router.patch(
	'/:id/account',
	authorizePermission(['trainees', 'manage']),
	[body('is_active').isBoolean().withMessage('Trạng thái không hợp lệ').toBoolean()],
	validate,
	ctrl.setAccountActive,
);

router.post(
	'/',
	authorizePermission(['trainees', 'create']),
	[
		body('full_name').trim().notEmpty().withMessage('Họ tên không được để trống'),
		body('email').optional({ checkFalsy: true }).isEmail().withMessage('Email không hợp lệ'),
		body('dob').optional({ checkFalsy: true }).isISO8601(),
	],
	validate,
	formConfigGuard('trainee', { variant: bodyVariant('admin'), mode: 'create' }),
	ctrl.createOne,
);

router.put(
	'/:id',
	authorizePermission(['trainees', 'update']),
	[
		body('full_name').optional().trim().notEmpty(),
		body('email').optional({ checkFalsy: true }).isEmail().withMessage('Email không hợp lệ'),
		body('dob').optional({ checkFalsy: true }).isISO8601(),
	],
	validate,
	formConfigGuard('trainee', { variant: bodyVariant('admin'), mode: 'update' }),
	ctrl.updateOne,
);

router.delete('/:id', authorizePermission(['trainees', 'delete']), ctrl.removeOne);

router.get('/:id/enrollments', authorizePermission(['trainees', 'read']), ctrl.listEnrollments);
router.get('/:id/progress', authorizePermission(['trainees', 'read']), ctrl.getProgress);

router.get(
	'/:id/documents',
	authorizePermission(['trainees', 'read_sensitive']),
	ctrl.listDocuments,
);
router.post(
	'/:id/documents',
	authorizePermission(['trainees', 'update']),
	uploadTraineeDoc.single('file'),
	ctrl.addDocument,
);
// Hồ sơ đầy đủ (giai đoạn 3): checklist giấy tờ theo loại khóa, điểm danh, kết quả, CME
router.get(
	'/:id/document-checklist',
	authorizePermission(['trainees', 'read_sensitive']),
	ctrl.getDocumentChecklist,
);
router.put(
	'/documents/:docId/review',
	authorizePermission(['trainees', 'update']),
	[body('status').isIn(['approved', 'rejected']).withMessage('Trạng thái không hợp lệ')],
	validate,
	ctrl.reviewDocument,
);
router.get('/:id/attendance', authorizePermission(['trainees', 'read']), ctrl.getAttendance);
// Lịch học (dạng giống lịch toàn hệ thống) trong [from, to]
router.get(
	'/:id/schedule',
	authorizePermission(['trainees', 'read']),
	[
		query('from').isISO8601().withMessage('Ngày bắt đầu không hợp lệ'),
		query('to').isISO8601().withMessage('Ngày kết thúc không hợp lệ'),
	],
	validate,
	ctrl.getSchedule,
);
router.get('/:id/grades', authorizePermission(['trainees', 'read']), ctrl.getGrades);
router.get('/:id/cme', authorizePermission(['trainees', 'read']), cmeCtrl.getTraineeCme);
router.post(
	'/:id/cme/export-excel',
	authorizePermission(['trainees', 'read']),
	cmePersonalExport.exportTrainee,
);
router.delete(
	'/documents/:docId',
	authorizePermission(['trainees', 'update']),
	ctrl.removeDocument,
);

module.exports = router;
