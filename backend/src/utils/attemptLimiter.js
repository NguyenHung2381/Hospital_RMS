const crypto = require('crypto');
const redis = require('../config/redis');
const { createMemoryCounter, warnFallback } = require('./memoryFallback');

// Đếm số lần thử theo 1 khóa bất kỳ (không theo IP) trong cửa sổ thời gian —
// bổ sung cho express-rate-limit (theo IP): kẻ dò quét đổi IP liên tục vẫn bị
// chặn khi cứ nhắm vào cùng 1 đối tượng (vd cùng 1 số CCCD).
// Khóa được băm trước khi lưu — Redis/log không chứa dữ liệu cá nhân gốc.
// Redis không sẵn sàng thì đếm trong bộ nhớ tiến trình (có cảnh báo trong log).
//
// Hai cách dùng:
//   - hit(): đếm MỌI lần thử (kiểm và tăng cùng lúc).
//   - peek() trước khi xử lý + hit() chỉ khi lần thử THẤT BẠI: người thật nhập
//     đúng không tiêu "ngân sách" của chính họ, kẻ lạ dò bằng mã NV / CCCD của
//     người khác chỉ làm cạn ngân sách khi dò SAI. Hoặc gộp IP vào khóa
//     (scopedKey) để mỗi IP có ngân sách riêng trên cùng đối tượng.
const MAX_MEMORY_KEYS = 50_000;
const counter = createMemoryCounter(MAX_MEMORY_KEYS); // key → { count, expiresAt }
const memory = counter.map;

const hashKey = (namespace, key) =>
	`limit:${namespace}:${crypto.createHash('sha256').update(String(key)).digest('hex').slice(0, 32)}`;

// INCR + đặt hạn trong 1 lệnh nguyên tử (Lua). Trước đây INCR rồi EXPIRE là 2
// lệnh rời: EXPIRE lỗi (timeout 500ms, mất kết nối) sau khi INCR đã chạy thì
// khóa không bao giờ hết hạn — đối tượng đó bị khóa vĩnh viễn. Script cũng đặt
// lại hạn cho khóa đang thiếu TTL (vd sót lại từ mã cũ) hoặc có hạn dài hơn cửa sổ
// (đồng hồ máy chủ nhảy tới rồi lùi về — xem INCR_SCRIPT ở rateLimit.js).
const HIT_SCRIPT = `
local c = redis.call('INCR', KEYS[1])
local t = redis.call('TTL', KEYS[1])
if t < 0 or t > tonumber(ARGV[1]) then
	redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return c`;

// Đọc số đếm. Đối tượng đã hết lượt chỉ còn đi qua peek (không hit nữa) nên hạn dài hơn
// cửa sổ phải được sửa ở đây.
const PEEK_SCRIPT = `
if redis.call('TTL', KEYS[1]) > tonumber(ARGV[1]) then
	redis.call('EXPIRE', KEYS[1], ARGV[1])
end
return redis.call('GET', KEYS[1])`;

// Ghi nhận 1 lần thử; trả true nếu VẪN trong giới hạn (≤ max lần / windowSec).
const hit = async (namespace, key, max, windowSec) => {
	const k = hashKey(namespace, key);
	let count;
	try {
		count = Number(await redis.eval(HIT_SCRIPT, 1, k, windowSec));
	} catch (err) {
		warnFallback('attemptLimiter', err);
		count = counter.incr(k, windowSec);
	}
	return count <= max;
};

// Không tăng số đếm: true nếu đối tượng còn được thử (đã thất bại < max lần).
const peek = async (namespace, key, max, windowSec) => {
	const k = hashKey(namespace, key);
	let count;
	try {
		count = Number(await redis.eval(PEEK_SCRIPT, 1, k, windowSec)) || 0;
	} catch (err) {
		warnFallback('attemptLimiter', err);
		count = counter.get(k);
	}
	return count < max;
};

// Xóa bộ đếm (vd chủ thật đã xác minh thành công).
const reset = async (namespace, key) => {
	const k = hashKey(namespace, key);
	memory.delete(k);
	try {
		await redis.del(k);
	} catch {
		/* đã xóa bản dự phòng ở trên */
	}
};

// Khóa theo đối tượng + IP: dò từ 1 IP không tiêu ngân sách của chủ thật ở IP khác.
const scopedKey = (key, ip) => `${key}\u0000${ip ?? ''}`;

module.exports = {
	hit,
	peek,
	reset,
	scopedKey,
	HIT_SCRIPT,
	PEEK_SCRIPT,
	_memory: memory,
	MAX_MEMORY_KEYS,
};
