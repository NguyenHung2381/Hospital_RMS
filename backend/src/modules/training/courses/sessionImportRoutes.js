// Nhập giảng viên giảng dạy theo buổi học / danh sách học viên từ Excel — tách khỏi courses.routes.js cho gọn.
// Đăng ký THẲNG vào router của khóa học để router.param kiểm phạm vi khóa cho :id.
// File mẫu điền sẵn các buổi (POST như các route xuất file khác); nhập = thêm / sửa
// buổi, không xóa buổi nào.
const ctrl = require('./sessionImportController');
const { uploadExcel } = require('../../../middlewares/uploadMemory');
const { authorizePermission } = require('../../../middlewares/auth');
const { courseScoped } = require('./coursePolicy');

/** @param {import('express').Router} router */
module.exports = (router) => {
	router.post(
		'/:id/sessions/lecturers/template',
		authorizePermission(['courses', 'read']),
		ctrl.sessionLecturerTemplate,
	);
	router.post(
		'/:id/sessions/lecturers/import',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		uploadExcel.single('file'),
		ctrl.importSessionLecturers,
	);
	// Nhập danh sách học viên (ghi danh) từ Excel — file mẫu trống + nhập (dry_run xem trước)
	router.post(
		'/:id/enrollments/import-template',
		authorizePermission(['courses', 'read']),
		ctrl.enrollmentImportTemplate,
	);
	router.post(
		'/:id/enrollments/import-excel',
		authorizePermission(['courses', 'update']),
		courseScoped('update'),
		uploadExcel.single('file'),
		ctrl.importEnrollments,
	);
};
