const expressRateLimit = require('express-rate-limit');
const redis = require('../config/redis');
const { clusterWorkers } = require('../config/workers');
const { warnFallback } = require('./memoryFallback');

// express-rate-limit mặc định đếm trong bộ nhớ của TIẾN TRÌNH: chạy nhiều
// instance backend thì mỗi instance đếm riêng (giới hạn thực tế nhân lên theo
// số instance), và mỗi lần tiến trình khởi động lại (deploy, crash → Docker tự
// bật lại) là bộ đếm về 0 — kẻ dò mật khẩu được "làm lại từ đầu".
//
// Store này đếm trên Redis (dùng chung, sống qua lần khởi động lại). Redis không
// sẵn sàng thì tự rơi về bộ nhớ tiến trình như trước — không bao giờ bỏ giới hạn
// (fail-open) chỉ vì mất cache — và ghi cảnh báo.
//
// Bộ nhớ dự phòng là của TỪNG worker (src/cluster.js): N worker ⇒ giới hạn thực
// tế ≈ N lần. Với các limiter chống dò mật khẩu / mã (STRICT_FALLBACK, hoặc tùy
// chọn strictFallback: true) ngưỡng khi dự phòng được CHIA cho số worker — cả
// cụm vẫn ≈ ngưỡng gốc (mỗi worker cho ít nhất 1 lượt). Limiter chống dội
// (api, iclock...) giữ nguyên: 1 người dùng giữ kết nối keep-alive vào 1 worker
// sẽ bị chặn oan nếu chia.

// Tên limiter chống dò (đăng nhập, 2FA, quên/đổi mật khẩu, Basic Auth Swagger).
const STRICT_FALLBACK = new Set([
	'login',
	'twoFaVerify',
	'twoFaManage',
	'changePassword',
	'forgotPassword',
	'swagger',
]);

// Số worker của src/cluster.js; chạy 1 tiến trình (không cluster) thì 1.
const workerCount = () => (process.env.CLUSTER_WORKER === '1' ? clusterWorkers() : 1);

// INCR + đặt hạn trong 1 lệnh nguyên tử: trước đây INCR/PTTL rồi PEXPIRE là lệnh
// rời — PEXPIRE lỗi thì khóa không bao giờ hết hạn (IP bị chặn vĩnh viễn).
// Hạn dài hơn cửa sổ (đồng hồ máy chủ nhảy tới rồi lùi về: Redis lưu hạn theo giờ tuyệt đối)
// cũng đặt lại — 25/12/2026 máy chấm công bị 429 nhiều giờ vì khóa kẹt hạn 7 tiếng.
const INCR_SCRIPT = `
local c = redis.call('INCR', KEYS[1])
local t = redis.call('PTTL', KEYS[1])
if t < 0 or t > tonumber(ARGV[1]) then
	redis.call('PEXPIRE', KEYS[1], ARGV[1])
	t = tonumber(ARGV[1])
end
return {c, t}`;

// Không bao giờ giảm xuống dưới 0 (vd decrement cho 1 lượt đã đếm ở bộ nhớ
// dự phòng, khi Redis vừa sống lại — khóa Redis chưa có).
const DECR_SCRIPT = `
local c = tonumber(redis.call('GET', KEYS[1]) or '0')
if c > 0 then return redis.call('DECR', KEYS[1]) end
return 0`;

class RedisWithMemoryFallbackStore {
	/**
	 * @param {string} name
	 * @param {{ strictFallback?: boolean, workers?: number }} [opts]
	 */
	constructor(name, { strictFallback = STRICT_FALLBACK.has(name), workers } = {}) {
		this.name = name;
		this.prefix = `rl:${name}:`;
		this.memory = new expressRateLimit.MemoryStore();
		this.strictFallback = strictFallback;
		this.workers = workers;
		// Bộ đếm dùng chung giữa các instance
		this.localKeys = false;
	}

	init(options) {
		this.windowMs = options.windowMs;
		this.limit = options.limit;
		this.memory.init(options);
	}

	// Lượt đếm ở bộ nhớ dự phòng, quy đổi sang thang của ngưỡng gốc: chia ngưỡng
	// cho số worker ⇔ nhân số lượt lên tương ứng.
	scaleFallback(result) {
		const workers = this.workers ?? workerCount();
		if (!this.strictFallback || workers <= 1 || typeof this.limit !== 'number') return result;
		const perWorker = Math.max(1, Math.ceil(this.limit / workers));
		return {
			...result,
			totalHits: Math.ceil((result.totalHits * this.limit) / perWorker),
		};
	}

	async increment(key) {
		const k = this.prefix + key;
		try {
			const [hits, msLeft] = /** @type {[number, number]} */ (
				await redis.eval(INCR_SCRIPT, 1, k, this.windowMs)
			);
			return {
				totalHits: Number(hits),
				resetTime: new Date(Date.now() + Number(msLeft)),
			};
		} catch (err) {
			warnFallback(`rateLimit:${this.name}`, err);
			return this.scaleFallback(await this.memory.increment(key));
		}
	}

	async decrement(key) {
		try {
			await redis.eval(DECR_SCRIPT, 1, this.prefix + key);
		} catch {
			await this.memory.decrement(key);
		}
	}

	async resetKey(key) {
		try {
			await redis.del(this.prefix + key);
		} catch {
			// bỏ qua — vẫn xóa bộ đếm dự phòng bên dưới
		}
		await this.memory.resetKey(key);
	}
}

// Dùng thay cho require('express-rate-limit'): cùng tùy chọn, thêm `name`
// (bắt buộc, duy nhất) làm tiền tố key trên Redis, và `strictFallback` (mặc
// định theo STRICT_FALLBACK) — xem chú thích đầu file.
/** @param {{ name: string, strictFallback?: boolean, [option: string]: any }} opts */
const rateLimit = ({ name, strictFallback, ...options }) => {
	if (!name) throw new Error('[rateLimit] thiếu name');
	return expressRateLimit.rateLimit({
		...options,
		store: /** @type {any} */ (new RedisWithMemoryFallbackStore(name, { strictFallback })),
	});
};

module.exports = Object.assign(rateLimit, {
	RedisWithMemoryFallbackStore,
	STRICT_FALLBACK,
	INCR_SCRIPT,
	DECR_SCRIPT,
});
