// Thông báo cơ sở cập nhật kiến thức y khoa liên tục — Phụ lục IV TT 32/2023 (cmeNoticeService).
// Gắn với chương trình đào tạo ⇒ dùng quyền training_programs.
const router = require('express').Router();
const { body } = require('express-validator');
const { authenticate, authorizePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/errorHandler');
const { createTrainingUpload } = require('../../middlewares/uploadTraining');
const { asyncHandler } = require('../../utils/asyncHandler');
const { success, created } = require('../../utils/response');
const svc = require('./cmeNoticeService');

const upload = createTrainingUpload('cme_notice');
router.use(authenticate);
const canRead = authorizePermission(['training_programs', 'read']);
const canEdit = authorizePermission(['training_programs', 'update']);

const rules = [
	body('notice_date').optional().isISO8601().withMessage('Ngày thông báo không hợp lệ'),
	body('sent_at').optional({ values: 'falsy' }).isISO8601().withMessage('Ngày gửi không hợp lệ'),
	body('recipients').optional().isIn(['moh', 'moh_doh']).withMessage('Nơi nhận không hợp lệ'),
	body('program_ids').optional().isArray({ max: 200 }),
];

router.get(
	'/',
	canRead,
	asyncHandler(async (req, res) => success(res, await svc.list())),
);
router.get(
	'/lecturer-suggestion',
	canRead,
	asyncHandler(async (req, res) => success(res, { text: await svc.lecturerSuggestion() })),
);
router.get(
	'/:id',
	canRead,
	asyncHandler(async (req, res) => success(res, await svc.getById(req.params.id))),
);
router.post(
	'/',
	canEdit,
	[body('notice_date').isISO8601().withMessage('Vui lòng nhập ngày thông báo'), ...rules],
	validate,
	asyncHandler(async (req, res) => created(res, await svc.create(req.body, req.user.id))),
);
router.put(
	'/:id',
	canEdit,
	rules,
	validate,
	asyncHandler(async (req, res) =>
		success(res, await svc.update(req.params.id, req.body, req.user.id)),
	),
);
router.delete(
	'/:id',
	canEdit,
	asyncHandler(async (req, res) => {
		await svc.remove(req.params.id, req.user.id);
		return success(res, null, 'Đã xóa thông báo');
	}),
);
router.post(
	'/:id/files/:kind',
	canEdit,
	upload.single('file'),
	asyncHandler(async (req, res) =>
		success(res, await svc.saveFile(req.params.id, req.params.kind, req.file, req.user.id)),
	),
);
// Bản PDF theo mẫu Phụ lục IV để trình ký (POST — tải qua postBlob)
router.post(
	'/:id/pdf',
	canRead,
	asyncHandler(async (req, res) => {
		const pdf = await svc.renderPdf(req.params.id);
		res.setHeader('Content-Type', 'application/pdf');
		res.setHeader(
			'Content-Disposition',
			`attachment; filename="thong-bao-co-so-cme-${req.params.id}.pdf"`,
		);
		res.end(pdf);
	}),
);

module.exports = router;
