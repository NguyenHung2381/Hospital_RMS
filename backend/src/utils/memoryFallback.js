const logger = require('../config/logger');

// Phần dùng chung của các bộ đếm "Redis, dự phòng bộ nhớ" (attemptLimiter,
// oneTimeToken, loginShield, rateLimit).
//
// 1) makeRoom: giữ Map dự phòng dưới trần số khóa. Trước đây đầy là clear() cả
//    Map — kẻ tấn công rải đủ 50.000 khóa khác nhau trong lúc Redis chết là xóa
//    sạch bộ đếm / dấu "đã dùng" của mọi đối tượng khác. Giờ: bỏ mục đã hết hạn,
//    còn đầy thì bỏ mục CŨ NHẤT (thứ tự chèn của Map) tới khi còn ≤ 90% trần —
//    mục mới chèn và đang được đếm gần đây không bị xóa hàng loạt. Hạ xuống 90%
//    (không chỉ 1 mục) để lần quét O(n) không lặp lại ở mỗi lần chèn.
//    createMemoryCounter: bộ đếm có hạn theo khóa dựng trên makeRoom.
// 2) warnFallback: cảnh báo khi đang chạy bằng bộ nhớ (mỗi worker đếm riêng ⇒
//    giới hạn thực tế lỏng hơn) — tối đa 1 lần / phút cho mỗi nhãn, không spam log.

const LOW_WATER = 0.9;

/**
 * @template V
 * @param {Map<string, V>} map
 * @param {number} max
 * @param {(v: V) => number} expiresAtOf  mốc hết hạn (ms) của 1 mục
 * @param {number} [now]
 */
const makeRoom = (map, max, expiresAtOf, now = Date.now()) => {
	if (map.size < max) return;
	for (const [k, v] of map) if (expiresAtOf(v) <= now) map.delete(k);
	const target = Math.floor(max * LOW_WATER);
	if (map.size <= target) return;
	for (const k of map.keys()) {
		if (map.size <= target) break;
		map.delete(k);
	}
};

/**
 * Bộ đếm dự phòng theo khóa, mỗi khóa có hạn riêng (attemptLimiter, loginShield).
 * get(k): số đếm còn hạn (hết hạn ⇒ 0 và bỏ khóa). incr(k, ttlSec): +1, trả số mới; khóa
 * chưa có / đã hết hạn thì đếm lại từ 1 với hạn ttlSec (giữ Map dưới trần bằng makeRoom).
 * @param {number} maxKeys
 */
const createMemoryCounter = (maxKeys) => {
	/** @type {Map<string, { count: number, expiresAt: number }>} */
	const map = new Map();
	const get = (k) => {
		const e = map.get(k);
		if (!e) return 0;
		if (e.expiresAt <= Date.now()) {
			map.delete(k);
			return 0;
		}
		return e.count;
	};
	const incr = (k, ttlSec) => {
		const now = Date.now();
		let e = map.get(k);
		if (!e || e.expiresAt <= now) {
			map.delete(k);
			makeRoom(map, maxKeys, (v) => v.expiresAt, now);
			e = { count: 0, expiresAt: now + ttlSec * 1000 };
			map.set(k, e);
		}
		e.count += 1;
		return e.count;
	};
	return { map, get, incr };
};

const WARN_EVERY_MS = 60_000;
const lastWarn = new Map();

const warnFallback = (label, err) => {
	const now = Date.now();
	if (now - (lastWarn.get(label) || 0) < WARN_EVERY_MS) return;
	lastWarn.set(label, now);
	logger.warn(
		`⚠️  [${label}] Redis lỗi — đang đếm bằng bộ nhớ dự phòng của worker (mỗi worker đếm riêng): ${
			err?.message || err?.code || err
		}`,
	);
};

module.exports = { makeRoom, createMemoryCounter, warnFallback, _lastWarn: lastWarn };
