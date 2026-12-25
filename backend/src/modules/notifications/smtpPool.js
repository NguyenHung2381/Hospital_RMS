const crypto = require('crypto');
const redis = require('../../config/redis');
const logger = require('../../config/logger');
const { makeRoom, warnFallback } = require('../../utils/memoryFallback');

const { TASK_KEYS, DEFAULT_TASK } = require('./mailTasks');

// Bể nhiều tài khoản gửi (giải pháp TẠM khi chưa có máy chủ mail riêng — mỗi tài khoản
// Gmail chỉ gửi được ~500 người nhận / 24 giờ). Tài khoản khai ở Cấu hình hệ thống → Email →
// Tài khoản gửi (bảng mail_accounts); tài khoản SMTP_USER của cấu hình vẫn gửi việc chung.
// Mọi tài khoản dùng chung host/port/kiểu kết nối.
//   - Mỗi tài khoản đảm nhận các việc được tick (OTP, thông báo chung…) — xem resolveRoute.
//   - Xoay vòng lần lượt các tài khoản của việc; tài khoản đã gửi đủ hạn mức người nhận
//     trong 24 giờ thì bỏ qua tới khi hết cửa sổ.
//   - Gmail báo hết hạn mức / tạm chặn / sai mật khẩu ⇒ cho tài khoản đó nghỉ một thời gian
//     và gửi lại NGAY bằng tài khoản kế tiếp (email không bị mất).
//   - Bộ đếm + trạng thái nghỉ để ở Redis (dùng chung cho mọi worker của src/cluster.js);
//     Redis chết thì mỗi worker tự đếm trong bộ nhớ (giới hạn lỏng hơn, có cảnh báo log).

const DAY_SEC = 24 * 60 * 60;
// Gmail miễn phí ~500 người nhận / 24 giờ — chừa khoảng an toàn cho thư gửi tay từ hộp thư.
const DEFAULT_DAILY_LIMIT = 400;
// Thời gian cho tài khoản nghỉ theo loại lỗi (giây)
const COOLDOWN_SEC = {
	quota: DAY_SEC, // 550 5.4.5 Daily user sending limit exceeded
	throttled: 15 * 60, // 421/454 4.7.x — Gmail tạm hãm tốc độ
	auth: 60 * 60, // 535 sai app password / tài khoản bị khóa — cần người sửa
};

/**
 * Tài khoản trong bể. host/port/secure: máy chủ SMTP riêng của tài khoản (host rỗng = Gmail);
 * isMain: tài khoản SMTP_USER của cấu hình — gửi qua máy chủ SMTP_HOST của cấu hình.
 * @typedef {{ user: string, pass: string, tasks?: string[], dailyLimit?: number | null,
 *   host?: string | null, port?: number | null, secure?: string, isMain?: boolean }} PoolAccount
 */

// Tài khoản khai ở bảng trước (mang danh sách việc), rồi tài khoản SMTP_USER của cấu hình
// (làm việc chung); trùng địa chỉ thì giữ bản ở bảng.
/**
 * @param {{ user?: string, pass?: string, host?: string } | null | undefined} main
 * @param {PoolAccount[]} extra
 * @returns {PoolAccount[]}
 */
const buildAccounts = (main, extra = []) => {
	const seen = new Set();
	const list = [];
	const mainAcc =
		main?.user && main?.pass
			? [{ user: main.user, pass: main.pass, tasks: [], isMain: true, host: main.host || null }]
			: [];
	for (const acc of [...extra, ...mainAcc]) {
		const k = acc.user.toLowerCase();
		if (seen.has(k)) continue;
		seen.add(k);
		list.push(acc);
	}
	return list;
};

// Tài khoản chính gửi qua dịch vụ khác Gmail (Mailjet, Brevo…): không đặt trần — hạn mức theo gói
// dịch vụ, chạm trần thì máy chủ trả lỗi quota và tài khoản tự nghỉ. Trần 400 chỉ hợp với Gmail.
/** @param {string | null | undefined} host */
const isGmailHost = (host) => !host || /(^|\.)(gmail|googlemail)\.com$/i.test(host);
/** @param {Partial<PoolAccount>} acc @returns {number} Infinity = không giới hạn */
const limitOf = (acc) => {
	if (Number.isInteger(acc.dailyLimit) && acc.dailyLimit > 0) return acc.dailyLimit;
	return acc.isMain && !isGmailHost(acc.host) ? Infinity : DEFAULT_DAILY_LIMIT;
};

const countRecipients = (...fields) =>
	fields
		.flatMap((f) => (Array.isArray(f) ? f : String(f || '').split(',')))
		.filter((s) => String(s).trim()).length || 1;

// ── Trạng thái: Redis, dự phòng bộ nhớ ─────────────────────────────────────────
// Khóa băm địa chỉ — Redis/log không chứa tên tài khoản.
const keyOf = (kind, user) =>
	`mailpool:${kind}:${crypto.createHash('sha256').update(user.toLowerCase()).digest('hex').slice(0, 24)}`;

const memory = new Map(); // key → { value, expiresAt }
const MAX_MEMORY_KEYS = 1000;
const memGet = (k) => {
	const e = memory.get(k);
	if (!e) return null;
	if (e.expiresAt <= Date.now()) {
		memory.delete(k);
		return null;
	}
	return e.value;
};
const memSet = (k, value, ttlSec) => {
	makeRoom(memory, MAX_MEMORY_KEYS, (e) => e.expiresAt);
	memory.set(k, { value, expiresAt: Date.now() + ttlSec * 1000 });
};

// INCRBY + đặt hạn nguyên tử: cửa sổ 24 giờ tính từ lần gửi đầu tiên của tài khoản.
const ADD_SCRIPT = `
local c = redis.call('INCRBY', KEYS[1], ARGV[1])
if c == tonumber(ARGV[1]) or redis.call('TTL', KEYS[1]) < 0 then
	redis.call('EXPIRE', KEYS[1], ARGV[2])
end
return c`;

const addSent = async (user, n) => {
	const k = keyOf('sent', user);
	try {
		return Number(await redis.eval(ADD_SCRIPT, 1, k, n, DAY_SEC));
	} catch (err) {
		warnFallback('smtpPool', err);
		const e = memory.get(k);
		const now = Date.now();
		if (e && e.expiresAt > now) {
			e.value += n;
			return e.value;
		}
		memSet(k, n, DAY_SEC);
		return n;
	}
};

const getSent = async (user) => {
	const k = keyOf('sent', user);
	try {
		return Number(await redis.get(k)) || 0;
	} catch (err) {
		warnFallback('smtpPool', err);
		return Number(memGet(k)) || 0;
	}
};

const isResting = async (user) => {
	const k = keyOf('off', user);
	try {
		return (await redis.exists(k)) === 1;
	} catch (err) {
		warnFallback('smtpPool', err);
		return memGet(k) !== null;
	}
};

const rest = async (user, kind) => {
	const ttl = COOLDOWN_SEC[kind];
	if (!ttl) return;
	const k = keyOf('off', user);
	memSet(k, kind, ttl); // giữ cả bản bộ nhớ — Redis lỗi ngay sau đó vẫn không dùng lại
	try {
		await redis.set(k, kind, 'EX', ttl);
	} catch (err) {
		warnFallback('smtpPool', err);
	}
};

// Tài khoản đang nghỉ vì lỗi gì, tới khi nào (null = không nghỉ) — cho màn cấu hình.
const restInfo = async (user) => {
	const k = keyOf('off', user);
	try {
		const [kind, ttl] = await Promise.all([redis.get(k), redis.ttl(k)]);
		return kind ? { kind, until: new Date(Date.now() + Math.max(0, ttl) * 1000) } : null;
	} catch (err) {
		warnFallback('smtpPool', err);
		const e = memory.get(k);
		return e && e.expiresAt > Date.now() ? { kind: e.value, until: new Date(e.expiresAt) } : null;
	}
};

/** Số người nhận đã gửi trong 24 giờ + trạng thái nghỉ của một tài khoản. @param {Omit<PoolAccount, 'pass'>} acc */
const statusOf = async (acc) => {
	const [sent, resting] = await Promise.all([getSent(acc.user), restInfo(acc.user)]);
	const limit = limitOf(acc);
	return { sent_24h: sent, daily_limit: Number.isFinite(limit) ? limit : null, resting };
};

// Sửa mật khẩu / bật lại tài khoản ⇒ cho dùng lại ngay, không chờ hết thời gian nghỉ.
const clearRest = async (user) => {
	const k = keyOf('off', user);
	memory.delete(k);
	try {
		await redis.del(k);
	} catch (err) {
		warnFallback('smtpPool', err);
	}
};

// ── Phân loại lỗi SMTP (nodemailer: err.code, err.responseCode, err.response) ──
//   quota / throttled / auth → tài khoản này có vấn đề: cho nghỉ, thử tài khoản khác
//   recipient → địa chỉ nhận sai: tài khoản nào gửi cũng lỗi, dừng
//   network   → không tới được máy chủ: tài khoản nào cũng vậy, dừng
//   other     → không rõ: thử tài khoản khác nhưng không cho nghỉ
const classify = (err) => {
	const text = String(err?.response || err?.message || '');
	const rc = Number(err?.responseCode) || 0;
	if (/5\.4\.5|sending limit|quota|limit exceeded/i.test(text)) return 'quota';
	if (err?.code === 'EAUTH' || rc === 534 || rc === 535) return 'auth';
	if ([421, 450, 451, 452, 454].includes(rc) || /4\.7\.\d|try again later|too many/i.test(text))
		return 'throttled';
	if (/5\.1\.\d|5\.5\.2|recipient|no such user|does not exist/i.test(text)) return 'recipient';
	if (['ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'EDNS', 'ECONNREFUSED'].includes(err?.code))
		return 'network';
	return 'other';
};

const REASON = {
	quota: 'hết hạn mức gửi trong ngày',
	throttled: 'bị Gmail tạm hãm',
	auth: 'sai tài khoản / app password',
};

// Vòng xoay của worker, riêng cho từng nhóm tài khoản — mỗi lần gửi bắt đầu từ tài khoản kế tiếp.
const cursors = new Map();
const nextStart = (accounts) => {
	const k = accounts.map((a) => a.user).join(',');
	const c = cursors.get(k) || 0;
	cursors.set(k, c + 1);
	return c % accounts.length;
};

/**
 * Gửi qua bể tài khoản. sendWith(account) thực hiện gửi thật (dựng transport + sendMail).
 * Ném lỗi cuối cùng nếu không tài khoản nào gửi được.
 * @param {PoolAccount[]} accounts
 * @param {number} recipients
 * @param {(account: PoolAccount) => Promise<unknown>} sendWith
 */
const deliver = async (accounts, recipients, sendWith) => {
	if (!accounts.length) throw new Error('Chưa cấu hình tài khoản gửi email');
	const start = nextStart(accounts);
	let lastErr = null;
	let skipped = 0;
	for (let i = 0; i < accounts.length; i++) {
		const acc = accounts[(start + i) % accounts.length];
		if (await isResting(acc.user)) {
			skipped++;
			continue;
		}
		// Kiểm trước (đọc) rồi mới cộng khi gửi được: lần gửi lỗi không tiêu hạn mức.
		if ((await getSent(acc.user)) + recipients > limitOf(acc)) {
			skipped++;
			continue;
		}
		try {
			const info = await sendWith(acc);
			await addSent(acc.user, recipients);
			return { info, account: acc.user };
		} catch (err) {
			lastErr = err;
			const kind = classify(err);
			if (kind === 'recipient' || kind === 'network') throw err;
			if (REASON[kind]) {
				await rest(acc.user, kind);
				logger.warn(
					`[mail] Tài khoản gửi ${acc.user} ${REASON[kind]} — tạm nghỉ ${Math.round(COOLDOWN_SEC[kind] / 60)} phút, chuyển tài khoản khác.`,
				);
			} else {
				logger.warn(`[mail] Gửi qua ${acc.user} lỗi (${err?.code || 'lỗi'}) — thử tài khoản khác.`);
			}
		}
	}
	// exhausted: cả nhóm đã thử hết vì lỗi của tài khoản (không phải lỗi địa chỉ nhận / mạng)
	// ⇒ deliverFor được phép chuyển sang nhóm dự phòng
	if (lastErr) {
		lastErr.exhausted = true;
		throw lastErr;
	}
	const e = new Error(
		`Mọi tài khoản gửi email đều đã đạt hạn mức người nhận/24 giờ hoặc đang tạm nghỉ (${skipped}/${accounts.length}) — thêm tài khoản gửi hoặc chờ.`,
	);
	Object.assign(e, { code: 'EPOOLEXHAUSTED', exhausted: true });
	throw e;
};

// ── Phân công tài khoản theo việc ──────────────────────────────────────────────
// Mỗi tài khoản có danh sách việc (tasks). Gửi thư cho việc X:
//   - Có tài khoản tick X ⇒ chỉ gửi qua các tài khoản đó; tất cả hết hạn mức / lỗi thì chuyển
//     sang nhóm việc chung để thư không bị mất.
//   - Không ai tick X ⇒ gửi qua nhóm việc chung.
// Nhóm việc chung = tài khoản không tick việc nào, hoặc tick "Các việc chưa giao riêng"
// (DEFAULT); không có tài khoản nào như vậy thì dùng cả bể.
// Tài khoản chỉ tick việc riêng (vd chỉ OTP) không bị việc khác dùng tới — thông báo hàng loạt
// không làm cạn hạn mức của tài khoản OTP.
/**
 * @param {PoolAccount[]} accounts
 * @param {string | undefined} key  mã việc (OTP, BROADCAST…); không có = việc chung
 */
const resolveRoute = (accounts, key) => {
	const tasksOf = (a) => a.tasks ?? [];
	const general = accounts.filter((a) => !tasksOf(a).length || tasksOf(a).includes(DEFAULT_TASK));
	const fallbackSet = general.length ? general : accounts;
	const assigned =
		key && TASK_KEYS.includes(key) ? accounts.filter((a) => tasksOf(a).includes(key)) : [];
	if (!assigned.length) return { primary: fallbackSet, fallback: [] };
	return { primary: assigned, fallback: fallbackSet.filter((a) => !assigned.includes(a)) };
};

// Gửi cho một việc: nhóm được giao trước, hết thì nhóm mặc định.
/**
 * @param {PoolAccount[]} accounts
 * @param {string | undefined} key
 * @param {number} recipients
 * @param {(account: PoolAccount) => Promise<unknown>} sendWith
 */
const deliverFor = async (accounts, key, recipients, sendWith) => {
	const { primary, fallback } = resolveRoute(accounts, key);
	try {
		return await deliver(primary, recipients, sendWith);
	} catch (err) {
		if (!fallback.length || !err?.exhausted) throw err;
		logger.warn(
			`[mail] Các tài khoản giao cho việc ${key} không gửi được (${err.code || 'lỗi'}) — chuyển sang tài khoản mặc định.`,
		);
		return deliver(fallback, recipients, sendWith);
	}
};

module.exports = {
	buildAccounts,
	isGmailHost,
	statusOf,
	clearRest,
	countRecipients,
	classify,
	deliver,
	deliverFor,
	resolveRoute,
	DEFAULT_DAILY_LIMIT,
	COOLDOWN_SEC,
	_memory: memory,
	_resetCursor: () => {
		cursors.clear();
	},
};
