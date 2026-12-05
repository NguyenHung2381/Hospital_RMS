// Route điểm, giấy chứng nhận và tự cộng CME của khóa học — tách khỏi courses.routes.js
// cho gọn. Đăng ký THẲNG vào router của khóa học (không dùng sub-router) để router.param
// kiểm phạm vi khóa học cho :id / :enrollmentId / :gradeId / :certId vẫn áp dụng; gọi đúng
// vị trí cũ để giữ thứ tự route.
const { body } = require('express-validator');
const ctrl = require('./courseController');
const cmeCtrl = require('./courseCmeController');
const printCtrl = require('./certificatePrintController');
const { authorizePermission } = require('../../../middlewares/auth');
const { courseScoped } = require('./coursePolicy');
const { validate } = require('../../../middlewares/errorHandler');
const { requireFeature } = require('../../../middlewares/moduleGuard');

/** @param {import('express').Router} router */
module.exports = (router) => {
	// ─── Grades ─────────────────────────────────────────────────────────────────
	router.get('/:id/grades', authorizePermission(['courses', 'read']), ctrl.listGrades);
	// Bảng điểm Lý thuyết + Thực hành: nhập cả bảng 1 lần, khóa điểm, thi lại (gradebookService).
	// Mở khóa cần quyền riêng grades:unlock; GV nhập phần mình ở /me/teaching (me.routes.js).
	router.get('/:id/gradebook', authorizePermission(['courses', 'read']), ctrl.getGradebook);
	router.put(
		'/:id/grades/bulk',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		[body('rows').isArray({ min: 1, max: 2000 }).withMessage('Danh sách điểm không hợp lệ')],
		validate,
		ctrl.saveGradesBulk,
	);
	router.post(
		'/:id/grades/lock',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		ctrl.lockGrades,
	);
	router.post('/:id/grades/unlock', authorizePermission(['grades', 'unlock']), ctrl.unlockGrades);
	router.post(
		'/enrollments/:enrollmentId/grades/retake',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		[body('part').isIn(['theory', 'practice']).withMessage('Phần thi không hợp lệ')],
		validate,
		ctrl.retakeGrade,
	);
	router.get(
		'/enrollments/:enrollmentId/grades/history',
		authorizePermission(['courses', 'read']),
		ctrl.gradeHistory,
	);
	router.delete(
		'/grades/:gradeId',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		ctrl.removeGrade,
	);

	// ─── Certificates ───────────────────────────────────────────────────────────
	router.get('/:id/certificates', authorizePermission(['courses', 'read']), ctrl.listCertificates);
	router.post(
		'/certificates',
		authorizePermission(['courses', 'approve']),
		[body('enrollment_id').notEmpty().withMessage('Thiếu enrollment_id')],
		validate,
		ctrl.issueCertificate,
	);
	router.delete(
		'/certificates/:certId',
		authorizePermission(['courses', 'approve']),
		courseScoped('approve'),
		ctrl.removeCertificate,
	);
	router.post(
		'/:id/certificates/bulk',
		authorizePermission(['courses', 'approve']),
		courseScoped('approve'),
		[
			body('expiry_date')
				.optional({ values: 'falsy' })
				.isISO8601()
				.withMessage('Ngày không hợp lệ'),
		],
		validate,
		ctrl.issueCertificatesBulk,
	);
	router.patch(
		'/certificates/:certId/revoke',
		authorizePermission(['courses', 'approve']),
		courseScoped('approve'),
		ctrl.revokeCertificate,
	);
	// In giấy theo mẫu Phụ lục II TT 32/2023 (certificatePrintService) — PDF 1 giấy / ZIP cả khóa
	router.post(
		'/:id/certificates/print',
		requireFeature('TT32'),
		authorizePermission(['courses', 'approve']),
		courseScoped('approve'),
		[body('ids').optional().isArray({ max: 2000 }).withMessage('Danh sách giấy không hợp lệ')],
		validate,
		printCtrl.printCourse,
	);
	// Gói hồ sơ lưu trữ của khóa (TT 32/2023 Điều 9 khoản 4): Excel mục lục + giấy chứng nhận PDF
	router.post(
		'/:id/dossier/export',
		requireFeature('TT32'),
		// Có điện thoại / email học viên ⇒ cùng quyền in giấy chứng nhận
		authorizePermission(['courses', 'approve']),
		courseScoped('approve'),
		printCtrl.exportDossier,
	);
	router.post(
		'/certificates/:certId/print',
		requireFeature('TT32'),
		authorizePermission(['courses', 'approve']),
		courseScoped('approve'),
		printCtrl.printOne,
	);
	// Tự cộng CME (courseCmeService): ghi lại cho học viên đã có giấy + giảng viên khi điểm đã khóa.
	router.post(
		'/:id/cme-sync',
		authorizePermission(['courses', 'approve']),
		courseScoped('approve'),
		cmeCtrl.sync,
	);
};
