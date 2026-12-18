// Form đăng ký theo loại khóa: đợt thực hành GPHN dùng form 'practice_registration' (bộ trường
// riêng), khóa ĐTLT dùng 'course_registration'. Middleware đặt req.courseKind trước
// formConfigGuard để guard kiểm đúng trường bắt buộc của form đó. Loại khóa lấy từ CSDL (khóa
// học / đơn đã gửi), không tin trình duyệt — gửi form ĐTLT vào đợt GPHN cũng bị kiểm theo GPHN.
const courseService = require('../training/courses/courseService');
const courseRegistrationService = require('../training/registration/courseRegistrationService');
const { courseKindOf } = require('../training/courses/courseKind');

const FORM_KEYS = { gphn: 'practice_registration', cme: 'course_registration' };

/** Khóa form (Cấu hình form) của loại khóa học */
const formKeyOf = (courseKind) => FORM_KEYS[courseKind] ?? FORM_KEYS.cme;
/** formConfigGuard(registrationFormKey, ...) */
const registrationFormKey = (req) => formKeyOf(req.courseKind);

const wrap = (resolve) => async (req, _res, next) => {
	try {
		req.courseKind = await resolve(req);
		next();
	} catch (err) {
		next(err);
	}
};

// Đăng ký mới / đơn nháp: theo body.course_id (khóa không có ⇒ 'cme', service báo lỗi khóa như cũ)
const kindFromCourse = wrap(async (req) => {
	const id = req.body?.course_id;
	return courseKindOf(typeof id === 'string' && id ? await courseService.getById(id) : null);
});

// Sửa bản khai: theo khóa của đơn đã gửi (mã sai ⇒ 'cme', controller báo không tìm thấy như cũ)
const kindFromCode = wrap(
	async (req) => (await courseRegistrationService.getByCode(req.params.code))?.course_kind ?? 'cme',
);

module.exports = { formKeyOf, registrationFormKey, kindFromCourse, kindFromCode };
