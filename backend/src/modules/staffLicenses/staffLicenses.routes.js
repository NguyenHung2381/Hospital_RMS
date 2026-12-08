const router = require('express').Router();
const { body } = require('express-validator');
const staffLicenseService = require('./staffLicenseService');
const { createCrudController } = require('../../shared/crudController');
const { authenticate, authorizePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/errorHandler');
const { uploadExcel } = require('../../middlewares/uploadMemory');
const staffLicenseImportService = require('./staffLicenseImportService');
const { success, notFound, sendWorkbook } = require('../../utils/response');
const { asyncHandler } = require('../../utils/asyncHandler');
const { formFlag } = require('../../utils/formFlag');

const ctrl = createCrudController(staffLicenseService);

router.use(authenticate);

router.get('/', authorizePermission(['staff_licenses', 'read']), ctrl.getAll);

// Tìm người hướng dẫn thực hành — dùng cả ở màn giảng viên và hồ sơ thực hành GPHN
router.get(
	'/mentors',
	authorizePermission(['staff_licenses', 'read'], ['lecturers', 'read'], ['courses', 'update']),
	asyncHandler(async (req, res) => success(res, await staffLicenseService.getMentors(req.query))),
);
router.get('/:id', authorizePermission(['staff_licenses', 'read']), ctrl.getById);

router.get(
	'/by-user/:userId',
	authorizePermission(['staff_licenses', 'read']),
	asyncHandler(async (req, res) => {
		const item = await staffLicenseService.getByUserId(req.params.userId);
		if (!item) return notFound(res);
		return success(res, item);
	}),
);

router.post(
	'/',
	authorizePermission(['staff_licenses', 'create']),
	[body('user_id').trim().notEmpty().withMessage('Thiếu user_id')],
	validate,
	ctrl.createOne,
);

router.post(
	'/import-template',
	authorizePermission(['staff_licenses', 'update']),
	asyncHandler(async (req, res) =>
		sendWorkbook(res, staffLicenseImportService.templateWorkbook(), 'mau-cap-nhat-cchn.xlsx'),
	),
);

router.post(
	'/import-excel',
	authorizePermission(['staff_licenses', 'update']),
	uploadExcel.single('file'),
	asyncHandler(async (req, res) => {
		if (!req.file)
			return res.status(400).json({ success: false, message: 'Chưa chọn file Excel.' });
		const dry_run = formFlag(req.body.dry_run);
		// expected: JSON mảng mã thay đổi (rows[].changes[].token) đã thấy lúc xem trước
		let expected;
		if (!dry_run && req.body.expected !== undefined) {
			try {
				expected = JSON.parse(req.body.expected);
			} catch {
				expected = null;
			}
			if (!Array.isArray(expected) || !expected.every((t) => typeof t === 'string'))
				return res
					.status(400)
					.json({ success: false, message: 'Danh sách thay đổi đã xem trước không hợp lệ.' });
		}
		return success(
			res,
			await staffLicenseImportService.importExcel(
				{ buffer: req.file.buffer, dry_run, expected, mark_mentor: formFlag(req.body.mark_mentor) },
				req.user.id,
			),
		);
	}),
);

router.put('/:id', authorizePermission(['staff_licenses', 'update']), ctrl.updateOne);

router.delete('/:id', authorizePermission(['staff_licenses', 'delete']), ctrl.removeOne);

module.exports = router;
