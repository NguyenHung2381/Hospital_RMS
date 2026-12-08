// Cổng theo dõi Hội đồng Đạo đức — /api/v1/ethics (module RESEARCH, quyền ethics_council:*):
//   /decisions     Danh mục Quyết định Hội đồng
//   /invitations   Thư mời họp Hội đồng
//   /procedures    Quy trình Hội đồng Đạo đức
//   /certificates  Danh mục Giấy chứng nhận Hội đồng Đạo đức
// File đính kèm tải lên SAU khi bản ghi đã có (thư mục upload theo mã bản ghi — xem
// createTrainingUpload trong middlewares/upload.js); chỉ nhận PDF / Word .docx / ảnh để mở xem được ngay trên trang.
const router = require('express').Router();
const { authenticate, authorizePermission } = require('../../middlewares/auth');
const { createTrainingUpload } = require('../../middlewares/upload');
const { success, created } = require('../../utils/response');
const { asyncHandler } = require('../../utils/asyncHandler');
const { notFound, badRequest } = require('../../utils/httpError');
const decisions = require('./ethicsDecisionService');
const invitations = require('./ethicsInvitationService');
const procedures = require('./ethicsProcedureService');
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

// ─── Danh mục 1 file: Quyết định Hội đồng, Thư mời họp, Quy trình ───────────────
/** @type {Array<[string, any, string, string]>} */
const SINGLE_FILE_CATALOGS = [
	['decisions', decisions, 'ethics_decision', 'Không tìm thấy quyết định'],
	['invitations', invitations, 'ethics_invitation', 'Không tìm thấy thư mời họp'],
	['procedures', procedures, 'ethics_procedure', 'Không tìm thấy quy trình'],
];
for (const [path, service, fileType, notFoundMsg] of SINGLE_FILE_CATALOGS) {
	router.get(
		`/${path}`,
		can('read'),
		asyncHandler(async (req, res) => success(res, await service.getAll(req.query))),
	);
	router.get(
		`/${path}/:id`,
		can('read'),
		asyncHandler(async (req, res) => {
			const item = await service.getById(req.params.id);
			if (!item) throw notFound(notFoundMsg);
			return success(res, item);
		}),
	);
	router.post(
		`/${path}`,
		can('create'),
		asyncHandler(async (req, res) => created(res, await service.create(req.body, req.user.id))),
	);
	router.put(
		`/${path}/:id`,
		can('update'),
		asyncHandler(async (req, res) =>
			success(
				res,
				await service.update(req.params.id, req.body, req.user.id),
				'Cập nhật thành công',
			),
		),
	);
	router.delete(
		`/${path}/:id`,
		can('delete'),
		asyncHandler(async (req, res) => {
			await service.remove(req.params.id, req.user.id);
			return success(res, null, 'Xóa thành công');
		}),
	);
	router.post(
		`/${path}/:id/file`,
		can('update'),
		ensureExists(service, notFoundMsg),
		upload(fileType).single('file'),
		asyncHandler(async (req, res) =>
			success(res, await service.setFile(req.params.id, requireFile(req), req.user.id)),
		),
	);
	router.delete(
		`/${path}/:id/file`,
		can('update'),
		asyncHandler(async (req, res) =>
			success(res, await service.clearFile(req.params.id, req.user.id)),
		),
	);
}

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
/** @type {Array<['minutes' | 'certificate' | 'research', string, string]>} */
const CERT_FILE_ROUTES = [
	['minutes', 'minutes-file', 'ethics_minutes'],
	['certificate', 'certificate-file', 'ethics_certificate'],
	['research', 'research-file', 'ethics_research'],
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
