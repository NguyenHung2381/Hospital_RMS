import type { Html5Qrcode } from 'html5-qrcode';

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

/** Vẽ lại (một vùng của) ảnh ở cạnh dài `maxSide` px thành File mới để đưa vào scanFile. */
function resample(
	img: HTMLImageElement,
	maxSide: number,
	crop: number, // tỉ lệ vùng giữa ảnh giữ lại (1 = cả ảnh)
): Promise<File | null> {
	const sw = img.naturalWidth * crop;
	const sh = img.naturalHeight * crop;
	const sx = (img.naturalWidth - sw) / 2;
	const sy = (img.naturalHeight - sh) / 2;
	const scale = Math.min(1, maxSide / Math.max(sw, sh));
	const canvas = document.createElement('canvas');
	canvas.width = Math.round(sw * scale);
	canvas.height = Math.round(sh * scale);
	const ctx = canvas.getContext('2d');
	if (!ctx) return Promise.resolve(null);
	ctx.imageSmoothingQuality = 'high';
	ctx.drawImage(img, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
	return new Promise((resolve) =>
		canvas.toBlob(
			(blob) => resolve(blob ? new File([blob], 'qr.jpg', { type: 'image/jpeg' }) : null),
			'image/jpeg',
			0.95,
		),
	);
}

/** Ảnh chụp từ điện thoại (~4000px, chụp màn hình có moire/lóa) mà đưa nguyên cỡ vào
 * ZXing thì rất hay trượt. Thử lần lượt vài cỡ vừa phải + cắt vùng giữa (mã QR thường
 * nằm giữa khung), cuối cùng mới thử ảnh gốc. */
export async function decodeImageFile(scanner: Html5Qrcode, file: File): Promise<string> {
	let img: HTMLImageElement | null = null;
	try {
		img = await loadImage(file);
	} catch {
		// Trình duyệt không vẽ được ảnh này (vd HEIC) — chỉ còn cách thử ảnh gốc.
	}
	if (img) {
		const attempts: [number, number][] = [
			[1200, 1],
			[1200, 0.6],
			[1800, 1],
			[800, 1],
			[1600, 0.45],
			[800, 0.6],
		];
		for (const [maxSide, crop] of attempts) {
			const f = await resample(img, maxSide, crop);
			if (!f) continue;
			try {
				return await scanner.scanFile(f, false);
			} catch {
				// thử cỡ tiếp theo
			}
		}
	}
	return scanner.scanFile(file, false);
}
