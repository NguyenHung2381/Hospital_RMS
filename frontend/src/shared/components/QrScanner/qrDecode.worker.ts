// Giải mã QR (ZXing) ngoài luồng giao diện: luồng chính chỉ cắt khung hình rồi chuyển
// điểm ảnh sang đây, nên video và giao diện không khựng khi máy yếu giải mã chậm.
import { decodeRgba } from './zxingDecode';

export interface DecodeRequest {
	id: number;
	width: number;
	height: number;
	/** RGBA (ImageData.data) — chuyển quyền sở hữu, không sao chép */
	rgba: ArrayBuffer;
}
export interface DecodeResponse {
	id: number;
	text: string | null;
}

self.onmessage = (e: MessageEvent<DecodeRequest>) => {
	// Worker riêng: chỉ trang tạo ra nó gửi được tin, và tin đó có origin rỗng (theo spec).
	// Có origin mà khác trang ⇒ không phải từ trang mình, bỏ qua.
	if (e.origin && e.origin !== self.location.origin) return;
	const { id, width, height, rgba } = e.data ?? {};
	if (
		typeof id !== 'number' ||
		!Number.isInteger(width) ||
		!Number.isInteger(height) ||
		width <= 0 ||
		height <= 0 ||
		!(rgba instanceof ArrayBuffer) ||
		rgba.byteLength !== width * height * 4
	)
		return;
	const res: DecodeResponse = { id, text: decodeRgba(new Uint8ClampedArray(rgba), width, height) };
	self.postMessage(res);
};
