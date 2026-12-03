import { useEffect, useRef, useState } from 'react';

/** Máy quét mã cầm tay (USB / Bluetooth) ở chế độ bàn phím — gần như mọi máy quét 1D/2D/QR
 * mặc định chạy chế độ này: quét xong máy "gõ" nội dung mã rất nhanh rồi nhấn Enter (hoặc
 * Tab, hoặc không gì cả tuỳ cấu hình). Không cần driver hay ô nhập đang được chọn: nghe
 * phím trên cả cửa sổ, gom các phím đến dồn dập thành một mã.
 *
 * Người gõ tay không bao giờ đạt nhịp ≤ MAX_GAP_MS suốt MIN_LEN ký tự, nên phím gõ tay
 * (kể cả phím tắt trên trang) không bị nhầm thành mã quét. */

/** Khoảng cách tối đa giữa 2 phím của máy quét. USB thường 1–15 ms, Bluetooth ~20–50 ms;
 * để rộng cho máy tính cũ / trình duyệt bận. */
const MAX_GAP_MS = 100;
/** Ngắn nhất coi là một mã (mã vé là link dài ~60 ký tự). */
const MIN_LEN = 8;
/** Máy quét cấu hình không gửi Enter/Tab: lặng quá chừng này sau ký tự cuối thì chốt mã. */
const IDLE_FLUSH_MS = 250;

const SEEN_KEY = 'ticketScan.hwSeen';

const NON_TEXT_INPUTS = new Set(['button', 'checkbox', 'radio', 'file', 'submit', 'reset', 'range', 'color', 'image']);

/** Đang gõ vào ô nhập thật → để yên cho ô nhập. */
function isTextField(el: EventTarget | null): boolean {
	if (!(el instanceof HTMLElement)) return false;
	if (el.isContentEditable || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
	return el instanceof HTMLInputElement && !NON_TEXT_INPUTS.has(el.type);
}

function readSeen(): boolean {
	try {
		return localStorage.getItem(SEEN_KEY) === '1';
	} catch {
		return false;
	}
}

export interface HardwareScannerState {
	/** Đã từng nhận mã từ máy quét trên trình duyệt này — mới hiện trạng thái máy quét. */
	seen: boolean;
	/** Cửa sổ trình duyệt đang được chọn. Mất chọn (bấm sang ứng dụng khác) thì máy quét
	 * sẽ gõ vào ứng dụng kia chứ không vào trang. */
	focused: boolean;
}

export function useHardwareScanner(onScan: (text: string) => void): HardwareScannerState {
	const onScanRef = useRef(onScan);
	const [seen, setSeen] = useState(readSeen);
	const [focused, setFocused] = useState(() => document.hasFocus());

	useEffect(() => {
		onScanRef.current = onScan;
	});

	useEffect(() => {
		let buf = '';
		let last = -Infinity;
		let flushTimer = 0;
		// Thời điểm vừa chốt mã bằng hẹn giờ — Enter/Tab đến muộn ngay sau đó vẫn phải chặn
		// để không "bấm" nút đang được chọn trên trang.
		let flushedAt = -Infinity;

		const emit = (text: string) => {
			setSeen(true);
			try {
				localStorage.setItem(SEEN_KEY, '1');
			} catch {
				// không lưu được — lần sau chỉ chưa hiện trạng thái máy quét ngay
			}
			onScanRef.current(text);
		};

		const onKey = (e: KeyboardEvent) => {
			if (e.ctrlKey || e.altKey || e.metaKey || isTextField(e.target)) return;
			// timeStamp = lúc phím đến, không bị lệch khi trang đang bận vẽ
			const gap = e.timeStamp - last;
			last = e.timeStamp;
			window.clearTimeout(flushTimer);
			if (gap > MAX_GAP_MS) buf = '';

			if (e.key === 'Enter' || e.key === 'Tab') {
				if (buf.length >= MIN_LEN) {
					e.preventDefault();
					emit(buf);
				} else if (e.timeStamp - flushedAt < IDLE_FLUSH_MS * 2) {
					e.preventDefault();
				}
				buf = '';
				return;
			}
			// Bộ gõ tiếng Việt (Unikey/EVKey) xóa ký tự trước rồi gõ lại chữ có dấu
			if (e.key === 'Backspace') {
				buf = buf.slice(0, -1);
				return;
			}
			if (e.key.length !== 1) return; // Shift, CapsLock, Dead…
			buf += e.key;
			if (buf.length >= MIN_LEN) {
				flushTimer = window.setTimeout(() => {
					if (buf.length >= MIN_LEN) {
						flushedAt = last;
						emit(buf);
					}
					buf = '';
				}, IDLE_FLUSH_MS);
			}
		};

		const onFocus = () => setFocused(true);
		const onBlur = () => setFocused(false);
		window.addEventListener('keydown', onKey, true);
		window.addEventListener('focus', onFocus);
		window.addEventListener('blur', onBlur);
		return () => {
			window.clearTimeout(flushTimer);
			window.removeEventListener('keydown', onKey, true);
			window.removeEventListener('focus', onFocus);
			window.removeEventListener('blur', onBlur);
		};
	}, []);

	return { seen, focused };
}
