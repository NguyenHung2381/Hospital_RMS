const fileService = require('./fileService');
const topicPolicy = require('./topicPolicy');
const { success, created } = require('../../utils/response');
const { assertTopicActionWindow } = require('./deadlineGuard');
const { isDeadlineBound } = require('../../permissions/authz');
const { asyncHandler } = require('../../utils/asyncHandler');
const { removeUploadedFile } = require('../../utils/uploadPaths');

// Middleware: chỉ áp dụng với vai trò phạm vi "own" (đơn vị/superuser không bị chặn theo mốc)
const checkUploadWindow = asyncHandler(async (req, res, next) => {
	if (!isDeadlineBound(req.user)) return next();
	await assertTopicActionWindow(req.params.topic_id, req.user.id, 'add-files');
	next();
});

// Middleware xóa file: chỉ cho phép trong cửa sổ "Sửa" hoặc "Bổ sung" (có mục Tài liệu).
// Mọi vai trò: file phải thuộc đề tài trong phạm vi của người xóa (chống IDOR —
// trước đây phạm vi khoa xóa được file của đề tài khoa khác theo file_id).
// Xóa tài liệu là SỬA nội dung đề tài ⇒ xét phạm vi hiệu lực của topics:update, không phải
// phạm vi xem (H080): vai trò xem 'all' nhưng sửa 'department' không xóa được file đề tài
// khoa khác. Vai trò mẫu có files:delete (admin, research_manager) đều sửa đề tài 'all'.
const checkDeleteWindow = asyncHandler(async (req, res, next) => {
	const topicId = await fileService.findTopicId(req.params.file_id);
	if (!topicId) return res.status(404).json({ success: false, message: 'Không tìm thấy file' });
	await topicPolicy.assertTopicInScope(topicId, req.user, 'update');
	if (!isDeadlineBound(req.user)) return next();
	await assertTopicActionWindow(topicId, req.user.id, 'delete-files');
	next();
});

const upload = asyncHandler(async (req, res) => {
	const { topic_id } = req.params;
	const { batch_note } = req.body;

	if (!req.files || req.files.length === 0) {
		return res.status(400).json({ success: false, message: 'Chưa có file nào được tải lên' });
	}
	if (fileService.isCouncilNote(batch_note)) {
		// multer đã ghi file xuống đĩa — dọn đi vì không lưu lượt tải này
		for (const f of req.files) removeUploadedFile(`/uploads/topics/${topic_id}/${f.filename}`);
		return res.status(400).json({
			success: false,
			message: 'Ghi chú này dành riêng cho file của hội đồng — vui lòng đặt ghi chú khác.',
		});
	}

	const files = req.files.map((f) => ({
		file_name: Buffer.from(f.originalname, 'latin1').toString('utf8'),
		file_url: `/uploads/topics/${topic_id}/${f.filename}`,
		file_size: f.size,
		mime_type: f.mimetype,
	}));

	const result = await fileService.uploadFiles(topic_id, files, batch_note, req.user.id);
	return created(res, result, 'Tải lên file thành công');
});

const getByTopic = asyncHandler(async (req, res) => {
	const result = await fileService.getByTopic(req.params.topic_id);
	return success(res, result);
});

const getBatches = asyncHandler(async (req, res) => {
	const batches = await fileService.getBatches(req.params.topic_id);
	return success(res, batches);
});

const deleteFile = asyncHandler(async (req, res) => {
	await fileService.deleteFile(req.params.file_id, req.user.id);
	return success(res, null, 'Xóa file thành công');
});

module.exports = {
	upload,
	getByTopic,
	getBatches,
	deleteFile,
	checkUploadWindow,
	checkDeleteWindow,
};
