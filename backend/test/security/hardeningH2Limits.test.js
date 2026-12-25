// Hardening H2 — bộ đếm giới hạn (attemptLimiter, oneTimeToken, loginShield, rateLimit).
//   H056  attemptLimiter: INCR + EXPIRE nguyên tử (Lua) — EXPIRE lỗi không còn để lại khóa vĩnh viễn
//   H055/H107  bộ nhớ dự phòng khi Redis chết: đầy trần thì bỏ mục cũ nhất, KHÔNG clear() —
//         rải khóa rác không xóa được bộ đếm / dấu "đã dùng" của đối tượng khác; có cảnh báo log
//   H053  attemptLimiter.peek / reset / scopedKey: đếm chỉ khi thất bại hoặc khóa theo đối tượng + IP
//   H103  rateLimit: limiter chống dò (login...) chia ngưỡng theo số worker khi rơi về bộ nhớ;
//         decrement không đẩy khóa Redis xuống âm; increment nguyên tử
// Trỏ Redis vào cổng không có ai nghe → mọi đường dự phòng chạy bằng bộ nhớ.
process.env.REDIS_PORT = '1';
process.env.LOG_LEVEL = 'silent';
process.env.LOGIN_POW_AFTER_FAILS = '3';
process.env.LOGIN_POW_BITS = '8';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'x'.repeat(64);

const test = require('node:test');
const assert = require('node:assert/strict');
const redis = require('../../src/config/redis');
const logger = require('../../src/config/logger');
const attempts = require('../../src/utils/attemptLimiter');
const oneTime = require('../../src/utils/oneTimeToken');
const shield = require('../../src/utils/loginShield');
const rateLimit = require('../../src/utils/rateLimit');
const { _lastWarn } = require('../../src/utils/memoryFallback');

// ─── Redis giả: lưu { value, ttl }, mô phỏng các script Lua của mã nguồn ────────
const fakeRedis = () => {
	const store = new Map(); // key → { v: number, ttl: number|null }
	const saved = {};
	const patch = (name, fn) => {
		saved[name] = redis[name];
		redis[name] = fn;
	};
	patch('incr', async (k) => {
		const e = store.get(k) ?? { v: 0, ttl: null };
		e.v += 1;
		store.set(k, e);
		return e.v;
	});
	// Mô phỏng sự cố: EXPIRE / PEXPIRE hết giờ sau khi INCR đã chạy
	patch('expire', async () => {
		throw new Error('Command timed out');
	});
	patch('pexpire', async () => {
		throw new Error('Command timed out');
	});
	patch('decr', async (k) => {
		const e = store.get(k) ?? { v: 0, ttl: null };
		e.v -= 1;
		store.set(k, e);
		return e.v;
	});
	patch('get', async (k) => (store.has(k) ? String(store.get(k).v) : null));
	patch('eval', async (script, _n, k, arg) => {
		if (script === attempts.HIT_SCRIPT) {
			const e = store.get(k) ?? { v: 0, ttl: null };
			e.v += 1;
			if (e.ttl == null || e.ttl > Number(arg)) e.ttl = Number(arg);
			store.set(k, e);
			return e.v;
		}
		if (script === attempts.PEEK_SCRIPT) {
			const e = store.get(k);
			if (e && e.ttl > Number(arg)) e.ttl = Number(arg);
			return e ? String(e.v) : null;
		}
		if (script === rateLimit.INCR_SCRIPT) {
			const e = store.get(k) ?? { v: 0, ttl: null };
			e.v += 1;
			if (e.ttl == null || e.ttl > Number(arg)) e.ttl = Number(arg);
			store.set(k, e);
			return [e.v, e.ttl];
		}
		if (script === rateLimit.DECR_SCRIPT) {
			const e = store.get(k);
			if (e && e.v > 0) return --e.v;
			return 0;
		}
		throw new Error('script lạ');
	});
	return {
		store,
		restore: () => Object.assign(redis, saved),
	};
};

// ─── H056 ────────────────────────────────────────────────────────────────────
test('H056: attemptLimiter đặt hạn cho khóa trong cùng lệnh với INCR (EXPIRE rời lỗi không còn khóa vĩnh viễn)', async () => {
	const fr = fakeRedis();
	try {
		assert.equal(await attempts.hit('h056', 'nv-001', 5, 3600), true);
		const [entry] = [...fr.store.values()];
		assert.ok(entry, 'bộ đếm phải nằm trên Redis');
		assert.equal(entry.v, 1);
		assert.equal(entry.ttl, 3600, 'khóa phải có hạn');
	} finally {
		fr.restore();
	}
});

test('H056: khóa sót lại không có hạn (từ mã cũ) được đặt lại hạn ở lần đếm sau', async () => {
	const fr = fakeRedis();
	try {
		await attempts.hit('h056b', 'nv-002', 5, 3600);
		const [k] = [...fr.store.keys()];
		fr.store.get(k).ttl = null; // giả lập khóa mất hạn
		await attempts.hit('h056b', 'nv-002', 5, 3600);
		assert.equal(fr.store.get(k).ttl, 3600);
	} finally {
		fr.restore();
	}
});

// ─── Đồng hồ máy chủ nhảy tới rồi lùi về (25/12/2026) ─────────────────────────
test('khóa có hạn dài hơn cửa sổ được đặt lại hạn: rateLimit, attemptLimiter hit và peek', async () => {
	const fr = fakeRedis();
	const stuck = 7 * 3600;
	try {
		const s = new rateLimit.RedisWithMemoryFallbackStore('iclock');
		s.init({ windowMs: 60_000, limit: 600 });
		fr.store.set('rl:iclock:10.0.0.1', { v: 900, ttl: stuck * 1000 });
		await s.increment('10.0.0.1');
		assert.equal(fr.store.get('rl:iclock:10.0.0.1').ttl, 60_000);

		await attempts.hit('clock', 'nv-1', 3, 3600);
		const [k] = [...fr.store.keys()].filter((x) => x.startsWith('limit:'));
		fr.store.set(k, { v: 1, ttl: stuck });
		await attempts.hit('clock', 'nv-1', 3, 3600);
		assert.equal(fr.store.get(k).ttl, 3600);

		// Đã hết lượt: chỉ còn peek chạm vào khóa
		fr.store.set(k, { v: 3, ttl: stuck });
		assert.equal(await attempts.peek('clock', 'nv-1', 3, 3600), false);
		assert.equal(fr.store.get(k).ttl, 3600);
	} finally {
		fr.restore();
	}
});

// ─── H053 ────────────────────────────────────────────────────────────────────
test('H053: peek chỉ đọc (không tiêu ngân sách), hit khi thất bại, reset khi chủ thật xác minh', async () => {
	for (let i = 0; i < 10; i++) assert.equal(await attempts.peek('h053', 'nv-777', 3, 3600), true);
	await attempts.hit('h053', 'nv-777', 3, 3600);
	await attempts.hit('h053', 'nv-777', 3, 3600);
	assert.equal(await attempts.peek('h053', 'nv-777', 3, 3600), true);
	await attempts.hit('h053', 'nv-777', 3, 3600);
	assert.equal(await attempts.peek('h053', 'nv-777', 3, 3600), false, 'đủ 3 lần thất bại ⇒ chặn');
	await attempts.reset('h053', 'nv-777');
	assert.equal(await attempts.peek('h053', 'nv-777', 3, 3600), true);
});

test('H053: scopedKey — dò từ 1 IP không tiêu ngân sách của chủ thật ở IP khác', async () => {
	const attacker = attempts.scopedKey('nv-888', '203.0.113.9');
	const owner = attempts.scopedKey('nv-888', '10.0.0.5');
	for (let i = 0; i < 4; i++) await attempts.hit('h053b', attacker, 3, 3600);
	assert.equal(await attempts.hit('h053b', attacker, 3, 3600), false);
	assert.equal(await attempts.hit('h053b', owner, 3, 3600), true);
});

// ─── H055 / H107 ─────────────────────────────────────────────────────────────
const fillJunk = (map, n, make) => {
	for (let i = 0; i < n; i++) map.set(`junk:${i}`, make());
};

test('H055: attemptLimiter dự phòng — rải đầy khóa rác không xóa bộ đếm của nạn nhân', async () => {
	attempts._memory.clear();
	const far = Date.now() + 3600_000;
	fillJunk(attempts._memory, attempts.MAX_MEMORY_KEYS - 1, () => ({ count: 1, expiresAt: far }));
	// Nạn nhân đã bị dò sai 3 lần (đủ trần 3)
	for (let i = 0; i < 3; i++) await attempts.hit('h055', 'cccd-nan-nhan', 3, 3600);
	// Kẻ tấn công thêm khóa mới ⇒ chạm trần
	await attempts.hit('h055', 'khoa-moi', 3, 3600);
	assert.ok(attempts._memory.size < attempts.MAX_MEMORY_KEYS);
	assert.equal(await attempts.hit('h055', 'cccd-nan-nhan', 3, 3600), false, 'vẫn bị chặn');
	attempts._memory.clear();
});

test('H055: mục đã hết hạn bị bỏ trước', async () => {
	attempts._memory.clear();
	const past = Date.now() - 1;
	fillJunk(attempts._memory, attempts.MAX_MEMORY_KEYS, () => ({ count: 1, expiresAt: past }));
	await attempts.hit('h055b', 'x', 3, 3600);
	assert.equal(attempts._memory.size, 1);
	attempts._memory.clear();
});

test('H107: oneTimeToken dự phòng — đầy trần không xóa dấu "đã dùng" của token còn hạn', async () => {
	oneTime._memory.clear();
	const far = Date.now() + 60_000;
	fillJunk(oneTime._memory, oneTime.MAX_MEMORY_KEYS - 1, () => far);
	assert.equal(await oneTime.consumeOnce('sse-ticket', 'jti-nan-nhan', 60), true);
	assert.equal(await oneTime.consumeOnce('sse-ticket', 'jti-moi', 60), true); // chạm trần
	assert.equal(
		await oneTime.consumeOnce('sse-ticket', 'jti-nan-nhan', 60),
		false,
		'không được dùng lại vé',
	);
	oneTime._memory.clear();
});

test('H107: loginShield dự phòng — đầy trần không xóa bộ đếm sai của username', async () => {
	shield._memory.clear();
	const far = Date.now() + 900_000;
	fillJunk(shield._memory, shield.MAX_MEMORY_KEYS - 4, () => ({ count: 1, expiresAt: far }));
	for (let i = 0; i < 3; i++)
		await shield.recordFailure({ ip: '10.7.0.1', username: 'bs-nan-nhan' });
	await shield.recordFailure({ ip: '10.7.0.99', username: 'nguoi-khac' }); // chạm trần
	assert.ok(shield._memory.size < shield.MAX_MEMORY_KEYS);
	const r = await shield.assess({ ip: '10.9.9.9', username: 'bs-nan-nhan' });
	assert.equal(r.bits, 8, 'username vẫn phải giải thử thách');
	shield._memory.clear();
});

test('H055/H107: đang chạy dự phòng thì ghi cảnh báo (tối đa 1 lần / phút mỗi nhãn)', async () => {
	_lastWarn.clear();
	const warns = [];
	const orig = logger.warn;
	logger.warn = (...a) => warns.push(a.join(' '));
	try {
		await attempts.hit('warn', 'a', 5, 60);
		await attempts.hit('warn', 'b', 5, 60);
		await oneTime.consumeOnce('warn', 'j1', 60);
		await shield.recordFailure({ ip: '10.8.0.1', username: 'w' });
	} finally {
		logger.warn = orig;
	}
	assert.equal(warns.filter((w) => w.includes('[attemptLimiter]')).length, 1);
	assert.equal(warns.filter((w) => w.includes('[oneTimeToken]')).length, 1);
	assert.equal(warns.filter((w) => w.includes('[loginShield]')).length, 1);
	shield._memory.clear();
});

// ─── H103 ────────────────────────────────────────────────────────────────────
const storeFor = (name, limit, workers) => {
	const s = new rateLimit.RedisWithMemoryFallbackStore(name, { workers });
	s.init({ windowMs: 60_000, limit });
	return s;
};

test('H103: limiter đăng nhập chia ngưỡng theo số worker khi Redis lỗi (4 worker, ngưỡng 10 ⇒ 3/worker)', async () => {
	const s = storeFor('login', 10, 4);
	const totals = [];
	for (let i = 0; i < 4; i++) totals.push((await s.increment('1.2.3.4')).totalHits);
	assert.ok(
		totals.slice(0, 3).every((t) => t <= 10),
		`3 lượt đầu còn trong ngưỡng: ${totals}`,
	);
	assert.ok(totals[3] > 10, `lượt thứ 4 trên 1 worker đã vượt: ${totals}`);
});

test('H103: ngưỡng nhỏ hơn số worker vẫn cho mỗi worker ≥ 1 lượt; limiter chống dội (api) không chia', async () => {
	const s = storeFor('forgotPassword', 2, 4);
	assert.ok((await s.increment('k')).totalHits <= 2);
	assert.ok((await s.increment('k')).totalHits > 2);
	const api = storeFor('api', 10, 4);
	for (let i = 0; i < 4; i++) await api.increment('k');
	assert.equal((await api.increment('k')).totalHits, 5);
});

test('H103: 1 tiến trình (không cluster) không chia ngưỡng', async () => {
	const s = storeFor('login', 10, 1);
	for (let i = 0; i < 9; i++) await s.increment('k');
	assert.equal((await s.increment('k')).totalHits, 10);
});

test('H103: increment trên Redis đặt hạn nguyên tử; decrement không đẩy khóa xuống âm', async () => {
	const fr = fakeRedis();
	try {
		const s = storeFor('login', 10, 4);
		const r = await s.increment('5.6.7.8');
		assert.equal(r.totalHits, 1);
		assert.equal(fr.store.get('rl:login:5.6.7.8').ttl, 60_000);
		// Lượt trước đó đếm ở bộ nhớ dự phòng, Redis vừa sống lại: khóa Redis chưa có
		await s.decrement('9.9.9.9');
		const e = fr.store.get('rl:login:9.9.9.9');
		assert.ok(!e || e.v >= 0, 'không được âm');
	} finally {
		fr.restore();
	}
});
