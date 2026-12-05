// Sổ cấp giấy chứng nhận cập nhật kiến thức y khoa liên tục toàn viện (TT 32/2023 Điều 9 khoản 4)
// — gộp giấy khóa đào tạo, số CME hội nghị và giấy ghi nhận độc lập (cmeCertificateRegisterService).
const router = require('express').Router();
const { authenticate, authorizePermission } = require('../../middlewares/auth');
const { asyncHandler } = require('../../utils/asyncHandler');
const { success, sendWorkbook } = require('../../utils/response');
const svc = require('./cmeCertificateRegisterService');

router.use(authenticate);
const canRead = authorizePermission(['seminars', 'cme_manage']);

router.get(
	'/register',
	canRead,
	asyncHandler(async (req, res) => success(res, await svc.list(req.query))),
);
router.post(
	'/register/export',
	canRead,
	asyncHandler(async (req, res) => {
		const f = req.body ?? {};
		return sendWorkbook(
			res,
			await svc.workbook(f),
			`so-cap-giay-chung-nhan${Number(f.year) ? `-${Number(f.year)}` : ''}.xlsx`,
		);
	}),
);

module.exports = router;
