const multer = require('multer');
const path = require('path');
const { secureUpload } = require('./secureUpload');
const { httpError } = require('../utils/httpError');

// Upload đọc file vào bộ nhớ (không ghi đĩa qua multer) — service tự đọc / tự lưu.
// Mọi biến thể đều qua secureUpload (kiểm nội dung khớp đuôi + quét virus).
//   quota: false — file không được lưu lại nên không tính hạn mức upload/ngày.
const memoryUpload = ({ extensions, maxSizeMB, maxFiles, message, quota = true }) =>
	secureUpload(
		multer({
			storage: multer.memoryStorage(),
			limits: { fileSize: maxSizeMB * 1024 * 1024, files: maxFiles },
			fileFilter: (_req, file, cb) => {
				if (!extensions.includes(path.extname(file.originalname).toLowerCase())) {
					return cb(httpError(400, message(file)));
				}
				cb(null, true);
			},
		}),
		{ quota },
	);

// File Excel để import — dùng chung cho các route /import-excel. Chỉ nhận .xlsx
// (exceljs không đọc .xls cũ). Không lưu lại nên không tính hạn mức.
const uploadExcel = memoryUpload({
	extensions: ['.xlsx'],
	maxSizeMB: 10,
	maxFiles: 1,
	message: () => 'Chỉ nhận file Excel .xlsx',
	quota: false,
});

// 1 file PDF để xử lý (mẫu giấy chứng nhận CME, ký số) — không lưu nguyên file gốc nên
// không tính hạn mức. Mẫu xuất từ phần mềm thiết kế có thể nặng vài chục MB (ảnh nền
// độ phân giải cao, bản .ai nhúng kèm).
const uploadPdf = memoryUpload({
	extensions: ['.pdf'],
	maxSizeMB: 60,
	maxFiles: 1,
	message: () => 'Chỉ nhận file PDF',
	quota: false,
});

// Nhiều file PDF (hồ sơ trình ký: tối đa 20 văn bản / lần, mỗi file ≤ 20 MB) — service tự
// lưu bản đã kiểm vào uploads/sign-requests/<id>/, nên CÓ tính hạn mức upload/ngày.
const uploadPdfs = memoryUpload({
	extensions: ['.pdf'],
	maxSizeMB: 20,
	maxFiles: 20,
	message: (file) => `Chỉ nhận file PDF: ${file.originalname}`,
});

module.exports = { uploadExcel, uploadPdf, uploadPdfs };
