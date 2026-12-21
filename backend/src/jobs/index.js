const cron = require('node-cron');
const deadlineReminderJob = require('./deadlineReminderJob');
const accountMaintenanceJob = require('./accountMaintenanceJob');
const personLinkJob = require('./personLinkJob');
const supplementDeadlineJob = require('./supplementDeadlineJob');
const notificationCleanupJob = require('./notificationCleanupJob');
const dataRetentionJob = require('./dataRetentionJob');
const registrationRetentionJob = require('./registrationRetentionJob');
const attendanceDeviceJob = require('./attendanceDeviceJob');
const practiceAutoService = require('../modules/training/courses/practiceAutoService');
const practiceReminderService = require('../modules/training/courses/practiceReminderService');
const docCheckWorker = require('../modules/training/registration/docCheck/docCheckWorker');
const holidaySyncJob = require('./holidaySyncJob');
const tmpUploadCleanupJob = require('./tmpUploadCleanupJob');
const mailService = require('../modules/notifications/mailService');
const logger = require('../config/logger');
const { VN_TZ } = require('../utils/dbTime');

const TZ = process.env.CRON_TZ || VN_TZ;

const runSafely = (name, fn) => async () => {
	try {
		await fn();
	} catch (err) {
		logger.error(`[job:${name}] lỗi:`, err.message);
	}
};

// Đặt JOBS_ENABLED=false để tắt hẳn cron job nền (vd môi trường test, hoặc
// khi chạy nhiều instance server và chỉ muốn 1 instance làm job — set
// JOBS_ENABLED=false trên các instance còn lại).
const start = () => {
	if (process.env.JOBS_ENABLED === 'false') {
		logger.info('[jobs] JOBS_ENABLED=false — không chạy cron job nền.');
		return;
	}

	// [biểu thức cron, tên job, hàm] — dựng lúc start() (lấy hàm của module tại thời điểm lên lịch)
	/** @type {Array<[string, string, () => Promise<unknown>]>} */
	const SCHEDULE = [
		// 00:15 sáng: đề tài quá hạn mốc bổ sung (mốc qua từ hôm qua) ⇒ tự từ chối
		['15 0 * * *', 'supplement_auto_reject', supplementDeadlineJob.run],
		// 00:30 sáng: hồ sơ thực hành GPHN qua ngày kết thúc, không vòng nào trượt ⇒ hoàn thành
		['30 0 * * *', 'practice_complete', practiceAutoService.completeFinished],
		// 06:30 sáng: báo trước học viên thực hành GPHN sắp chuyển khoa / kết thúc khóa (khoa mới,
		// người hướng dẫn, học viên, phòng Đào tạo) — trước giờ làm để khoa kịp liên hệ
		['30 6 * * *', 'practice_rotation_notice', practiceReminderService.run],
		// 01:00 sáng: bảo trì tài khoản (vô hiệu hóa TK hết hạn, cảnh báo mật khẩu cũ)
		['0 1 * * *', 'account_maintenance', accountMaintenanceJob.run],
		// 02:00 sáng: nhắc deadline sắp tới / đã quá hạn
		['0 2 * * *', 'deadline_reminder', deadlineReminderJob.run],
		// 03:00 sáng: gắn nốt person_id cho bản ghi nguồn còn thiếu (dual-write danh tính)
		['0 3 * * *', 'person_link', personLinkJob.run],
		// 04:00 sáng: xóa thông báo cũ (đã đọc > 90 ngày, chưa đọc > 180 ngày)
		['0 4 * * *', 'notification_cleanup', notificationCleanupJob.run],
		// 04:30 sáng: xóa nhật ký cũ (security_events > 24 tháng, job_execution_log theo ngày > 180 ngày)
		['30 4 * * *', 'data_retention', dataRetentionJob.run],
		// 04:40 sáng: xóa giấy tờ + ẩn danh hồ sơ đăng ký khóa học không được nhận, quá hạn lưu
		// (Cấu hình hệ thống TRAINING_REGISTRATION_RETENTION_MONTHS). 10:40 / 16:40: chỉ chạy lại khi
		// lượt sáng hỏng giữa chừng — đã xong trong ngày thì job tự bỏ qua.
		['40 4,10,16 * * *', 'registration_retention', registrationRetentionJob.run],
		// 5 phút/lần: máy chấm công — đồng bộ học viên / vân tay xuống máy, ghép lại lượt chấm
		['*/5 * * * *', 'attendance_device_sync', attendanceDeviceJob.run],
		// 04:45 sáng: xóa lượt chấm thô > 1 năm, lịch sử lệnh máy chấm công > 90 ngày
		['45 4 * * *', 'attendance_device_purge', attendanceDeviceJob.purge],
		// 05:15 sáng thứ Hai: đồng bộ lịch nghỉ lễ (khi bật TRAINING_HOLIDAYS_SYNC), có khác biệt mới ⇒ báo quản trị
		['15 5 * * 1', 'holiday_sync', holidaySyncJob.runJob],
		// Mỗi giờ (phút 50): xóa file tạm upload công khai bị bỏ lại > 6 giờ (uploads/_tmp/public)
		['50 * * * *', 'tmp_upload_cleanup', tmpUploadCleanupJob.run],
		// Mỗi phút: gửi lại thư lỗi tới hạn, thư còn lại của tiến trình đã dừng (mail_outbox)
		['* * * * *', 'mail_outbox', mailService.flushOutbox],
	];
	for (const [expr, name, fn] of SCHEDULE)
		cron.schedule(expr, runSafely(name, fn), { timezone: TZ });

	// Liên tục: tự kiểm tra loại file hồ sơ đăng ký khóa ĐTLT (OCR / QR) — DOC_CHECK_ENABLED=false để tắt
	runSafely('doc_check', docCheckWorker.start)();

	logger.info(`[jobs] Đã lên lịch cron job nền (timezone ${TZ}).`);
};

module.exports = { start };
