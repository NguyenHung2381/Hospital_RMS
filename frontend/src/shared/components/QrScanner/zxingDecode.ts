// Giải mã QR bằng ZXing từ điểm ảnh RGBA — dùng trong worker, và trên luồng chính khi
// trình duyệt không tạo được worker. ZXing lấy từ bản đóng gói sẵn trong html5-qrcode
// (không thêm thư viện mới).
import * as ZXingNs from 'html5-qrcode/third_party/zxing-js.umd.js';

// Kiểu tối thiểu của phần ZXing dùng ở đây (file .d.ts đi kèm thư viện không khai báo)
interface ZXingApi {
	RGBLuminanceSource: new (luminances: Uint8ClampedArray, width: number, height: number) => unknown;
	HybridBinarizer: new (source: unknown) => unknown;
	BinaryBitmap: new (binarizer: unknown) => unknown;
	QRCodeReader: new () => { decode(bitmap: unknown): { getText(): string } };
}
const ZXing = ZXingNs as unknown as ZXingApi;

let reader: InstanceType<ZXingApi['QRCodeReader']> | null = null;
let lum = new Uint8ClampedArray(0);

/** null = khung hình không có mã QR đọc được */
export function decodeRgba(rgba: Uint8ClampedArray, width: number, height: number): string | null {
	const n = width * height;
	if (lum.length !== n) lum = new Uint8ClampedArray(n);
	// Độ sáng — cùng công thức ZXing dùng (thiên về kênh xanh lá)
	for (let i = 0, j = 0; i < n; i++, j += 4) lum[i] = (rgba[j] + 2 * rgba[j + 1] + rgba[j + 2]) >> 2;
	try {
		reader ??= new ZXing.QRCodeReader();
		const source = new ZXing.RGBLuminanceSource(lum, width, height);
		return reader.decode(new ZXing.BinaryBitmap(new ZXing.HybridBinarizer(source))).getText();
	} catch {
		return null;
	}
}
