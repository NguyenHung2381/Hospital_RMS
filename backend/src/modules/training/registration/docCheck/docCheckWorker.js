// Vòng chạy nền xử lý hàng đợi kiểm tra file hồ sơ (docCheckService.processOne).
//   - kick(): gọi ngay sau khi xếp hàng ⇒ kiểm ngay, có kết quả sau vài giây. Production chạy
//     cluster, chỉ worker slot 0 chạy vòng này (jobs/index.js) — worker khác nhận upload thì báo
//     sang worker đó qua primary (utils/jobsIpc.js), không phải chờ lượt quét.
//   - Quét lại định kỳ (POLL_MS): lưới an toàn — việc do instance khác xếp, thử lại, bỏ dở.
//   - Kiểm xong mỗi file ⇒ phát sự kiện realtime 'doc_check': màn cán bộ đang chờ kết quả tự
//     tải lại (không phải bấm F5).
// Mỗi tiến trình làm tuần tự 1 việc / lần; nhiều tiến trình (cluster) chia việc nhờ SKIP LOCKED.
// Tắt cả máy chủ: DOC_CHECK_ENABLED=false (hoặc JOBS_ENABLED=false — jobs/index.js không gọi start).
// Tạm dừng lúc chạy: công tắc TRAINING_REGISTRATION_DOC_CHECK (docCheckService.isEnabled) — mỗi
// lượt quét đọc lại nên bật / tắt có hiệu lực ngay, không cần khởi động lại.
const logger = require('../../../../config/logger');
const { broadcast } = require('../../../events/eventService');
const { notifyJobsWorker, onJobsWorkerMessage } = require('../../../../utils/jobsIpc');
const service = require('./docCheckService');
const runner = require('./docCheckRunner');
const { tesseractAvailable } = require('./docCheckAnalyzer');

const POLL_MS = 30_000;
const KICK_TOPIC = 'doc_check:kick';
/** Sự kiện realtime khi có file vừa kiểm xong (FE: useRealtimeUpdate('doc_check')). */
const DONE_ENTITY = 'doc_check';

let started = false;
let running = false;
let again = false;
/** @type {NodeJS.Timeout | null} */
let timer = null;
/** @type {(() => void) | null} */
let unlisten = null;

const tick = async () => {
	if (!started) return;
	if (running) {
		again = true;
		return;
	}
	running = true;
	try {
		// Admin tắt công tắc ⇒ để nguyên hàng đợi, bật lại thì chạy tiếp
		if (!(await service.isEnabled())) return;
		// Làm tới khi hàng đợi trống; xong file nào báo FE file đó (eventService gom sự kiện dồn dập)
		while (started && (await service.processOne())) broadcast('update', { entity: DONE_ENTITY });
	} catch (err) {
		logger.error('[doc_check] lỗi vòng xử lý:', err instanceof Error ? err.message : err);
	} finally {
		running = false;
	}
	if (again) {
		again = false;
		setImmediate(tick);
	}
};

const start = async () => {
	if (started || process.env.DOC_CHECK_ENABLED === 'false') return;
	started = true;
	timer = setInterval(tick, POLL_MS);
	timer.unref();
	unlisten = onJobsWorkerMessage(KICK_TOPIC, kick);
	try {
		if (await tesseractAvailable()) {
			const n = await service.requeueSkippedForOcr();
			if (n) logger.info(`[doc_check] đã có OCR — xếp hàng kiểm lại ${n} file.`);
		} else {
			logger.warn(
				'[doc_check] không thấy Tesseract (gói vie) — chỉ kiểm bằng lớp chữ PDF + mã QR.',
			);
		}
	} catch (err) {
		logger.warn('[doc_check] không kiểm được OCR:', err instanceof Error ? err.message : err);
	}
	setTimeout(tick, 5_000).unref();
};

/**
 * Có việc mới — xử lý ngay (không chờ lượt quét). Tiến trình này không chạy vòng xử lý (worker
 * cluster khác slot 0) ⇒ báo worker đang chạy.
 */
const kick = () => {
	if (started) setImmediate(tick);
	else notifyJobsWorker(KICK_TOPIC);
};

const stop = async () => {
	started = false;
	if (timer) clearInterval(timer);
	timer = null;
	unlisten?.();
	unlisten = null;
	await runner.stop();
};

module.exports = { start, kick, stop };
