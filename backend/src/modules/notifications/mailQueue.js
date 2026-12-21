const logger = require('../../config/logger');

// Hàng đợi gửi email ở nền, dùng cho email gửi KÈM một thao tác đã ghi xong
// (duyệt đăng ký, thông báo, thẻ đại biểu...): request trả về ngay, không chờ SMTP.
//   - Tuần tự: mỗi lúc chỉ 1 job — gửi hàng loạt không mở hàng trăm kết nối
//     SMTP cùng lúc (Gmail sẽ chặn).
//   - Job lỗi chỉ ghi log, không làm hỏng job sau.
//   - Job soạn thư rồi mailService.send ghi vào bảng mail_outbox (mailOutbox.js), gửi SMTP ở đó.
//     shortcut: phần soạn thư vẫn nằm trong bộ nhớ của từng worker, sập đúng lúc này thì mất các
//     thư chưa soạn; nếu thực tế có mất thì ghi việc cần soạn vào DB cùng transaction nghiệp vụ.
// Email người dùng đang chờ ngay trên màn hình (OTP quên mật khẩu, gửi thử
// SMTP) KHÔNG đi qua đây — gọi thẳng mailService.

//   - Có trần số job đang chờ (MAIL_QUEUE_MAX, mặc định 5000 / worker): hàng đợi
//     không phình vô hạn trong RAM khi SMTP chậm/treo hoặc bị dội đăng ký công
//     khai. Vượt trần thì BỎ job mới và ghi log lỗi (enqueue trả false).

const MAX_PENDING = Math.max(1, Number(process.env.MAIL_QUEUE_MAX) || 5000);
const DROP_LOG_EVERY_MS = 60_000;

let tail = Promise.resolve();
let pending = 0;
let dropped = 0;
let lastDropLog = 0;

// label: mô tả ngắn cho log khi lỗi; job: () => Promise (render + mailService.send...).
// Job chỉ chạy khi tới lượt, nên việc nặng (vẽ ảnh, truy vấn người nhận) đặt
// trong job thì cũng chạy nền. Trả false nếu job bị bỏ vì hàng đợi đầy.
const enqueue = (label, job) => {
	if (pending >= MAX_PENDING) {
		dropped++;
		const now = Date.now();
		// Log mỗi phút 1 lần (kèm số đã bỏ) — đầy hàng đợi không thành dội log
		if (now - lastDropLog >= DROP_LOG_EVERY_MS) {
			lastDropLog = now;
			logger.error(
				`[mail] Hàng đợi đầy (${pending}/${MAX_PENDING}) — bỏ email "${label}" (đã bỏ ${dropped} email từ lúc khởi động).`,
			);
		}
		return false;
	}
	pending++;
	tail = tail
		.then(job)
		.catch((err) => logger.error(`[mail] ${label}:`, err))
		.finally(() => {
			pending--;
		});
	return true;
};

// Cho test / tắt máy êm: chờ mọi job đã xếp hàng chạy xong.
const drain = () => tail;
const size = () => pending;

const droppedCount = () => dropped;

module.exports = { enqueue, drain, size, droppedCount, MAX_PENDING };
