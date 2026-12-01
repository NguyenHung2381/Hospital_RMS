// Nội viện ở form đăng ký công khai: ô người đăng ký để trống mà hồ sơ nhân viên trong CSDL đã
// có thì máy chủ tự điền vào body TRƯỚC khi kiểm (validator + Cấu hình form). Form chỉ hỏi phần
// còn thiếu (staff-check trả known_fields — tên trường, không có giá trị).
const emailOtp = require('../training/registration/registrationEmailOtpService');
const registrationProfileService = require('./registrationProfileService');
const { findStaff, realEmail } = require('./publicCourseRegistrationService');

/**
 * Middleware cho đăng ký / đơn nháp nội viện: trường người đăng ký để trống mà hồ sơ trong CSDL
 * đã có thì điền vào body TRƯỚC khi kiểm (validator + Cấu hình form), để ô bắt buộc đã có trong
 * hồ sơ không bị báo thiếu. Không khớp nhân viên ⇒ để nguyên (service báo 404 như cũ).
 * @param {{ draft?: 'application' | 'proposal' | null }} [opts] giấy tờ nháp tải ngay: KHÔNG điền
 *   gì từ CSDL. File nháp trả thẳng cho người gọi, mà người gọi mới chỉ chứng minh biết họ tên +
 *   mã NV (không có OTP email) ⇒ điền từ hồ sơ là đưa dân tộc, quê quán, bằng cấp, năm sinh...
 *   của nhân viên cho bất kỳ ai. Nháp chỉ in đúng dữ liệu người đó vừa gõ (+ khoa / trình độ mà
 *   service tự lấy); ô form ẩn theo known_fields thì in trống để ghi tay.
 */
const fillFromStaffProfile =
	({ draft = null } = {}) =>
	async (req, _res, next) => {
		try {
			const b = req.body;
			if (draft) return next();
			if (!b || b.source !== 'internal') return next();
			const u = await findStaff(b.full_name, b.staff_number).catch((err) => {
				if (err?.statusCode === 404) return null;
				throw err;
			});
			if (!u) return next();
			const { profile } = await registrationProfileService.storedProfileOf(u);
			// Đã xác minh mã gửi tới email thật trong hồ sơ nhân sự ⇒ đúng chủ hồ sơ, được dùng cả
			// dữ liệu nhạy cảm (cùng điều kiện registerInternal kiểm lại khi ghi)
			const staffEmail = realEmail(u.email);
			let proven = false;
			if (staffEmail && (await emailOtp.isRequired())) {
				const proof = emailOtp.readToken(b.email_token);
				proven = proof?.sid === u.id && emailOtp.tokenMatchesEmail(proof, staffEmail);
			}
			registrationProfileService.fillMissing(b, profile, { sensitive: proven });
			return next();
		} catch (err) {
			return next(err);
		}
	};

module.exports = { fillFromStaffProfile };
