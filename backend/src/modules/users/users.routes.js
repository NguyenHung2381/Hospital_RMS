const router = require('express').Router();
const { body } = require('express-validator');
const ctrl = require('./userController');
const { authenticate, authorizePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/errorHandler');
const { passwordRule } = require('../../utils/passwordPolicy');
const { formConfigGuard } = require('../forms/formConfigGuard');

// Mã nhân viên là cột INTEGER: chỉ nhận chữ số (bỏ trống = không có mã). Trước đây
// parseInt('BV001234') = NaN rơi xuống CSDL ⇒ 500 "invalid input syntax for type integer".
const staffNumberRule = body('staff_number')
	.optional({ values: 'null' })
	.custom((v) => v === '' || /^\d{1,9}$/.test(String(v).trim()))
	.withMessage('Mã nhân viên chỉ gồm chữ số (tối đa 9 chữ số)');

// Mã vai trò (roles.id, VARCHAR(6)): chuỗi quá dài trước đây rơi xuống CSDL ⇒ 500
// "value too long for type character varying(6)". null = không đổi / bỏ vai trò như cũ.
const roleIdRule = body('role_id')
	.optional({ values: 'null' })
	.isString()
	.withMessage('Vai trò không hợp lệ')
	.bail()
	.isLength({ max: 6 })
	.withMessage('Vai trò không hợp lệ');

router.use(authenticate);

router.get('/me', ctrl.getMe);

// Hồ sơ cá nhân: đổi họ tên và/hoặc trường tùy chỉnh (Cấu hình form 'user_profile')
router.patch(
	'/me',
	[body('full_name').optional().isString().trim().notEmpty().isLength({ max: 200 })],
	validate,
	formConfigGuard('user_profile', { variant: 'profile', mode: 'update' }),
	ctrl.updateMe,
);

router.get('/', authorizePermission(['users', 'read']), ctrl.getAll);

router.get('/search', ctrl.searchMembers);

router.post('/export-excel', authorizePermission(['users', 'read']), ctrl.exportExcel);

router.get('/:id', ctrl.getById);

router.post(
	'/',
	authorizePermission(['users', 'create']),
	[
		body('username').notEmpty(),
		// Bỏ trống ⇒ mật khẩu = tên đăng nhập, trả trong temporary_password (userService.create)
		body('password').optional({ values: 'falsy' }).custom(passwordRule('username')),
		body('full_name').notEmpty(),
		staffNumberRule,
		roleIdRule,
	],
	validate,
	ctrl.createOne,
);

router.put(
	'/:id',
	authorizePermission(['users', 'update']),
	[body('full_name').optional().notEmpty(), staffNumberRule, roleIdRule],
	validate,
	ctrl.updateOne,
);

router.delete('/:id', authorizePermission(['users', 'delete']), ctrl.removeOne);

router.post(
	'/:id/reset-password',
	authorizePermission(['users', 'update']),
	// Bỏ trống new_password ⇒ mật khẩu = tên đăng nhập (userService.resetPassword,
	// trả trong temporary_password). Dù đặt tay hay tự sinh, người dùng phải đổi ở lần đăng nhập tới và mật khẩu tạm chỉ dùng được
	// trong TEMP_PASSWORD_TTL_DAYS ngày (permissions/tempPasswordPolicy.js).
	[body('new_password').optional({ values: 'falsy' }).custom(passwordRule())],
	validate,
	ctrl.resetPassword,
);

module.exports = router;
