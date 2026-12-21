const trainingProgramService = require('./trainingProgramService');
const { createCustomFormCrud } = require('../customFormCrud');
const programCatalogImportService = require('./programCatalogImportService');
const { hasPermission } = require('../../../permissions/authz');
const lessonLecturerImportService = require('./programLessonLecturerImportService');
const { success, created, sendWorkbook } = require('../../../utils/response');
const formCustomValueService = require('../../forms/formCustomValueService');
const { asyncHandler } = require('../../../utils/asyncHandler');
const { formFlag } = require('../../../utils/formFlag');

const { getAll, getById, createOne, updateOne, removeOne } = createCustomFormCrud(
	'training_program',
	trainingProgramService,
	{ removeCustom: true },
);

const importCatalogTemplate = asyncHandler(async (req, res) =>
	sendWorkbook(
		res,
		await programCatalogImportService.templateWorkbook(),
		'mau-nhap-danh-muc-chuong-trinh.xlsx',
	),
);

const importCatalog = asyncHandler(async (req, res) => {
	if (!req.file) {
		return res.status(400).json({ success: false, message: 'Chưa chọn file Excel.' });
	}
	const out = await programCatalogImportService.importExcel(
		{
			buffer: req.file.buffer,
			dry_run: formFlag(req.body.dry_run),
			// Route chỉ yêu cầu quyền tạo; ghi đè chương trình/vòng đã có cần thêm quyền sửa.
			canUpdate: hasPermission(req.user, 'training_programs', 'update'),
		},
		req.user.id,
	);
	return success(res, out);
});

// ─── Giảng viên giảng dạy từng bài của chương trình (nhập Excel) ─────────────
const lessonLecturerTemplate = asyncHandler(async (req, res) => {
	const { workbook, fileName } = await lessonLecturerImportService.buildTemplate(req.params.id);
	return sendWorkbook(res, workbook, fileName);
});

const importLessonLecturers = asyncHandler(async (req, res) => {
	if (!req.file) {
		return res.status(400).json({ success: false, message: 'Chưa chọn file Excel.' });
	}
	const out = await lessonLecturerImportService.importExcel(
		{
			programId: req.params.id,
			buffer: req.file.buffer,
			dry_run: formFlag(req.body.dry_run),
			// Route chỉ yêu cầu quyền sửa chương trình; tạo giảng viên mới cần thêm quyền thêm giảng viên.
			canCreateLecturer: hasPermission(req.user, 'lecturers', 'create'),
		},
		req.user.id,
	);
	return success(res, out);
});

// ─── Bài học ─────────────────────────────────────────────────────────────
const listLessons = asyncHandler(async (req, res) => {
	return success(
		res,
		await formCustomValueService.attachResult(
			'lesson',
			await trainingProgramService.listLessons(req.params.id),
			'lesson_id',
		),
	);
});

// ?fields=lite: bản gọn cho ô chọn bài học (không kèm trường tùy chỉnh)
const listAllLessons = asyncHandler(async (req, res) => {
	if (req.query.fields === 'lite')
		return success(res, await trainingProgramService.listLessonOptions());
	return success(
		res,
		await formCustomValueService.attachResult(
			'lesson',
			await trainingProgramService.listAllLessons(),
		),
	);
});

const createLesson = asyncHandler(async (req, res) => {
	const item = await trainingProgramService.createLesson(req.body, req.user.id);
	await formCustomValueService.save('lesson', item.id, req.formCustom, req.user.id);
	return created(res, item);
});

const getLessonPrograms = asyncHandler(async (req, res) => {
	return success(res, await trainingProgramService.getLessonProgramIds(req.params.lessonId));
});

const setLessonPrograms = asyncHandler(async (req, res) => {
	const ids = await trainingProgramService.setLessonPrograms(
		req.params.lessonId,
		req.body.program_ids,
		req.user.id,
	);
	return success(res, ids, 'Đã cập nhật chương trình đào tạo cho bài học');
});

const linkLesson = asyncHandler(async (req, res) => {
	return created(
		res,
		await trainingProgramService.linkLesson(
			req.params.id,
			req.body.lesson_id,
			req.body.display_order,
			req.user.id,
		),
	);
});

const linkLessons = asyncHandler(async (req, res) => {
	return success(
		res,
		await trainingProgramService.linkLessons(req.params.id, req.body.lesson_ids, req.user.id),
		'Đã đính kèm bài học đã chọn',
	);
});

const reorderLessons = asyncHandler(async (req, res) => {
	return success(
		res,
		await trainingProgramService.reorderLessons(req.params.id, req.body.link_ids, req.user.id),
		'Đã cập nhật thứ tự bài học',
	);
});

const updateLessonLink = asyncHandler(async (req, res) => {
	await trainingProgramService.updateLessonLink(req.params.linkId, req.body, req.user.id);
	return success(res, null, 'Đã cập nhật thứ tự');
});

const unlinkLesson = asyncHandler(async (req, res) => {
	await trainingProgramService.unlinkLesson(req.params.linkId);
	return success(res, null, 'Đã gỡ bài học khỏi chương trình');
});

const updateLesson = asyncHandler(async (req, res) => {
	await trainingProgramService.updateLesson(req.params.lessonId, req.body, req.user.id);
	await formCustomValueService.save('lesson', req.params.lessonId, req.formCustom, req.user.id);
	return success(res, null, 'Cập nhật bài học thành công');
});

const removeLesson = asyncHandler(async (req, res) => {
	await trainingProgramService.removeLesson(req.params.lessonId);
	await formCustomValueService.remove('lesson', req.params.lessonId);
	return success(res, null, 'Đã xóa bài học');
});

// ─── Tài liệu của chương trình ──────────────────────────────────────────────
const listProgramDocuments = asyncHandler(async (req, res) => {
	return success(res, await trainingProgramService.listProgramDocuments(req.params.id));
});

const addProgramDocument = asyncHandler(async (req, res) => {
	const sourceType = req.body.source_type === 'link' ? 'link' : 'file';
	if (sourceType === 'file' && !req.file) {
		return res.status(400).json({ success: false, message: 'Vui lòng chọn file để tải lên' });
	}
	if (sourceType === 'link' && !req.body.external_url) {
		return res.status(400).json({ success: false, message: 'Vui lòng nhập đường dẫn tài liệu' });
	}
	return created(
		res,
		await trainingProgramService.addProgramDocument(req.params.id, req.body, req.file, req.user.id),
	);
});

const removeProgramDocument = asyncHandler(async (req, res) => {
	await trainingProgramService.removeProgramDocument(req.params.docId, req.user.id);
	return success(res, null, 'Đã xóa tài liệu');
});

const incrementProgramDocumentDownload = asyncHandler(async (req, res) => {
	return success(
		res,
		await trainingProgramService.incrementProgramDocumentDownload(req.params.docId),
	);
});

const listProgramResults = asyncHandler(async (req, res) => {
	return success(res, await trainingProgramService.listProgramResults(req.params.id, req.user));
});

module.exports = {
	getAll,
	getById,
	createOne,
	updateOne,
	removeOne,
	importCatalog,
	importCatalogTemplate,
	lessonLecturerTemplate,
	importLessonLecturers,
	listLessons,
	listAllLessons,
	createLesson,
	getLessonPrograms,
	setLessonPrograms,
	linkLesson,
	linkLessons,
	reorderLessons,
	updateLessonLink,
	unlinkLesson,
	updateLesson,
	removeLesson,
	listProgramDocuments,
	addProgramDocument,
	removeProgramDocument,
	incrementProgramDocumentDownload,
	listProgramResults,
};
