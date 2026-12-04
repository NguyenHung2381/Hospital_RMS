const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const logger = require('../config/logger');

// Mã hóa dữ liệu bí mật lưu trong DB (secret TOTP của 2FA) bằng AES-256-GCM.
// Mục đích: lộ riêng DB (bản sao lưu, SQL injection, người có quyền đọc bảng)
// không đủ để sinh mã 2FA của người dùng — cần thêm khóa nằm NGOÀI DB.
//
// Khóa: biến TOTP_ENC_KEY (64 ký tự hex) nếu có; không thì file
// <SECRETS_DIR>/totp.key (mặc định ./secrets — Docker: volume server_secrets),
// tự sinh ở lần chạy đầu. KHÔNG dẫn xuất từ JWT_SECRET: JWT secret được xoay
// định kỳ (scripts/rotate-jwt-secrets.sh), còn khóa này đổi là mọi secret 2FA
// đã lưu không giải mã được nữa. Mất file khóa = người dùng phải thiết lập lại
// 2FA → sao lưu volume server_secrets cùng DB.
//
// Định dạng bản mã:
//   v2:<base64(iv | tag | ct)> — có AAD = "rms:<mục đích>:<id>" (hardening H075): bản mã
//       gắn với mục đích (secret TOTP, secret tài khoản ký số, vân tay) và dòng sở hữu.
//       Người ghi được DB không chép bản mã sang dòng / mục đích khác được (vd secret ký
//       số của người A sang tài khoản ký của người B, secret TOTP giữa 2 tài khoản):
//       giải mã với ngữ cảnh khác ⇒ lỗi xác thực GCM.
//   v1:<base64(...)>           — bản cũ không AAD, CHỈ ĐỌC (giai đoạn chuyển tiếp).
//   chuỗi không tiền tố         — secret TOTP cũ chưa mã hóa, CHỈ ĐỌC.
// Nơi gọi mã hóa lại sang v2 ở lần dùng thành công kế tiếp; scripts/reencrypt-secrets.js
// chuyển hết 1 lần. Xong thì đặt SECRETBOX_REQUIRE_AAD=true: v1 / bản rõ bị từ chối
// (người ghi DB không hạ cấp được về bản không AAD hay bản rõ do chính họ đặt).
const PREFIX = 'v1:';
const PREFIX_V2 = 'v2:';
let _key = null;

// Mục đích của bản mã (phần đầu AAD) — danh sách đóng, gõ nhầm là lỗi ngay.
const BOX_PURPOSE = Object.freeze({
	TOTP: 'totp', // users.totp_secret — id = user id
	SIGNING_SECRET: 'signing-secret', // signing_accounts.secret_enc — id = id tài khoản
	FINGERPRINT: 'fingerprint', // trainee_fingerprints.template_enc — id = finger_index
	MAIL_ACCOUNT: 'mail-account', // mail_accounts.pass_enc — id = id tài khoản gửi
});
/** @type {Set<string>} */
const BOX_PURPOSES = new Set(Object.values(BOX_PURPOSE));

/** @param {{ purpose: string, id: string | number }} ctx */
const aadOf = (ctx) => {
	if (!ctx || !BOX_PURPOSES.has(ctx.purpose))
		throw new Error(`secretBox: mục đích bản mã không hợp lệ "${ctx?.purpose}"`);
	if (ctx.id === undefined || ctx.id === null || String(ctx.id) === '')
		throw new Error('secretBox: thiếu id gắn với bản mã');
	return Buffer.from(`rms:${ctx.purpose}:${String(ctx.id)}`, 'utf8');
};

const requireAad = () => process.env.SECRETBOX_REQUIRE_AAD === 'true';

const keyFile = () => path.resolve(process.env.SECRETS_DIR || 'secrets', 'totp.key');

const loadKey = () => {
	if (_key) return _key;
	const fromEnv = process.env.TOTP_ENC_KEY;
	if (fromEnv) {
		if (!/^[0-9a-fA-F]{64}$/.test(fromEnv))
			throw new Error('TOTP_ENC_KEY phải là 64 ký tự hex (32 byte)');
		_key = Buffer.from(fromEnv, 'hex');
		return _key;
	}
	const file = keyFile();
	if (!fs.existsSync(file)) {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		try {
			// 'wx' = chỉ tạo nếu chưa có — 2 tiến trình khởi động cùng lúc không ghi đè nhau
			fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
			logger.info(`🔑 Đã sinh khóa mã hóa secret 2FA tại ${file} — nhớ sao lưu cùng DB.`);
		} catch (err) {
			if (err.code !== 'EEXIST') throw err;
		}
	}
	const hex = fs.readFileSync(file, 'utf8').trim();
	if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error(`File khóa ${file} không hợp lệ`);
	_key = Buffer.from(hex, 'hex');
	return _key;
};

const isEncrypted = (value) =>
	typeof value === 'string' && (value.startsWith(PREFIX) || value.startsWith(PREFIX_V2));
/** Bản mã đã ở định dạng mới nhất (v2, có AAD) — false ⇒ nên mã hóa lại. */
const isCurrent = (value) => typeof value === 'string' && value.startsWith(PREFIX_V2);

/**
 * Mã hóa — luôn ra v2 gắn với ngữ cảnh (mục đích + id của dòng sở hữu).
 * @param {string} plain
 * @param {{ purpose: string, id: string | number }} ctx
 */
const encrypt = (plain, ctx) => {
	const aad = aadOf(ctx);
	const iv = crypto.randomBytes(12);
	const cipher = crypto.createCipheriv('aes-256-gcm', loadKey(), iv);
	cipher.setAAD(aad);
	const ct = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
	return PREFIX_V2 + Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64');
};

const open = (body, aad) => {
	const buf = Buffer.from(body, 'base64');
	// Ghim tag 16 byte: không có thì chuỗi bị cắt ngắn được kiểm bằng tag ngắn hơn (dễ giả mạo)
	const decipher = crypto.createDecipheriv('aes-256-gcm', loadKey(), buf.subarray(0, 12), {
		authTagLength: 16,
	});
	if (aad) decipher.setAAD(aad);
	decipher.setAuthTag(buf.subarray(12, 28));
	return Buffer.concat([decipher.update(buf.subarray(28)), decipher.final()]).toString('utf8');
};

/**
 * Giải mã theo ngữ cảnh. v2 sai ngữ cảnh (chép từ dòng / mục đích khác) ⇒ ném lỗi.
 * v1 và chuỗi chưa mã hóa (secret TOTP cũ) chỉ được đọc khi chưa bật SECRETBOX_REQUIRE_AAD —
 * nơi gọi mã hóa lại sang v2 ở lần dùng thành công kế tiếp (isCurrent).
 * @param {string} value
 * @param {{ purpose: string, id: string | number }} ctx
 * @param {{ allowLegacy?: boolean }} [opts] allowLegacy: đọc bản cũ bất kể
 *   SECRETBOX_REQUIRE_AAD — CHỈ cho công cụ mã hóa lại (scripts/reencrypt-secrets.js)
 */
const decrypt = (value, ctx, { allowLegacy = false } = {}) => {
	const aad = aadOf(ctx);
	if (isCurrent(value)) return open(value.slice(PREFIX_V2.length), aad);
	if (requireAad() && !allowLegacy)
		throw new Error('secretBox: bản mã không gắn ngữ cảnh (v1 / chưa mã hóa) bị từ chối');
	if (typeof value === 'string' && value.startsWith(PREFIX))
		return open(value.slice(PREFIX.length));
	return value;
};

// Băm có khóa (HMAC) cho mã ngắn (mã khôi phục 2FA ~40 bit, OTP 6 số): băm thường
// (sha256) để lộ DB là dò ngược được; có khóa bí mật ngoài DB thì không.
//
// Mỗi mục đích một khóa HMAC riêng (HKDF info = tên mục đích) — tách miền: băm
// của mục đích này không bao giờ khớp được ở bảng của mục đích khác. Mặc định
// 'backup-codes' (khóa duy nhất trước đây — mã khôi phục 2FA, vân tay chấm công
// đang lưu theo khóa này nên KHÔNG đổi).
const HASH_PURPOSE = Object.freeze({
	BACKUP_CODES: 'backup-codes',
	PASSWORD_RESET_OTP: 'password-reset-otp',
	REGISTRATION_EMAIL_OTP: 'registration-email-otp',
});
/** @type {Set<string>} */
const PURPOSES = new Set(Object.values(HASH_PURPOSE));
const _hashKeys = new Map();
/**
 * @param {string} value
 * @param {string} [purpose] một giá trị của HASH_PURPOSE (mặc định 'backup-codes')
 */
const keyedHash = (value, purpose = HASH_PURPOSE.BACKUP_CODES) => {
	if (!PURPOSES.has(purpose)) throw new Error(`keyedHash: mục đích không hợp lệ "${purpose}"`);
	let key = _hashKeys.get(purpose);
	if (!key) {
		key = Buffer.from(crypto.hkdfSync('sha256', loadKey(), 'rms', purpose, 32));
		_hashKeys.set(purpose, key);
	}
	return crypto.createHmac('sha256', key).update(value).digest('hex');
};

// Cho test
const reset = () => {
	_key = null;
	_hashKeys.clear();
};

module.exports = {
	encrypt,
	decrypt,
	isEncrypted,
	isCurrent,
	keyedHash,
	BOX_PURPOSE,
	HASH_PURPOSE,
	reset,
};
