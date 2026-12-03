// Chạy phân tích file hồ sơ trong worker thread, MỖI VIỆC MỘT LUỒNG: xong việc (hoặc lỗi / quá hạn)
// là dừng luồng. Bộ nhớ WASM của mupdf chỉ tăng, không trả lại khi luồng còn sống — dùng lại luồng
// thì 1 file lớn để lại hàng trăm MB trên tiến trình đang phục vụ API. Đổi lại mỗi việc nạp lại
// mupdf WASM (vài trăm ms), không đáng kể so với OCR. docCheckWorker gọi tuần tự từng việc.
const path = require('path');
const { Worker } = require('worker_threads');

const TIMEOUT_MS = 3 * 60_000;
const THREAD_FILE = path.join(__dirname, 'docCheckThread.js');

/** Luồng đang chạy (để stop() dừng được). */
const live = new Set();

const newWorker = () => {
	// Giới hạn heap JS của luồng (bộ nhớ WASM của mupdf tính riêng) — container dev chỉ 640MB
	const w = new Worker(THREAD_FILE, { resourceLimits: { maxOldGenerationSizeMb: 160 } });
	w.unref(); // không giữ tiến trình sống chỉ vì luồng này
	live.add(w);
	w.once('exit', () => live.delete(w));
	return w;
};

/**
 * @param {Parameters<typeof import('./docCheckAnalyzer').analyze>[0]} input
 * @param {{ timeoutMs?: number }} [opts] timeoutMs: dừng luồng sớm hơn (kiểm trước lúc chọn file —
 *   người dùng đang chờ trên form)
 * @returns {ReturnType<typeof import('./docCheckAnalyzer').analyze>}
 */
const run = (input, { timeoutMs = TIMEOUT_MS } = {}) =>
	new Promise((resolve, reject) => {
		const w = newWorker();
		const finish = () => {
			clearTimeout(timer);
			w.off('message', onMessage);
			w.off('error', onError);
			w.off('exit', onExit);
			live.delete(w);
			w.terminate().catch(() => {}); // trả bộ nhớ WASM về hệ điều hành
		};
		const onMessage = (msg) => {
			finish();
			if (msg?.error) reject(new Error(msg.error));
			else resolve(msg?.result);
		};
		const onError = (err) => {
			finish();
			reject(err);
		};
		const onExit = (code) => {
			finish();
			reject(new Error(`Luồng kiểm tra hồ sơ dừng bất thường (mã ${code}).`));
		};
		const timer = setTimeout(() => {
			finish();
			reject(new Error('Kiểm tra hồ sơ quá thời gian.'));
		}, timeoutMs);
		w.once('message', onMessage);
		w.once('error', onError);
		w.once('exit', onExit);
		w.postMessage({ id: 1, input });
	});

/** Dừng mọi luồng đang chạy (tắt server / test). */
const stop = async () => {
	const ws = [...live];
	live.clear();
	await Promise.all(ws.map((w) => w.terminate().catch(() => {})));
};

module.exports = { run, stop };
