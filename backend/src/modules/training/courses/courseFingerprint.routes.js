// Tab "Vân tay" của khóa học: học viên đã / chưa đăng ký vân tay trên máy chấm công
// (courseFingerprintService). Gắn thẳng vào router của khóa học để router.param kiểm phạm vi
// khóa :id như các route khác. Chỉ đọc, không trả mẫu vân tay.
const { query } = require('express-validator');
const { authorizePermission } = require('../../../middlewares/auth');
const { validate } = require('../../../middlewares/errorHandler');
const { asyncHandler } = require('../../../utils/asyncHandler');
const { success } = require('../../../utils/response');
const service = require('../../attendanceDevices/courseFingerprintService');

/** @param {import('express').Router} router */
module.exports = (router) => {
	router.get(
		'/:id/fingerprints',
		authorizePermission(['courses', 'read']),
		[query('program_id').optional().isString().isLength({ min: 1, max: 20 })],
		validate,
		asyncHandler(async (req, res) =>
			success(
				res,
				await service.listForCourse(req.params.id, {
					programId: req.query.program_id ? String(req.query.program_id) : null,
				}),
			),
		),
	);
};
