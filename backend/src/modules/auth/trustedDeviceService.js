const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { v4: uuidv4 } = require('uuid');
const { getPool, sql, nowSql, dateAdd } = require('../../config/db');
const redis = require('../../config/redis');
const securityEvents = require('../audit/securityEventService');
const logger = require('../../config/logger');

// "Thiết bị quen" (OWASP — device cookie): trình duyệt đã đăng nhập thành công
// vào 1 tài khoản được cấp device token (client giữ trong localStorage, gửi
// kèm lúc đăng nhập). Khóa tạm tài khoản do sai mật khẩu chỉ chặn thiết bị
// LẠ — kẻ tấn công cố tình nhập sai để khóa tài khoản sẽ không chặn được chủ
// tài khoản đăng nhập trên máy quen. Thiết bị quen có bộ đếm sai riêng: sai
// quá ngưỡng thì bị thu hồi, các lần sai sau tính như thiết bị lạ.
// Không dùng MAC/IP: trình duyệt không đọc được MAC, còn IP/MAC đều giả được.
//
// Token là JWT tự chứa (không cần bảng mới): gắn mốc password_changed_at nên
// đổi/đặt lại mật khẩu là mọi device token cũ mất hiệu lực. Thu hồi do sai quá
// ngưỡng lưu ở security_events (event 'device_untrusted', target_id = did).
const DEVICE_TOKEN_TTL_DAYS = 180;
const DEVICE_TOKEN_PURPOSE = 'trusted_device';
const MAX_DEVICE_FAILED_ATTEMPTS = 10;
const MAX_TRACKED_DEVICES = 10000;

// Ký bằng khóa dẫn xuất riêng (không phải JWT_SECRET) — device token không
// bao giờ dùng được làm access token và ngược lại.
let _deviceKey = null;
const deviceKey = () => {
	if (!_deviceKey)
		_deviceKey = crypto
			.createHmac('sha256', process.env.JWT_SECRET)
			.update('rms-trusted-device')
			.digest();
	return _deviceKey;
};

const passwordStamp = (user) =>
	user.password_changed_at ? new Date(user.password_changed_at).getTime() : 0;

// Bộ đếm sai của thiết bị quen nằm trên Redis (dùng chung mọi worker / instance):
// trước đây mỗi worker đếm riêng trong bộ nhớ nên với N worker thiết bị được sai
// tới N × ngưỡng trước khi bị thu hồi. Redis lỗi thì đếm trong bộ nhớ tiến trình
// (như utils/loginShield.js) — không bao giờ bỏ đếm vì mất Redis.
// Hết hạn sau FAILURE_TTL_SEC kể từ lần sai gần nhất; đăng nhập đúng thì xóa.
const FAILURE_TTL_SEC = 30 * 24 * 60 * 60;
const failureKey = (did) => `td:fail:${did}`;

// Bộ nhớ dự phòng: Map giữ thứ tự chèn ⇒ chạm lại thì đưa xuống cuối, đầy thì bỏ
// mục ít được chạm nhất. Trước đây đầy là clear() toàn bộ — mọi bộ đếm đang dở
// (kể cả thiết bị sắp chạm ngưỡng) về 0 cùng lúc.
const lruSet = (map, key, value) => {
	map.delete(key);
	map.set(key, value);
	while (map.size > MAX_TRACKED_DEVICES) map.delete(map.keys().next().value);
};

const failedCounts = new Map(); // did → số lần sai liên tiếp (dự phòng khi Redis lỗi)
const revokedCache = new Map(); // did → true: đã thu hồi (cache của security_events)

const incrFailure = async (did) => {
	try {
		const key = failureKey(did);
		const [[err, n]] = await redis.multi().incr(key).expire(key, FAILURE_TTL_SEC).exec();
		if (err) throw err;
		return Number(n);
	} catch {
		const n = (failedCounts.get(did) || 0) + 1;
		lruSet(failedCounts, did, n);
		return n;
	}
};

const clearFailures = (did) => {
	failedCounts.delete(did);
	Promise.resolve()
		.then(() => redis.del(failureKey(did)))
		.catch(() => {
			/* Redis lỗi: đã xóa bản dự phòng ở trên */
		});
};

const isRevoked = async (did) => {
	if (revokedCache.has(did)) return true;
	const pool = await getPool();
	const result = await pool
		.request()
		.input('did', sql.VarChar(50), did)
		.input('days', sql.Int, DEVICE_TOKEN_TTL_DAYS + 1).query(`
			SELECT 1 AS revoked WHERE EXISTS (SELECT 1 FROM security_events
			WHERE event_type = 'device_untrusted' AND target_type = 'device'
				AND target_id = @did AND created_at > ${dateAdd('DAY', '-@days', nowSql)})
		`);
	if (!result.recordset.length) return false;
	lruSet(revokedCache, did, true);
	return true;
};

// Trả về { did } nếu token là thiết bị quen hợp lệ của đúng user này, ngược
// lại null (thiết bị lạ). Không bao giờ throw.
const verifyDeviceToken = async (token, user) => {
	if (typeof token !== 'string' || !token || token.length > 1000) return null;
	/** @type {any} payload JWT tự ký (purpose, pcs, did) */
	let decoded;
	try {
		decoded = jwt.verify(token, deviceKey(), { algorithms: ['HS256'] });
	} catch {
		return null;
	}
	if (
		decoded.purpose !== DEVICE_TOKEN_PURPOSE ||
		decoded.sub !== String(user.id) ||
		decoded.pcs !== passwordStamp(user) ||
		typeof decoded.did !== 'string'
	)
		return null;
	try {
		if (await isRevoked(decoded.did)) return null;
	} catch (err) {
		logger.error('❌ trusted device revoke check failed:', err.message);
		return null;
	}
	return { did: decoded.did };
};

// Cấp (hoặc gia hạn, giữ nguyên did) device token sau khi đăng nhập thành công.
const issueDeviceToken = (user, device = null) => {
	const did = device?.did || uuidv4();
	if (device?.did) clearFailures(did);
	return jwt.sign(
		{ sub: String(user.id), did, pcs: passwordStamp(user), purpose: DEVICE_TOKEN_PURPOSE },
		deviceKey(),
		{ algorithm: 'HS256', expiresIn: `${DEVICE_TOKEN_TTL_DAYS}d` },
	);
};

// Sai mật khẩu / mã 2FA trên thiết bị quen: tăng bộ đếm của riêng thiết bị,
// đủ ngưỡng thì thu hồi (không khóa tài khoản).
const recordDeviceFailure = async (device, user, ip, reason) => {
	const count = await incrFailure(device.did);
	if (count < MAX_DEVICE_FAILED_ATTEMPTS) return;
	lruSet(revokedCache, device.did, true);
	// Nhiều request sai cùng lúc vượt ngưỡng: chỉ lượt chạm đúng ngưỡng ghi sự kiện
	if (count > MAX_DEVICE_FAILED_ATTEMPTS) return;
	await securityEvents.log({
		eventType: 'device_untrusted',
		actorId: user.id,
		targetType: 'device',
		targetId: device.did,
		ip,
		detail: `Thu hồi thiết bị quen của ${user.username} sau ${MAX_DEVICE_FAILED_ATTEMPTS} lần ${reason} liên tiếp`,
	});
};

module.exports = {
	MAX_DEVICE_FAILED_ATTEMPTS,
	MAX_TRACKED_DEVICES,
	verifyDeviceToken,
	issueDeviceToken,
	recordDeviceFailure,
};
