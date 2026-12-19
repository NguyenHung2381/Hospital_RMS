import { decodeImageData, getNativeDetector } from './liveQrScanner';

// Tiện ích dùng chung cho các màn hình quét QR (QrScanner, trang quét vé hội thảo).

/** Header Permissions-Policy cấm camera cho trang (vd reverse proxy HTTPS đứng trước gắn
 * thêm `camera=()` — trình duyệt gộp 2 header, khóa trùng thì giá trị sau thắng). Chrome
 * (Android) khi đó từ chối getUserMedia ngay, không hỏi quyền, và người dùng không mở được
 * trong cài đặt trang; Safari bỏ qua header này nên iPhone vẫn quét bình thường. */
function blockedByPermissionsPolicy(): boolean {
	if (typeof document === 'undefined') return false;
	const doc = document as Document & {
		featurePolicy?: { allowsFeature(feature: string): boolean };
	};
	try {
		return doc.featurePolicy ? !doc.featurePolicy.allowsFeature('camera') : false;
	} catch {
		return false;
	}
}

/** Lý do không quét trực tiếp bằng camera được (null = được):
 *  - insecure: trình duyệt chỉ cho getUserMedia trên HTTPS hoặc localhost; truy cập qua
 *    IP LAN (http://192.168.x.x) thì camera trực tiếp bị chặn.
 *  - policy: máy chủ gửi Permissions-Policy cấm camera.
 * Cả hai trường hợp vẫn quét được bằng cách chụp ảnh / chọn ảnh (input file không chịu
 * ràng buộc này). */
export const liveCameraBlockReason: 'insecure' | 'policy' | null =
	typeof window === 'undefined' || !window.isSecureContext || !navigator.mediaDevices?.getUserMedia
		? 'insecure'
		: blockedByPermissionsPolicy()
			? 'policy'
			: null;

export const canUseLiveCamera = liveCameraBlockReason === null;

/** Câu giải thích (1 đoạn, không có phần "vẫn chụp ảnh được") cho người dùng. */
export const LIVE_CAMERA_BLOCK_TEXT: Record<'insecure' | 'policy', string> = {
	insecure: 'Kết nối hiện tại chưa bảo mật (không phải HTTPS) nên trình duyệt chặn quét trực tiếp bằng camera.',
	policy: 'Cấu hình máy chủ đang chặn camera cho trang này nên trình duyệt không cho quét trực tiếp (hãy báo quản trị hệ thống).',
};

type Picture = ImageBitmap | HTMLImageElement;

function loadImage(file: File): Promise<HTMLImageElement> {
	return new Promise((resolve, reject) => {
		const url = URL.createObjectURL(file);
		const img = new Image();
		img.onload = () => {
			URL.revokeObjectURL(url);
			resolve(img);
		};
		img.onerror = () => {
			URL.revokeObjectURL(url);
			reject(new Error('Không đọc được ảnh'));
		};
		img.src = url;
	});
}

/** createImageBitmap giải nén ảnh ngoài luồng giao diện; trình duyệt cũ (Safari < 15) thì dùng <img>. */
async function loadPicture(file: File): Promise<Picture> {
	if (typeof createImageBitmap === 'function') {
		try {
			return await createImageBitmap(file);
		} catch {
			// định dạng createImageBitmap không nhận — thử <img>
		}
	}
	return loadImage(file);
}

const sizeOf = (p: Picture) =>
	p instanceof HTMLImageElement ? { w: p.naturalWidth, h: p.naturalHeight } : { w: p.width, h: p.height };

/** Các lượt thử [cạnh dài tối đa (px), tỉ lệ vùng giữa ảnh giữ lại]. Ảnh chụp điện thoại
 * (~4000px, chụp màn hình có moire / lóa) mà đưa nguyên cỡ vào ZXing thì hay trượt, nên thử vài
 * cỡ vừa phải + cắt vùng giữa (mã QR thường nằm giữa khung); cuối cùng mới thử cỡ lớn. */
const ATTEMPTS: [number, number][] = [
	[1200, 1],
	[1200, 0.6],
	[1800, 1],
	[800, 1],
	[1600, 0.45],
	[800, 0.6],
	[3000, 1],
];

/** Đọc mã QR trong ảnh chọn / chụp từ máy. Vẽ thẳng ra canvas rồi giải mã ZXing trong worker
 * (trước đây mỗi lượt thử phải nén lại JPEG rồi html5-qrcode giải nén + giải mã trên luồng giao
 * diện — chậm gấp nhiều lần). Có BarcodeDetector thì thử nó trên cả ảnh trước. */
export async function decodeImageFile(file: File): Promise<string> {
	const pic = await loadPicture(file);
	try {
		const detector = await getNativeDetector();
		if (detector) {
			try {
				const codes = await detector.detect(pic);
				if (codes.length) return codes[0].rawValue;
			} catch {
				// BarcodeDetector lỗi trên ảnh này — thử ZXing
			}
		}
		const { w, h } = sizeOf(pic);
		const canvas = document.createElement('canvas');
		const ctx = canvas.getContext('2d', { willReadFrequently: true });
		if (!ctx || !w || !h) throw new Error('Không đọc được ảnh');
		const tried = new Set<string>();
		for (const [maxSide, crop] of ATTEMPTS) {
			const sw = w * crop;
			const sh = h * crop;
			const scale = Math.min(1, maxSide / Math.max(sw, sh));
			const ow = Math.max(1, Math.round(sw * scale));
			const oh = Math.max(1, Math.round(sh * scale));
			// Ảnh nhỏ: nhiều lượt cho cùng một kết quả vẽ — bỏ lượt trùng
			const key = `${ow}x${oh}@${crop}`;
			if (tried.has(key)) continue;
			tried.add(key);
			canvas.width = ow;
			canvas.height = oh;
			// Đổi cỡ canvas là mất thiết lập của ctx — đặt lại sau; thu nhỏ chất lượng thấp làm vỡ mã
			ctx.imageSmoothingQuality = 'high';
			ctx.drawImage(pic, (w - sw) / 2, (h - sh) / 2, sw, sh, 0, 0, ow, oh);
			const text = await decodeImageData(ctx.getImageData(0, 0, ow, oh));
			if (text) return text;
		}
		throw new Error('Không nhận diện được mã QR trong ảnh');
	} finally {
		if (!(pic instanceof HTMLImageElement)) pic.close();
	}
}
