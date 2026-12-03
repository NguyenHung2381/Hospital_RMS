// Cổng theo dõi Hội đồng Đạo đức — /api/v1/ethics (module RESEARCH, quyền ethics_council:*):
//   /decisions     Danh mục Quyết định Hội đồng
//   /certificates  Danh mục Giấy chứng nhận Hội đồng Đạo đức
// File đính kèm tải lên SAU khi bản ghi đã có (thư mục upload theo mã bản ghi — xem
// uploadTraining.js); chỉ nhận PDF / Word .docx / ảnh để mở xem được ngay trên trang.
const router = require('express').Router();
const { authenticate, authorizePermission } = require('../../middlewares/auth');
const { createTrainingUpload } = require('../../middlewares/uploadTraining');
const { success, created } = require('../../utils/response');
const { asyncHandler } = require('../../utils/asyncHandler');
const { notFound, badRequest } = require('../../utils/httpError');
const decisions = require('./ethicsDecisionService');
const certificates = require('./ethicsCertificateService');
const { ETHICS_FILE_EXTENSIONS } = require('./ethicsShared');

const can = (action) => authorizePermission(['ethics_council', action]);
const upload = (type) => createTrainingUpload(type, { extensions: ETHICS_FILE_EXTENSIONS });

// Kiểm tra bản ghi tồn tại TRƯỚC khi nhận file — không để file mồ côi trên đĩa.
const ensureExists = (service, msg) =>
	asyncHandler(async (req, _res, next) => {
		if (!(await service.exists(req.params.id))) throw notFound(msg);
		next();
	});

const requireFile = (req) => {
	if (!req.file) throw badRequest('Vui lòng chọn file đính kèm');
	return req.file;
};

router.use(authenticate);

// ─── Quyết định Hội đồng ───────────────────────────────────────────────────────
const decisionExists = ensureExists(decisions, 'Không tìm thấy quyết định');

router.get(
	'/decisions',
	can('read'),
	asyncHandler(async (req, res) => success(res, await decisions.getAll(req.query))),
);
router.get(
	'/decisions/:id',
	can('read'),
	asyncHandler(async (req, res) => {
		const item = await decisions.getById(req.params.id);
		if (!item) throw notFound('Không tìm thấy quyết định');
		return success(res, item);
	}),
);
router.post(
	'/decisions',
	can('create'),
	asyncHandler(async (req, res) => created(res, await decisions.create(req.body, req.user.id))),
);
router.put(
	'/decisions/:id',
	can('update'),
	asyncHandler(async (req, res) =>
		success(
			res,
			await decisions.update(req.params.id, req.body, req.user.id),
			'Cập nhật thành công',
		),
	),
);
router.delete(
	'/decisions/:id',
	can('delete'),
	asyncHandler(async (req, res) => {
		await decisions.remove(req.params.id, req.user.id);
		return success(res, null, 'Xóa thành công');
	}),
);
router.post(
	'/decisions/:id/file',
	can('update'),
	decisionExists,
	upload('ethics_decision').single('file'),
	asyncHandler(async (req, res) =>
		success(res, await decisions.setFile(req.params.id, requireFile(req), req.user.id)),
	),
);
router.delete(
	'/decisions/:id/file',
	can('update'),
	asyncHandler(async (req, res) =>
		success(res, await decisions.clearFile(req.params.id, req.user.id)),
	),
);

// ─── Giấy chứng nhận ───────────────────────────────────────────────────────────
const certificateExists = ensureExists(certificates, 'Không tìm thấy giấy chứng nhận');

router.get(
	'/certificates',
	can('read'),
	asyncHandler(async (req, res) => success(res, await certificates.getAll(req.query))),
);
// Gợi ý đề tài để liên kết giấy chứng nhận (chỉ mã + tên)
router.get(
	'/topic-options',
	can('read'),
	asyncHandler(async (req, res) =>
		success(res, await certificates.topicOptions(String(req.query.search ?? ''))),
	),
);
router.get(
	'/certificates/:id',
	can('read'),
	asyncHandler(async (req, res) => {
		const item = await certificates.getById(req.params.id);
		if (!item) throw notFound('Không tìm thấy giấy chứng nhận');
		return success(res, item);
	}),
);
router.post(
	'/certificates',
	can('create'),
	asyncHandler(async (req, res) => created(res, await certificates.create(req.body, req.user.id))),
);
router.put(
	'/certificates/:id',
	can('update'),
	asyncHandler(async (req, res) =>
		success(
			res,
			await certificates.update(req.params.id, req.body, req.user.id),
			'Cập nhật thành công',
		),
	),
);
router.delete(
	'/certificates/:id',
	can('delete'),
	asyncHandler(async (req, res) => {
		await certificates.remove(req.params.id, req.user.id);
		return success(res, null, 'Xóa thành công');
	}),
);
/** @type {Array<['minutes' | 'certificate', string, string]>} */
const CERT_FILE_ROUTES = [
	['minutes', 'minutes-file', 'ethics_minutes'],
	['certificate', 'certificate-file', 'ethics_certificate'],
];
for (const [kind, path, type] of CERT_FILE_ROUTES) {
	router.post(
		`/certificates/:id/${path}`,
		can('update'),
		certificateExists,
		upload(type).single('file'),
		asyncHandler(async (req, res) =>
			success(res, await certificates.setFile(req.params.id, kind, requireFile(req), req.user.id)),
		),
	);
	router.delete(
		`/certificates/:id/${path}`,
		can('update'),
		asyncHandler(async (req, res) =>
			success(res, await certificates.clearFile(req.params.id, kind, req.user.id)),
		),
	);
}

module.exports = router;
