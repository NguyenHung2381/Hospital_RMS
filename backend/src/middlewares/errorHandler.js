const { validationResult } = require('express-validator');
const { error } = require('../utils/response');
const logger = require('../config/logger');
// Đường dẫn có thể chứa mã vé / token QR (cổng công khai) — không để lọt vào log lỗi
const { redactUrl } = require('../utils/logRedact');
const {
	isDbError,
	dbErrorCode,
	isUniqueViolation,
	isForeignKeyViolation,
	isCheckViolation,
	isValueTooLong,
	isCourseClosed,
	isCmeCertLocked,
	constraintName,
} = require('../utils/dbErrors');

const validate = (req, res, next) => {
	const errors = validationResult(req);
	if (!errors.isEmpty()) {
		return error(res, 'Dữ liệu đầu vào không hợp lệ', 400, errors.array());
	}
	next();
};

const isProd = process.env.NODE_ENV === 'production';

// Thông báo riêng cho ràng buộc CHECK người dùng có thể chạm tới qua dữ liệu nhập
// (tên ràng buộc chữ thường — xem database/baseline/02_constraints_indexes.sql).
// Ràng buộc khác dùng thông báo chung.
const CHECK_MESSAGES = Object.freeze({
	chk_rr_dates: 'Ngày kết thúc đợt phải sau hoặc bằng ngày bắt đầu',
	chk_rd_dates: 'Ngày bắt đầu mốc thời gian phải trước hoặc bằng hạn chót',
	chk_enrrot_dates: 'Ngày kết thúc luân khoa phải sau hoặc bằng ngày bắt đầu',
	ck_attendance_leave_requests_dates: 'Ngày kết thúc nghỉ phải sau hoặc bằng ngày bắt đầu',
	chk_grades_part_scores: 'Điểm phải nằm trong khoảng 0–10',
	chk_topics_acceptance_score: 'Điểm nghiệm thu phải nằm trong khoảng 0–100',
	chk_lecass_hours: 'Số giờ giảng không được âm',
	chk_venues_capacity: 'Sức chứa phải lớn hơn 0',
	chk_trnplanitem_quarter: 'Quý phải từ 1 đến 4',
	chk_courses_closed_completed:
		'Khóa học đã chốt sổ — mở lại sổ trước khi hủy khóa hoặc đổi ngày kết thúc',
});

const errorHandler = (err, req, res, next) => {
	// Lỗi từ CSDL — không trả nguyên văn err.message ra ngoài ở production
	// vì nó có thể lộ tên bảng/cột hoặc đoạn câu lệnh SQL; log đầy đủ ở server.
	if (isDbError(err)) {
		logger.error(
			`❌ SQL Error [${dbErrorCode(err)}] on ${req.method} ${redactUrl(req.path)}:`,
			err.message,
		);
		if (isUniqueViolation(err)) {
			// Tên ràng buộc chữ thường (PG hạ chữ thường tên object)
			const name = constraintName(err) ?? '';
			if (/^u[qx]_users_email/.test(name))
				return error(res, 'Email này đã được dùng cho tài khoản khác', 409);
			if (name === 'uq_stafflic_user') return error(res, 'Nhân sự này đã có hồ sơ CCHN', 409);
			if (name === 'uq_stafflic_license_no')
				return error(res, 'Số CCHN này đã gán cho nhân sự khác', 409);
			return error(res, 'Dữ liệu bị trùng với bản ghi đã có', 409);
		}
		if (isForeignKeyViolation(err)) {
			return error(res, 'Không thể thực hiện vì dữ liệu đang được liên kết ở nơi khác', 409);
		}
		if (isValueTooLong(err))
			return error(res, 'Nội dung nhập quá dài, vui lòng rút ngắn rồi lưu lại', 400);
		// CHECK = giá trị nằm ngoài điều kiện cho phép (không phải "đang liên kết")
		if (isCourseClosed(err)) {
			return error(
				res,
				'Khóa học đã chốt sổ — điểm danh, điểm và ghi danh không sửa được. Người có quyền "Mở lại sổ khóa học" mở lại sổ trước.',
				409,
			);
		}
		if (isCmeCertLocked(err)) {
			return error(
				res,
				'Ghi nhận CME này đã được cấp giấy chứng nhận — thu hồi giấy trước khi sửa nội dung, đổi trạng thái hoặc xóa.',
				409,
			);
		}
		if (isCheckViolation(err)) {
			const msg = CHECK_MESSAGES[constraintName(err) ?? ''];
			return error(
				res,
				msg ?? 'Dữ liệu không hợp lệ: có giá trị nằm ngoài điều kiện cho phép',
				400,
			);
		}
		return error(res, isProd ? 'Lỗi cơ sở dữ liệu' : err.message || 'Lỗi cơ sở dữ liệu', 500);
	}

	logger.error(`❌ Error on ${req.method} ${redactUrl(req.path)}:`, err.message);
	// Nhiều service ném lỗi nghiệp vụ chỉ kèm `status` (không có `statusCode`) —
	// trước đây rơi xuống 500 ("Lỗi máy chủ nội bộ"), kể cả lỗi từ chối quyền 403.
	const legacyStatus =
		Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : null;
	const statusCode = err.statusCode || legacyStatus || 500;
	// statusCode < 500 = lỗi nghiệp vụ chủ động ném ra (message an toàn để hiển
	// thị); >= 500 = lỗi không lường trước, ở production chỉ trả thông điệp
	// chung chung, tránh lộ stack/chi tiết nội bộ cho client.
	const message =
		statusCode < 500 || !isProd ? err.message || 'Lỗi máy chủ nội bộ' : 'Lỗi máy chủ nội bộ';
	// Lỗi khóa tạm (vd. đăng nhập sai nhiều lần) kèm số giây còn lại để client
	// hiển thị đồng hồ đếm ngược.
	if (err.retryAfterSeconds) {
		return res
			.status(statusCode)
			.json({ success: false, message, retry_after_seconds: err.retryAfterSeconds });
	}
	return error(res, message, statusCode);
};

module.exports = { validate, errorHandler };
