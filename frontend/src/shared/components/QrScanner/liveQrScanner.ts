import type { DecodeRequest, DecodeResponse } from './qrDecode.worker';
import { decodeRgba } from './zxingDecode';

/** Vòng quét QR trực tiếp từ <video> (trang quét vé, ô quét QR điểm danh). Thay vòng quét của html5-qrcode vì:
 *  - html5-qrcode cắt vùng giải mã theo tỉ lệ videoWidth/clientWidth và videoHeight/clientHeight
 *    riêng từng chiều — với video object-fit: cover, ảnh đưa vào giải mã bị bóp méo và lệch khỏi
 *    khung ngắm; lại thu nhỏ về cỡ CSS px → mã ở xa / nhỏ rất khó đọc.
 *  - Có BarcodeDetector thì html5-qrcode vẫn xen kẽ ZXing mỗi khung hình (chạy trên luồng
 *    chính), và luôn nghỉ cố định 1000/fps ms sau mỗi lượt.
 * Ở đây: có BarcodeDetector (Chrome Android, macOS…) thì dùng nó cho cả khung hình; không có
 * (Windows, iPhone) thì cắt đúng vùng khung ngắm ở độ phân giải gốc của camera rồi giải mã
 * ZXing trong Web Worker. Mỗi lúc chỉ 1 khung hình đang giải mã, xong là lấy khung kế tiếp. */

/** Giãn vùng cắt so với khung ngắm vẽ trên màn hình — mã chạm mép khung vẫn đọc được */
const CROP_MARGIN = 1.2;
/** Cạnh tối đa (px) của ảnh đưa vào ZXing: lớn hơn thì chậm mà không đọc tốt hơn bao nhiêu */
const MAX_SIDE = 720;
/** Khoảng cách tối thiểu giữa 2 lượt giải mã (~16 hình/giây) — đủ nhanh, không hao pin */
const MIN_INTERVAL_MS = 60;

interface Engine {
	decode(video: HTMLVideoElement, viewW: number, viewH: number, frameRatio: number): Promise<string | null>;
}

type BarcodeLike = { rawValue: string; boundingBox: DOMRectReadOnly };
export interface BarcodeDetectorLike {
	detect(source: CanvasImageSource | ImageBitmap): Promise<BarcodeLike[]>;
}
type BarcodeDetectorCtor = {
	new (opts: { formats: string[] }): BarcodeDetectorLike;
	getSupportedFormats(): Promise<string[]>;
};

let detectorPromise: Promise<BarcodeDetectorLike | null> | null = null;
/** BarcodeDetector của trình duyệt (Chrome Android, macOS…); null = không có (Windows, iPhone). */
export const getNativeDetector = () =>
	(detectorPromise ??= (async () => {
		const BD = (window as unknown as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;
		if (!BD) return null;
		try {
			if (!(await BD.getSupportedFormats()).includes('qr_code')) return null;
			return new BD({ formats: ['qr_code'] });
		} catch {
			return null;
		}
	})());

async function nativeEngine(): Promise<Engine | null> {
	const detector = await getNativeDetector();
	if (!detector) return null;
	return {
		async decode(video) {
			const codes = await detector.detect(video);
			if (!codes.length) return null;
			// Nhiều mã trong khung (người sau giơ vé sớm) → lấy mã gần giữa khung nhất
			const cx = video.videoWidth / 2;
			const cy = video.videoHeight / 2;
			const dist = (b: DOMRectReadOnly) => Math.hypot(b.x + b.width / 2 - cx, b.y + b.height / 2 - cy);
			return codes.reduce((a, b) => (dist(b.boundingBox) < dist(a.boundingBox) ? b : a)).rawValue;
		},
	};
}

// Một Web Worker ZXing dùng chung cho cả trang (quét camera + đọc ảnh chọn từ máy).
// undefined = chưa tạo; null = không tạo được (CSP, trình duyệt cũ) → giải mã trên luồng chính.
let worker: Worker | null | undefined;
let seq = 0;
const pending = new Map<number, (text: string | null) => void>();

function getWorker(): Worker | null {
	if (worker !== undefined) return worker;
	try {
		const w = new Worker(new URL('./qrDecode.worker.ts', import.meta.url), { type: 'module' });
		w.onmessage = (e: MessageEvent<DecodeResponse>) => {
			pending.get(e.data.id)?.(e.data.text);
			pending.delete(e.data.id);
		};
		w.onerror = () => {
			w.terminate();
			worker = null;
			for (const done of pending.values()) done(null);
			pending.clear();
		};
		worker = w;
	} catch {
		worker = null;
	}
	return worker;
}

/** Giải mã QR (ZXing) từ điểm ảnh — trong worker nếu được. `img.data` bị chuyển đi, không dùng lại. */
export function decodeImageData(img: ImageData): Promise<string | null> {
	const w = getWorker();
	if (!w) return Promise.resolve(decodeRgba(img.data, img.width, img.height));
	return new Promise((resolve) => {
		const id = ++seq;
		pending.set(id, resolve);
		const msg: DecodeRequest = { id, width: img.width, height: img.height, rgba: img.data.buffer };
		w.postMessage(msg, [img.data.buffer]);
	});
}

function zxingEngine(): Engine {
	const canvas = document.createElement('canvas');
	const ctx = canvas.getContext('2d', { willReadFrequently: true });

	return {
		decode(video, viewW, viewH, frameRatio) {
			if (!ctx) return Promise.resolve(null);
			const vw = video.videoWidth;
			const vh = video.videoHeight;
			// Video hiển thị kiểu object-fit: cover, khung ngắm là hình vuông giữa màn →
			// vùng tương ứng trên video cũng là hình vuông giữa khung hình gốc.
			const cover = Math.max(viewW / vw, viewH / vh) || 1;
			const side = Math.min(vw, vh, (Math.min(viewW, viewH) * frameRatio * CROP_MARGIN) / cover);
			const out = Math.max(1, Math.round(Math.min(MAX_SIDE, side)));
			if (canvas.width !== out) {
				canvas.width = out;
				canvas.height = out;
			}
			ctx.drawImage(video, (vw - side) / 2, (vh - side) / 2, side, side, 0, 0, out, out);
			return decodeImageData(ctx.getImageData(0, 0, out, out));
		},
	};
}

// Dùng chung cho mọi lần mở camera trên trang (đổi camera trước/sau không tạo lại worker)
let enginePromise: Promise<Engine> | null = null;
let fallback: Engine | null = null;
const getEngine = () => (enginePromise ??= nativeEngine().then((e) => e ?? zxingEngine()));
const getFallback = () => (fallback ??= zxingEngine());

export interface ScanLoopOptions {
	video: HTMLVideoElement;
	/** Phần tử chứa video (kích thước hiển thị) */
	view: HTMLElement;
	/** Cạnh khung ngắm / cạnh ngắn của khung camera */
	frameRatio: number;
	onDecode: (text: string) => void;
}

/** Chạy vòng quét; trả về hàm dừng. */
export function startScanLoop({ video, view, frameRatio, onDecode }: ScanLoopOptions): () => void {
	let stopped = false;
	let timer = 0;
	let failures = 0;
	let engine: Engine | null = null;

	const tick = async () => {
		if (stopped) return;
		const t0 = performance.now();
		engine ??= await getEngine();
		let text: string | null = null;
		if (video.readyState >= 2 && video.videoWidth && view.clientWidth) {
			try {
				text = await engine.decode(video, view.clientWidth, view.clientHeight, frameRatio);
				failures = 0;
			} catch {
				// BarcodeDetector lỗi liên tục trên vài máy → chuyển sang ZXing
				if (++failures >= 3) engine = getFallback();
			}
		}
		if (stopped) return;
		if (text) onDecode(text);
		timer = window.setTimeout(tick, Math.max(0, MIN_INTERVAL_MS - (performance.now() - t0)));
	};
	void tick();

	return () => {
		stopped = true;
		window.clearTimeout(timer);
	};
}

/** Mở camera: ưu tiên 1280×720 (mặc định của nhiều máy chỉ 640×480 — mã xa / nhỏ khó đọc)
 * và lấy nét liên tục nếu camera hỗ trợ. */
export async function openCamera(facing: 'environment' | 'user'): Promise<MediaStream> {
	const stream = await navigator.mediaDevices.getUserMedia({
		audio: false,
		video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
	});
	const track = stream.getVideoTracks()[0];
	try {
		const caps = track?.getCapabilities?.() as { focusMode?: string[] } | undefined;
		if (caps?.focusMode?.includes('continuous'))
			await track.applyConstraints({ advanced: [{ focusMode: 'continuous' } as MediaTrackConstraintSet] });
	} catch {
		// không chỉnh được lấy nét — dùng mặc định của camera
	}
	return stream;
}
