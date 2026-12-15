// Người hướng dẫn thực hành (tab NHD ở màn Giảng viên) — /practice-mentors.
// Cùng nhóm quyền "Giảng viên" (lecturers:*): 2 tab của 1 màn, cùng người quản lý.
const router = require('express').Router();
const { body } = require('express-validator');
const service = require('./practiceMentorService');
const importService = require('./practiceMentorImportService');
const { authenticate, authorizePermission } = require('../../../middlewares/auth');
const { validate } = require('../../../middlewares/errorHandler');
const { uploadExcel } = require('../../../middlewares/uploadMemory');
const { success, created, notFound } = require('../../../utils/response');
const { asyncHandler } = require('../../../utils/asyncHandler');
const { formFlag } = require('../../../utils/formFlag');

router.use(authenticate);

router.get(
	'/',
	authorizePermission(['lecturers', 'read']),
	asyncHandler(async (req, res) => success(res, await service.getAll(req.query))),
);

router.get(
	'/:userId',
	authorizePermission(['lecturers', 'read']),
	asyncHandler(async (req, res) => {
		const item = await service.getById(req.params.userId);
		return item ? success(res, item) : notFound(res);
	}),
);

// Nhập Phụ lục 1: dry_run=1 xem trước; remove_missing=1 bỏ NHD không có trong file
router.post(
	'/import-excel',
	authorizePermission(['lecturers', 'update']),
	uploadExcel.single('file'),
	asyncHandler(async (req, res) => {
		if (!req.file)
			return res.status(400).json({ success: false, message: 'Chưa chọn file Excel.' });
		return success(
			res,
			await importService.importExcel(
				{
					buffer: req.file.buffer,
					dry_run: formFlag(req.body.dry_run),
					remove_missing: formFlag(req.body.remove_missing),
				},
				req.user.id,
			),
		);
	}),
);

const optionalFields = [
	body('department_id').optional({ values: 'null' }).isString().isLength({ max: 20 }),
	body('note').optional({ values: 'null' }).isString().isLength({ max: 500 }),
];

router.post(
	'/',
	authorizePermission(['lecturers', 'create']),
	[body('user_id').isString().trim().notEmpty().withMessage('Chọn nhân sự'), ...optionalFields],
	validate,
	asyncHandler(async (req, res) => created(res, await service.create(req.body, req.user.id))),
);

router.put(
	'/:userId',
	authorizePermission(['lecturers', 'update']),
	optionalFields,
	validate,
	asyncHandler(async (req, res) => {
		const item = await service.update(req.params.userId, req.body, req.user.id);
		return item ? success(res, item, 'Cập nhật thành công') : notFound(res);
	}),
);

router.delete(
	'/:userId',
	authorizePermission(['lecturers', 'delete']),
	asyncHandler(async (req, res) => {
		await service.remove(req.params.userId, req.user.id);
		return success(res, null, 'Đã bỏ khỏi danh sách người hướng dẫn');
	}),
);

module.exports = router;
