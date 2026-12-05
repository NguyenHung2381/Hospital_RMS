/**
 * programDossierController.js — hồ sơ chương trình theo Phụ lục III TT 32/2023 (programDossierService).
 */
const { asyncHandler } = require('../../../utils/asyncHandler');
const { success } = require('../../../utils/response');
const svc = require('./programDossierService');

const get = asyncHandler(async (req, res) => success(res, await svc.getDossier(req.params.id)));
const update = asyncHandler(async (req, res) =>
	success(res, await svc.updateDossier(req.params.id, req.body ?? {}, req.user.id), 'Đã lưu hồ sơ'),
);
const setCommittee = asyncHandler(async (req, res) =>
	success(
		res,
		await svc.setCommittee(req.params.id, req.params.committee, req.body?.members, req.user.id),
		'Đã lưu danh sách thành viên',
	),
);
const uploadFile = asyncHandler(async (req, res) =>
	success(
		res,
		await svc.saveFile(req.params.id, req.params.kind, req.file, req.user.id),
		'Đã tải tệp lên',
	),
);
const uploadReviewFile = asyncHandler(async (req, res) =>
	success(
		res,
		await svc.saveReviewFile(req.params.id, req.params.memberId, req.file, req.user.id),
		'Đã tải phiếu nhận xét',
	),
);
const setStatus = asyncHandler(async (req, res) =>
	success(
		res,
		await svc.setStatus(req.params.id, req.body?.status, req.user.id),
		'Đã đổi trạng thái',
	),
);
const setPublished = asyncHandler(async (req, res) => {
	const published = req.body?.published !== false;
	return success(
		res,
		await svc.setPublished(req.params.id, published, req.user.id),
		published ? 'Đã công khai chương trình' : 'Đã gỡ công khai',
	);
});

const setPublicDocuments = asyncHandler(async (req, res) =>
	success(
		res,
		await svc.setPublicDocuments(req.params.id, req.body?.ids),
		'Đã cập nhật tài liệu công khai',
	),
);

module.exports = {
	get,
	update,
	setCommittee,
	uploadFile,
	uploadReviewFile,
	setStatus,
	setPublished,
	setPublicDocuments,
};
