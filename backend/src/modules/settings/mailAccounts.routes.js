const router = require('express').Router();
const { body, param } = require('express-validator');
const { authenticate, authorizePermission } = require('../../middlewares/auth');
const { validate } = require('../../middlewares/errorHandler');
const { success, error } = require('../../utils/response');
const { asyncHandler } = require('../../utils/asyncHandler');
const logger = require('../../config/logger');
const mailAccountService = require('../notifications/mailAccountService');
const mailService = require('../notifications/mailService');
const smtpPool = require('../notifications/smtpPool');
const systemSettingService = require('./systemSettingService');
const { TASKS, DEFAULT_TASK } = require('../notifications/mailTasks');

// Tài khoản gửi email (Cấu hình hệ thống → Email → Tài khoản phụ). Mount TRƯỚC router
// system-settings (router đó có /:key).
// Xem: quyền system_settings:manage. Thêm / sửa / xóa: chỉ superuser — cùng chính sách NV05
// với SMTP_USER (systemSettingService.SUPERUSER_KEYS): giao việc OTP cho một tài khoản Gmail
// mình nắm mật khẩu là đọc được mã OTP của mọi người trong thư mục Đã gửi.
router.use(authenticate, authorizePermission(['system_settings', 'manage']));

const SUPERUSER_ONLY_MSG =
	'Chỉ quản trị cấp cao nhất (superuser) được thêm, sửa, xóa tài khoản gửi email';
const superuserOnly = (req, res, next) =>
	req.user?.permissions?.has('system:manage') ? next() : error(res, SUPERUSER_ONLY_MSG, 403);

const idParam = param('id').isInt({ min: 1 });
const accountBody = [
	body('email').optional().isString().isLength({ max: 254 }),
	body('password').optional({ nullable: true }).isString().isLength({ max: 200 }),
	body('tasks').optional().isArray({ max: 50 }),
	body('tasks.*').optional().isString().isLength({ max: 40 }),
	body('daily_limit').optional({ nullable: true }),
	body('note').optional({ nullable: true }).isString().isLength({ max: 500 }),
	body('is_active').optional().isBoolean(),
	body('smtp_host').optional({ nullable: true }).isString().isLength({ max: 255 }),
	body('smtp_port').optional({ nullable: true }),
	body('smtp_secure').optional().isIn(['', 'ssl']),
];

// Tài khoản chính của cấu hình cũng được xoay vòng (làm các việc chưa giao riêng) khi bật
// nhiều tài khoản — trả nhãn hiển thị (Email người gửi, hoặc tên đăng nhập) + số đã gửi.
const mainStatus = async () => {
	const cfg = await systemSettingService.smtpConfig();
	if (!cfg.user || !cfg.pass) return null;
	const fromEmail = await systemSettingService.getValue('SMTP_FROM_EMAIL');
	return {
		label: fromEmail || cfg.user,
		host: cfg.host || null,
		status: await smtpPool.statusOf({ user: cfg.user, isMain: true, host: cfg.host }),
	};
};

// Kèm trạng thái gửi (đã gửi trong 24 giờ, đang tạm nghỉ) của từng tài khoản
const withStatus = async (a) => ({
	...a,
	status: await smtpPool.statusOf({ user: a.email, dailyLimit: a.daily_limit }),
});

router.get(
	'/',
	asyncHandler(async (req, res) => {
		const accounts = await Promise.all((await mailAccountService.list()).map(withStatus));
		return success(res, {
			accounts,
			tasks: TASKS,
			default_task: DEFAULT_TASK,
			default_daily_limit: smtpPool.DEFAULT_DAILY_LIMIT,
			// Trạng thái + số liệu của tài khoản chính (SMTP_USER của cấu hình) — dòng đầu bảng
			main: await mainStatus(),
		});
	}),
);

router.post(
	'/',
	superuserOnly,
	accountBody,
	validate,
	asyncHandler(async (req, res) => {
		const a = await mailAccountService.create(req.body, req.user.id);
		return success(res, await withStatus(a), `Đã thêm tài khoản gửi ${a.email}`, 201);
	}),
);

router.put(
	'/:id',
	superuserOnly,
	idParam,
	accountBody,
	validate,
	asyncHandler(async (req, res) => {
		const { account, passwordChanged, emailBefore } = await mailAccountService.update(
			Number(req.params.id),
			req.body,
			req.user.id,
		);
		// Vừa sửa mật khẩu / bật lại ⇒ cho gửi lại ngay, không chờ hết thời gian tạm nghỉ
		if (passwordChanged || req.body.is_active === true) await smtpPool.clearRest(emailBefore);
		return success(res, await withStatus(account), 'Đã lưu tài khoản gửi');
	}),
);

router.delete(
	'/:id',
	superuserOnly,
	idParam,
	validate,
	asyncHandler(async (req, res) => {
		const a = await mailAccountService.remove(Number(req.params.id));
		return success(res, null, `Đã xóa tài khoản gửi ${a.email}`);
	}),
);

// Gửi thử qua 1 tài khoản (bỏ qua công tắc "Bật gửi email"). Báo lỗi theo loại chung như
// /system-settings/test-mail — không trả nguyên văn lỗi của máy chủ thư.
router.post('/:id/test', idParam, body('to').isEmail(), validate, async (req, res) => {
	try {
		await mailService.sendTestVia(Number(req.params.id), req.body.to);
		return success(res, null, `Đã gửi email thử tới ${req.body.to}`);
	} catch (err) {
		if (err?.status === 404) return error(res, err.message, 404);
		logger.warn(
			`[settings] Gửi thử qua tài khoản gửi #${req.params.id} thất bại (${err?.code || 'lỗi'}): ${String(err?.message).slice(0, 500)}`,
		);
		return error(
			res,
			`Gửi thử thất bại: ${mailService.mailTestFailure(err)}. Chi tiết xem log máy chủ.`,
			400,
		);
	}
});

module.exports = router;
