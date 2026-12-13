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
	const { id, width, height, rgba } = e.data;
	const res: DecodeResponse = { id, text: decodeRgba(new Uint8ClampedArray(rgba), width, height) };
	self.postMessage(res);
};
