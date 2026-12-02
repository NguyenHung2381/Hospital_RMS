// Font cho các test vẽ trang bằng @napi-rs/canvas. Image Docker (Alpine) không có font hệ thống ⇒
// canvas vẽ chữ ra rỗng, test OCR thật (chỉ chạy được trong container có Tesseract) không có gì để
// đọc. Dùng Inter có sẵn trong repo (đủ dấu tiếng Việt), cùng 1 font trên mọi máy.
const path = require('path');
const { GlobalFonts } = require('@napi-rs/canvas');

const FAMILY = 'DocCheckTestSans';
const dir = path.join(__dirname, '../../src/assets/fonts');
GlobalFonts.registerFromPath(path.join(dir, 'Inter-Regular.ttf'), FAMILY);
GlobalFonts.registerFromPath(path.join(dir, 'Inter-Bold.ttf'), FAMILY);

/** Chuỗi font-family cho ctx.font. */
const FONT = `${FAMILY}, Arial, "DejaVu Sans", sans-serif`;

module.exports = { FONT };
