const cacheBus = require('../utils/cacheBus');

/**
 * Cache trong RAM của process, hết hạn sau `ttlMs`. `clear(key)` xóa ở instance này VÀ báo
 * các instance khác qua utils/cacheBus.js (kênh `name`); key bỏ trống = xóa hết.
 * @param {string} name
 * @param {number} ttlMs
 */
const createLocalCache = (name, ttlMs) => {
	const cache = new Map(); // key → { value, ts }

	const get = (key) => {
		const entry = cache.get(key);
		if (entry && Date.now() - entry.ts < ttlMs) return entry.value;
		return null;
	};

	const set = (key, value) => {
		cache.set(key, { value, ts: Date.now() });
	};

	const clearLocal = (key) => {
		if (key) cache.delete(key);
		else cache.clear();
	};

	const clear = (key) => {
		clearLocal(key);
		cacheBus.publish(name, key ?? null);
	};
	cacheBus.register(name, clearLocal);

	return { get, set, clear };
};

module.exports = { createLocalCache };
