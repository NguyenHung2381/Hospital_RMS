// Handler thực hành GPHN của khóa học: vòng thực hành, sổ thực hành (nhập / xuất Excel), giấy tờ.
// Route ở courses.routes.js (qua courseController, export lại).
const enrollmentRotationService = require('./enrollmentRotationService');
const practiceDocumentService = require('./practiceDocumentService');
const practiceBookImportService = require('./practiceBookImportService');
const practiceBookExportService = require('./practiceBookExportService');
const practiceAutoService = require('./practiceAutoService');
const practiceCompletionService = require('./practiceCompletionService');
const signingService = require('../../signing/signingService');
const coursePolicy = require('./coursePolicy');
const { success, sendWorkbook } = require('../../../utils/response');
const { hasPermission } = require('../../../permissions/authz');
const { asyncHandler } = require('../../../utils/asyncHandler');

// ─── Vòng thực hành GPHN ─────────────────────────────────────────────────
const listRotations = asyncHandler(async (req, res) => {
	return success(res, await enrollmentRotationService.list(req.params.enrollmentId));
});

// Gợi ý người hướng dẫn cho 1 vòng: kèm số học viên đang kèm cùng lúc + lý do không chọn được
const rotationMentorOptions = asyncHandler(async (req, res) => {
	return success(
		res,
		await enrollmentRotationService.mentorOptions(req.params.rotationId, {
			search: typeof req.query.search === 'string' ? req.query.search.slice(0, 100) : '',
		}),
	);
});

// Tự động: sinh vòng + xếp lịch so le + khoa / NHD ít người nhất + điền hồ sơ
const autoArrangeRotations = asyncHandler(async (req, res) => {
	await practiceAutoService.arrange(
		req.params.enrollmentId,
		{
			startDate: req.body?.start_date || null,
			replace: req.body?.replace === true,
			firstLessonId: req.body?.first_lesson_id || null,
			carryOver: req.body?.carry_over === true,
		},
		req.user.id,
	);
	return success(
		res,
		await enrollmentRotationService.list(req.params.enrollmentId),
		'Đã tự xếp vòng thực hành',
	);
});

const autoArrangeCourse = asyncHandler(async (req, res) => {
	return success(res, await practiceAutoService.arrangeCourse(req.params.id, req.user.id));
});

// Học xong một phần các vòng rồi nghỉ: bỏ vòng chưa học, chốt hồ sơ "Hoàn thành"
const completeEarly = asyncHandler(async (req, res) =>
	success(
		res,
		await practiceCompletionService.completeEarly(req.params.enrollmentId, req.user.id),
		'Đã hoàn thành hồ sơ',
	),
);

const scheduleRotations = asyncHandler(async (req, res) => {
	const out = await enrollmentRotationService.schedule(
		req.params.enrollmentId,
		req.body.start_date,
		req.user.id,
	);
	return success(res, out, 'Đã xếp lịch các vòng');
});

const addRotationSegment = asyncHandler(async (req, res) => {
	const added = await enrollmentRotationService.addSegment(
		req.params.enrollmentId,
		req.body.lesson_id,
		req.user.id,
	);
	return success(res, null, added === 'segment' ? 'Đã thêm khoa cho vòng' : 'Đã thêm vòng');
});

const updateRotation = asyncHandler(async (req, res) => {
	await enrollmentRotationService.update(req.params.rotationId, req.body, req.user.id);
	return success(res, null, 'Đã cập nhật vòng');
});

const refreshRotationMentor = asyncHandler(async (req, res) => {
	await enrollmentRotationService.refreshMentor(req.params.rotationId, req.user.id);
	return success(res, null, 'Đã cập nhật thông tin người hướng dẫn');
});

const retakeRotation = asyncHandler(async (req, res) => {
	await enrollmentRotationService.retake(req.params.rotationId, req.user.id);
	return success(res, null, 'Đã thêm lượt học lại vòng');
});

const moveRotation = asyncHandler(async (req, res) => {
	await enrollmentRotationService.move(
		req.params.rotationId,
		req.body.direction === 'up',
		req.user.id,
	);
	return success(res, null, 'Đã đổi thứ tự vòng');
});

// ─── Sổ thực hành GPHN (nhập / xuất Excel) ───────────────────────────────
const importPracticeBook = asyncHandler(async (req, res) => {
	if (!hasPermission(req.user, 'trainees', 'import')) {
		return res
			.status(403)
			.json({ success: false, message: 'Nhập sổ thực hành cần quyền nhập Excel học viên.' });
	}
	// Sổ khớp học viên / chủ ghi danh theo CCCD: kết quả (xem trước, số học viên mới / cập nhật,
	// dòng bị bỏ vì CCCD không khớp, ghi vào hồ sơ có sẵn) cho biết CCCD có tồn tại / thuộc ai ⇒
	// như xuất sổ, chỉ người được xem CCCD đầy đủ mới nhập được (không thành công cụ dò CCCD).
	if (!hasPermission(req.user, 'trainees', 'read_sensitive')) {
		return res.status(403).json({
			success: false,
			message:
				'Sổ thực hành khớp học viên theo số CCCD — cần quyền xem dữ liệu nhạy cảm của học viên.',
		});
	}
	if (!req.file) return res.status(400).json({ success: false, message: 'Chưa chọn file Excel.' });
	// Route đã gắn courseScoped('update'); kiểm lại để controller vẫn an toàn nếu bị gắn route khác
	await coursePolicy.assertCourseInScope(req.params.id, req.user, 'update');
	const out = await practiceBookImportService.importBook(
		req.params.id,
		{
			buffer: req.file.buffer,
			dry_run: req.body.dry_run === '1' || req.body.dry_run === 'true',
			// Như "Thêm học viên" / nhập danh sách học viên: ghi danh mới chỉ được duyệt luôn khi
			// người nhập có quyền duyệt, không thì chờ duyệt.
			approve: hasPermission(req.user, 'courses', 'approve'),
		},
		req.user.id,
	);
	return success(res, out);
});

const practiceBookTemplate = asyncHandler(async (req, res) =>
	sendWorkbook(
		res,
		await practiceBookImportService.templateWorkbook(),
		'mau-nhap-hoc-vien-thuc-hanh-gphn.xlsx',
	),
);

const exportPracticeBook = asyncHandler(async (req, res) => {
	if (!hasPermission(req.user, 'trainees', 'read_sensitive')) {
		return res.status(403).json({
			success: false,
			message:
				'Sổ thực hành có số CCCD của học viên — cần quyền xem dữ liệu nhạy cảm của học viên.',
		});
	}
	const out = await practiceBookExportService.exportBook(req.params.id);
	res.setHeader(
		'Content-Type',
		'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
	);
	res.setHeader(
		'Content-Disposition',
		`attachment; filename*=UTF-8''${encodeURIComponent(`so-thuc-hanh_${out.courseName}.xlsx`)}`,
	);
	return res.end(Buffer.from(out.buffer));
});

// ─── Giấy tờ thực hành ───────────────────────────────────────────────────
const listPracticeDocuments = asyncHandler(async (req, res) => {
	return success(res, await practiceDocumentService.describe(req.params.enrollmentId));
});

const downloadPracticeDocument = asyncHandler(async (req, res) => {
	if (!hasPermission(req.user, 'trainees', 'read_sensitive')) {
		return res.status(403).json({
			success: false,
			message: 'Giấy tờ có số CCCD của học viên — cần quyền xem dữ liệu nhạy cảm của học viên.',
		});
	}
	let out = await practiceDocumentService.generate(
		req.params.enrollmentId,
		req.body.type,
		req.body.rotation_id || null,
		req.body.rotation_ids || null,
	);
	// sign = true: ký bằng chứng thư cá nhân của người tải (signingService)
	if (signingService.wantsSign(req.body.sign)) {
		// Giấy tờ "mỗi vòng 1 tờ" tải cho mọi vòng là file .zip — ký từng tờ ở dòng vòng
		if (out.mime !== practiceDocumentService.DOCX_MIME) {
			return res.status(400).json({
				success: false,
				message: 'Gói nhiều tờ (.zip) không ký số được — tải và ký từng tờ ở dòng vòng.',
			});
		}
		out = await signingService.signDocxDownload(req.user, out, {
			docType: 'practice_document',
			docRef: `${req.params.enrollmentId}:${req.body.type}`,
		});
	}
	res.setHeader('Content-Type', out.mime);
	res.setHeader(
		'Content-Disposition',
		`attachment; filename*=UTF-8''${encodeURIComponent(out.fileName)}`,
	);
	res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
	return res.end(out.buffer);
});

const removeRotation = asyncHandler(async (req, res) => {
	await enrollmentRotationService.remove(req.params.rotationId);
	return success(res, null, 'Đã xóa vòng');
});

module.exports = {
	listRotations,
	rotationMentorOptions,
	autoArrangeRotations,
	autoArrangeCourse,
	scheduleRotations,
	completeEarly,
	addRotationSegment,
	updateRotation,
	refreshRotationMentor,
	retakeRotation,
	moveRotation,
	importPracticeBook,
	exportPracticeBook,
	practiceBookTemplate,
	listPracticeDocuments,
	downloadPracticeDocument,
	removeRotation,
};
