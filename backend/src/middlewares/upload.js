const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { isAllowedExtension } = require('../utils/fileTypeAllowlist');
const { secureUpload } = require('./secureUpload');
const uploadPolicy = require('../utils/uploadPolicy');
const { UPLOADS_ROOT, SAFE_ID, uniqueFilename } = require('../utils/uploadPaths');
const { badRequest } = require('../utils/httpError');

// Lỗi multer không có statusCode ⇒ errorHandler trả 500 — đổi sang 400 dễ hiểu.
const friendlyMulterError = (err, { maxSizeMB, maxFiles }) => {
	if (!(err instanceof multer.MulterError)) return err;
	if (err.code === 'LIMIT_FILE_SIZE') return badRequest(`Mỗi file tối đa ${maxSizeMB}MB`);
	if (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE') {
		return badRequest(
			maxFiles ? `Tối đa ${maxFiles} file đính kèm` : 'Số lượng file vượt quá giới hạn',
		);
	}
	return badRequest('File đính kèm không hợp lệ');
};

/**
 * multer cố định limits/fileFilter lúc khởi tạo ⇒ dựng instance mỗi request theo
 * cấu hình hệ thống hiện tại (systemSettingService cache 15s, không chạm DB mỗi lần).
 * build(policy, method) → { options: multer options, maxSizeMB, maxFiles? } — method là
 * 'single' | 'array' | 'fields'. mapError(err, built) đổi lỗi multer (mặc định friendlyMulterError).
 * Trả object có single/array/fields như multer để bọc bằng secureUpload.
 */
const dynamicMulter = (build, mapError = friendlyMulterError) => {
	const method =
		(name) =>
		(...args) =>
		async (req, res, next) => {
			if (!req.is('multipart/form-data')) return next(); // multer cũng bỏ qua — khỏi đọc cấu hình
			let built;
			try {
				built = build(await uploadPolicy.getPolicy(), name);
			} catch (err) {
				return next(err);
			}
			multer(built.options)[name](...args)(req, res, (err) => next(err && mapError(err, built)));
		};
	return { single: method('single'), array: method('array'), fields: method('fields') };
};

const extensionFilter = (allowed, allowMedia) => (_req, file, cb) => {
	if (!isAllowedExtension(file.originalname, { allowed, allowMedia })) {
		return cb(badRequest(`Định dạng file không được hỗ trợ. Chỉ nhận: ${allowed.join(', ')}`));
	}
	cb(null, true);
};

/**
 * Multer lưu đĩa vào UPLOADS_ROOT/<dirParts(id)>/, id lấy từ req.params[idParam].
 * secureUpload: kiểm tra nội dung + quét virus + hạn mức dung lượng/ngày.
 * Định dạng & dung lượng theo Cấu hình hệ thống (utils/uploadPolicy.js);
 * maxSizeMB ghi đè dung lượng (route video bài giảng), allowMedia cho thêm video/audio.
 */
/** extensions: thay danh sách đuôi của Cấu hình hệ thống cho riêng route này (vẫn phải nằm trong DOCUMENT_EXTENSIONS)
 * @param {{ idParam: string, dirParts: (id: string) => string[], maxSizeMB?: number, allowMedia?: boolean, extensions?: string[] }} opts */
const createDiskUpload = ({
	idParam,
	dirParts,
	maxSizeMB = undefined,
	allowMedia = false,
	extensions = undefined,
}) =>
	secureUpload(
		dynamicMulter((policy) => {
			const limitMB = maxSizeMB ?? policy.maxSizeMB;
			return {
				maxSizeMB: limitMB,
				options: {
					storage: multer.diskStorage({
						destination: (req, _file, cb) => {
							const id = req.params[idParam];
							// Express 5: param wildcard (*name) là string[] — id chỉ nhận chuỗi
							if (typeof id !== 'string' || !SAFE_ID.test(id))
								return cb(badRequest(`${idParam} không hợp lệ`), '');
							const dir = path.join(UPLOADS_ROOT, ...dirParts(id));
							fs.mkdirSync(dir, { recursive: true });
							cb(null, dir);
						},
						filename: (_req, file, cb) => cb(null, uniqueFilename(file.originalname)),
					}),
					limits: { fileSize: limitMB * 1024 * 1024 },
					fileFilter: extensionFilter(extensions ?? policy.extensions, allowMedia),
				},
			};
		}),
	);

// Hồ sơ đề tài (tài liệu, bản scan...)
const upload = createDiskUpload({
	idParam: 'topic_id',
	dirParts: (id) => ['topics', id],
});

// 1 middleware upload riêng cho mỗi loại thực thể đào tạo (trainee/course...) — lưu vào
// uploads/training/<entityType>/<id>/, tách hẳn khỏi file NCKH (uploads/topics/).
//
// options.maxSizeMB: ghi đè dung lượng của Cấu hình hệ thống (UPLOAD_MAX_MB).
// course_document/lesson_document dùng giới hạn lớn hơn để nhận video bài giảng
// — xem modules/training/courses/courses.routes.js, modules/training/programs/trainingPrograms.routes.js (TRAINING_MEDIA_MAX_MB).
// options.allowMedia: cho phép thêm đuôi video/audio (chỉ bật ở 2 route trên).
// options.extensions: danh sách đuôi riêng của route (vd chứng từ học phí: PDF + ảnh).
const createTrainingUpload = (entityType, options = {}) =>
	createDiskUpload({
		idParam: 'id',
		dirParts: (id) => ['training', entityType, id],
		maxSizeMB: options.maxSizeMB,
		allowMedia: options.allowMedia ?? false,
		extensions: options.extensions,
	});

module.exports = Object.assign(upload, {
	createDiskUpload,
	createTrainingUpload,
	dynamicMulter,
	extensionFilter,
});
