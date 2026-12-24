// Route vòng thực hành + giấy tờ thực hành GPHN — tách khỏi courses.routes.js cho gọn.
// Đăng ký THẲNG vào router của khóa học (không dùng sub-router) để router.param kiểm
// phạm vi khóa học cho :enrollmentId / :rotationId vẫn áp dụng; gọi đúng vị trí cũ để
// giữ thứ tự route.
const { body } = require('express-validator');
const ctrl = require('./practiceController');
const { authorizePermission } = require('../../../middlewares/auth');
const { courseScoped } = require('./coursePolicy');
const { validate } = require('../../../middlewares/errorHandler');
const { TYPES: DOCUMENT_TYPES } = require('./practiceDocumentService');

/** @param {import('express').Router} router */
module.exports = (router) => {
	// ─── Vòng thực hành GPHN (khoa, ngày, người hướng dẫn từng vòng) ───────────
	router.get(
		'/enrollments/:enrollmentId/rotations',
		authorizePermission(['courses', 'read']),
		ctrl.listRotations,
	);
	router.post(
		'/enrollments/:enrollmentId/rotations/auto',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		[
			body('start_date')
				.optional({ nullable: true, checkFalsy: true })
				.isISO8601()
				.withMessage('Ngày không hợp lệ'),
			body(['replace', 'carry_over']).optional().isBoolean(),
		],
		validate,
		ctrl.autoArrangeRotations,
	);
	router.post(
		'/enrollments/:enrollmentId/complete-early',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		ctrl.completeEarly,
	);
	router.post(
		'/enrollments/:enrollmentId/rotations/schedule',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		[body('start_date').isISO8601().withMessage('Cần ngày bắt đầu')],
		validate,
		ctrl.scheduleRotations,
	);
	router.post(
		'/enrollments/:enrollmentId/rotations/segment',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		[body('lesson_id').notEmpty().withMessage('Thiếu lesson_id')],
		validate,
		ctrl.addRotationSegment,
	);
	router.put(
		'/rotations/:rotationId',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		[
			body(['start_date', 'end_date'])
				.optional({ nullable: true, checkFalsy: true })
				.isISO8601()
				.withMessage('Ngày không hợp lệ'),
			body('result').optional().isIn(['pending', 'pass', 'fail']),
		],
		validate,
		ctrl.updateRotation,
	);
	router.get(
		'/rotations/:rotationId/mentor-options',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		ctrl.rotationMentorOptions,
	);
	router.post(
		'/rotations/:rotationId/refresh-mentor',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		ctrl.refreshRotationMentor,
	);
	router.post(
		'/rotations/:rotationId/retake',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		ctrl.retakeRotation,
	);
	router.post(
		'/rotations/:rotationId/move',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		[body('direction').isIn(['up', 'down']).withMessage('Hướng không hợp lệ')],
		validate,
		ctrl.moveRotation,
	);
	// ─── Giấy tờ thực hành GPHN (Đơn đề nghị, Hợp đồng, Quyết định phân công NHD,
	//     Phiếu nhận xét, Giấy giới thiệu chuyển khoa) ─────────────────────────
	router.get(
		'/enrollments/:enrollmentId/documents',
		authorizePermission(['courses', 'read']),
		ctrl.listPracticeDocuments,
	);
	// POST vì frontend tải file qua apiClient.postBlob. Giấy tờ in CCCD ⇒ controller
	// còn đòi thêm quyền trainees:read_sensitive.
	router.post(
		'/enrollments/:enrollmentId/documents',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		[
			body('type').isIn(DOCUMENT_TYPES).withMessage('Loại giấy tờ không hợp lệ'),
			body('sign').optional().isBoolean(),
			// Các vòng đã chọn — ghép 1 file .docx (mỗi vòng 1 trang)
			body('rotation_ids').optional({ values: 'null' }).isArray({ min: 1, max: 50 }),
			body('rotation_ids.*').isString().isLength({ min: 1, max: 20 }),
		],
		validate,
		ctrl.downloadPracticeDocument,
	);
	router.delete(
		'/rotations/:rotationId',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		ctrl.removeRotation,
	);
};
