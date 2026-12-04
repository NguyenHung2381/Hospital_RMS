// Các việc gửi email giao riêng được cho từng tài khoản gửi (mail_accounts.tasks, màn Cấu hình
// hệ thống → Email → Tài khoản phụ). Mã việc = khóa chức năng ở mailService.EVENT_DEFAULTS
// + OTP + NOTIFICATION. Thêm chức năng gửi email mới ⇒ thêm vào đây (test kiểm đủ khóa).
const TASKS = [
	{ key: 'OTP', label: 'Mã OTP', hint: 'Quên mật khẩu, xác minh email đăng ký khóa học' },
	{
		key: 'COURSE_ENROLLMENT',
		label: 'Đăng ký khóa học',
		hint: 'Nhận đơn, sửa bản khai, kết quả duyệt',
	},
	{ key: 'SEMINAR_BADGE', label: 'Thẻ đại biểu hội nghị', hint: 'Kèm QR điểm danh' },
	{
		key: 'BROADCAST',
		label: 'Thông báo chung',
		hint: 'Quản trị gửi tới toàn viện / khoa / cá nhân',
	},
	{ key: 'TOPIC_RESULT', label: 'Kết quả duyệt đề tài', hint: '' },
	{ key: 'TOPIC_SUBMITTED', label: 'Đề tài mới cần duyệt', hint: '' },
	{ key: 'ACCOUNT_GRANTED', label: 'Cấp tài khoản thành viên đề tài', hint: '' },
	{ key: 'DEADLINE_REMINDER', label: 'Nhắc hạn nộp đợt NCKH', hint: '' },
	{ key: 'SIGN_REQUEST', label: 'Hồ sơ trình ký', hint: '' },
	{ key: 'PRACTICE_ROTATION', label: 'Nhắc chuyển khoa thực hành', hint: '' },
	{ key: 'PASSWORD_EXPIRY', label: 'Nhắc đổi mật khẩu', hint: '' },
	{ key: 'SECURITY_ALERT', label: 'Cảnh báo bảo mật', hint: '' },
	{
		key: 'NOTIFICATION',
		label: 'Thông báo khác',
		hint: 'Thông báo kèm email không thuộc mục nào ở trên',
	},
];

// Tick ở tài khoản ⇒ tài khoản còn làm mọi việc không được giao riêng cho tài khoản nào.
const DEFAULT_TASK = 'DEFAULT';

const TASK_KEYS = TASKS.map((t) => t.key);

module.exports = { TASKS, TASK_KEYS, DEFAULT_TASK };
