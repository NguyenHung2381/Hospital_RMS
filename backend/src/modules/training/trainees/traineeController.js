const traineeService = require('./traineeService');
const { createCustomFormCrud } = require('../customFormCrud');
const traineeListService = require('./traineeListService');
const traineeAccountService = require('./traineeAccountService');
const traineeRecordService = require('./traineeRecordService');
const traineeImportService = require('./traineeImportService');
const traineeMergeService = require('./traineeMergeService');
const traineeMergeUndoService = require('./traineeMergeUndoService');
const traineeProgressService = require('./traineeProgressService');
const docCheckService = require('../registration/docCheck/docCheckService');
const classSessionService = require('../courses/classSessionService');
const { success, created, sendWorkbook } = require('../../../utils/response');
const { asyncHandler } = require('../../../utils/asyncHandler');
const { formFlag } = require('../../../utils/formFlag');

// custom = trường tùy chỉnh (Cấu hình form 'trainee') — form sửa mở từ danh sách
const { getAll, getById, createOne, updateOne, removeOne } = createCustomFormCrud(
	'trainee',
	traineeService,
	{ scoped: true },
);

// Lựa chọn cho thanh lọc danh sách học viên (khóa/đợt, năm, hình thức học)
const getFilterOptions = asyncHandler(async (req, res) =>
	success(res, await traineeListService.getFilterOptions(req.query)),
);

const listEnrollments = asyncHandler(async (req, res) => {
	return success(res, await traineeService.listEnrollments(req.params.id));
});

const getProgress = asyncHandler(async (req, res) => {
	return success(res, await traineeProgressService.getProgress(req.params.id));
});

const listDocuments = asyncHandler(async (req, res) => {
	return success(res, await traineeService.listDocuments(req.params.id));
});

const addDocument = asyncHandler(async (req, res) => {
	if (!req.file) {
		return res.status(400).json({ success: false, message: 'Vui lòng chọn file để tải lên' });
	}
	return created(res, await traineeService.addDocument(req.params.id, req.file, req.user.id));
});

const removeDocument = asyncHandler(async (req, res) => {
	await traineeService.removeDocument(req.params.docId, req.user.id);
	return success(res, null, 'Đã xóa hồ sơ');
});

// Hồ sơ học viên đầy đủ (giai đoạn 3) — traineeRecordService
const getDocumentChecklist = asyncHandler(async (req, res) => {
	const checklist = await traineeRecordService.documentChecklist(req.params.id);
	// Kết quả tự kiểm chữ ký / loại giấy tờ (docCheck/) — chỉ màn cán bộ, học viên không thấy
	return success(res, await docCheckService.withTraineeDocumentChecks(req.params.id, checklist));
});

const reviewDocument = asyncHandler(async (req, res) => {
	await traineeRecordService.reviewDocument(
		req.params.docId,
		req.body.status,
		req.body.note,
		req.user.id,
	);
	return success(res, null, req.body.status === 'approved' ? 'Đã duyệt hồ sơ' : 'Đã từ chối hồ sơ');
});

const getAttendance = asyncHandler(async (req, res) => {
	return success(res, await traineeRecordService.attendance(req.params.id));
});

const getSchedule = asyncHandler(async (req, res) => {
	const { from, to } = req.query;
	return success(
		res,
		await classSessionService.listTraineeSessions({ from, to, traineeId: req.params.id }),
	);
});

const getGrades = asyncHandler(async (req, res) => {
	return success(res, await traineeRecordService.grades(req.params.id));
});

const grantAccounts = asyncHandler(async (req, res) => {
	const result = await traineeAccountService.grantAccounts(req.body.trainee_ids, req.user.id);
	return success(res, result);
});

const resetAccountPassword = asyncHandler(async (req, res) => {
	const data = await traineeAccountService.resetAccountPassword(req.params.id, req.user.id, req.ip);
	return success(res, data, 'Đã đặt lại mật khẩu');
});

const setAccountActive = asyncHandler(async (req, res) => {
	await traineeAccountService.setAccountActive(req.params.id, req.body.is_active, req.user.id);
	return success(res, null, req.body.is_active ? 'Đã mở khóa tài khoản' : 'Đã khóa tài khoản');
});

const importTemplate = asyncHandler(async (req, res) =>
	sendWorkbook(res, await traineeImportService.templateWorkbook(), 'mau-nhap-hoc-vien.xlsx'),
);

const importExcel = asyncHandler(async (req, res) => {
	if (!req.file) {
		return res.status(400).json({ success: false, message: 'Chưa chọn file Excel.' });
	}
	const out = await traineeImportService.importExcel(
		{
			buffer: req.file.buffer,
			dry_run: formFlag(req.body.dry_run),
			// Không có read_sensitive → file có CCCD bị từ chối (dò CCCD qua khớp hồ sơ, traineeImportService)
			sensitive: traineeListService.canReadSensitive(req.user),
		},
		req.user.id,
	);
	return success(res, out);
});

// Gộp học viên trùng (traineeMergeService)
const listDuplicates = asyncHandler(async (req, res) =>
	success(res, await traineeMergeService.listDuplicates(req.user)),
);
const dismissDuplicates = asyncHandler(async (req, res) =>
	success(res, await traineeMergeService.dismissDuplicates(req.body.trainee_ids, req.user.id)),
);
const previewMerge = asyncHandler(async (req, res) =>
	success(res, await traineeMergeService.preview(req.body.trainee_ids, req.user)),
);
const mergeTrainees = asyncHandler(async (req, res) =>
	success(res, await traineeMergeService.merge(req.body, req.user.id), 'Đã gộp học viên'),
);
// Lịch sử gộp + hoàn tác (traineeMergeUndoService). Express 5: req.query / params vẫn là chuỗi
const listMerges = asyncHandler(async (req, res) =>
	success(
		res,
		await traineeMergeUndoService.listMerges({
			trainee_id: req.query.trainee_id ? String(req.query.trainee_id) : undefined,
			limit: Number(req.query.limit) || undefined,
		}),
	),
);
const previewUndoMerge = asyncHandler(async (req, res) =>
	success(res, await traineeMergeUndoService.previewUndo(Number(req.params.id), req.user)),
);
const undoMerge = asyncHandler(async (req, res) =>
	success(
		res,
		await traineeMergeUndoService.undoMerge(
			Number(req.params.id),
			{ dismiss: req.body?.dismiss === true },
			req.user.id,
		),
		'Đã hoàn tác gộp học viên',
	),
);

module.exports = {
	getAll,
	listDuplicates,
	dismissDuplicates,
	previewMerge,
	mergeTrainees,
	listMerges,
	previewUndoMerge,
	undoMerge,
	getFilterOptions,
	getById,
	createOne,
	updateOne,
	removeOne,
	listEnrollments,
	getProgress,
	listDocuments,
	addDocument,
	removeDocument,
	grantAccounts,
	resetAccountPassword,
	setAccountActive,
	importExcel,
	importTemplate,
	getDocumentChecklist,
	reviewDocument,
	getAttendance,
	getSchedule,
	getGrades,
};
