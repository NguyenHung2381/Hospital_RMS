// Kiểm tra body thêm (POST) / sửa (PUT) người tham dự hội nghị — mỗi mảng đã kèm `validate`.
const { body } = require('express-validator');
const { validate } = require('../../middlewares/errorHandler');

// Liên hệ gửi giấy chứng nhận CME (đại biểu ngoại viện) — không bắt buộc; SĐT cùng mẫu với
// form đăng ký công khai (public.routes.js)
const contactRules = [
	body('phone')
		.optional({ values: 'falsy' })
		.trim()
		.matches(/^[0-9+ .-]{8,20}$/)
		.withMessage('Số điện thoại không hợp lệ'),
	body('cme_mailing_address')
		.optional({ values: 'falsy' })
		.isString()
		.trim()
		.isLength({ max: 255 })
		.withMessage('Địa chỉ nhận CME tối đa 255 ký tự'),
];

const add = [
	body('full_name').trim().notEmpty().withMessage('Họ tên không được để trống'),
	...contactRules,
	validate,
];
const update = [...contactRules, validate];

module.exports = { add, update };
