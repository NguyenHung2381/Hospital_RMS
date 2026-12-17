// Cài đặt form đăng ký khóa đào tạo công khai mà Phòng Đào tạo tự bật/tắt được ngay ở
// trang Khóa học (không cần quyền Cấu hình hệ thống). Lưu chung khóa của Cấu hình hệ thống
// (TRAINING_REGISTRATION_DOC_CHECK) nên hai nơi luôn hiển thị cùng một giá trị.
// Công tắc OTP xác minh email đã bỏ (2026-12) cùng bước xác minh email của form.
const systemSettingService = require('../../settings/systemSettingService');
const docCheckService = require('./docCheck/docCheckService');
const { tesseractAvailable } = require('./docCheck/docCheckAnalyzer');

/**
 * @returns {Promise<{ doc_check_enabled: boolean, doc_check_ocr: boolean }>}
 */
const get = async () => ({
	// Tự kiểm tra loại file hồ sơ (OCR / QR) — TRAINING_REGISTRATION_DOC_CHECK
	doc_check_enabled: await docCheckService.isEnabled(),
	// Máy chủ có Tesseract không — không có thì chỉ kiểm được PDF có chữ + mã QR (giao diện nhắc)
	doc_check_ocr: await tesseractAvailable(),
});

/**
 * @param {{ doc_check_enabled?: boolean }} patch
 * @param {string} actorId
 */
const update = async (patch, actorId) => {
	if (typeof patch.doc_check_enabled === 'boolean')
		await systemSettingService.update(
			'TRAINING_REGISTRATION_DOC_CHECK',
			String(patch.doc_check_enabled),
			actorId,
		);
	return get();
};

module.exports = { get, update };
