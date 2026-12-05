// OTP xác minh email trước khi gửi form đăng ký khóa đào tạo liên tục (cổng công khai).
//
//   issue    → lưu mã 6 số (băm) ở registration_email_otps, gửi mail nền, trả challenge_id
//   verify   → đúng mã ⇒ email_token (JWT 30 phút, khóa ký riêng 'registration-email')
//   readToken → payload { eh: sha256(email), sid?: staff_user_id } để đối chiếu lúc đăng ký
//
// Bảng chỉ lưu băm email (không lưu email gốc); token cũng chỉ mang băm. Mô phỏng
// passwordResetService: mã băm có khóa, giữ chỗ lượt thử nguyên tử, giới hạn lượt
// thử mỗi mã, chờ giữa 2 lần xin mã, gửi mail không chờ (thời gian phản hồi không
// phụ thuộc SMTP). Ai được xin mã cho email nào do cổng công khai quyết định.
const crypto = require('crypto');
const {
	getPool,
	sql,
	utcNowSql,
	dateAdd,
	updateReturning,
	queryBatch,
} = require('../../../config/db');
const mailService = require('../../notifications/mailService');
const trainingCenter = require('../trainingCenter');
const systemSettingService = require('../../settings/systemSettingService');
const secretBox = require('../../../utils/secretBox');
const { signToken, verifyToken } = require('../../../utils/keys');
const { consumeOnce } = require('../../../utils/oneTimeToken');
const { maskEmail } = require('../../../utils/maskEmail');
const { httpError } = require('../../../utils/httpError');
const logger = require('../../../config/logger');

const OTP_TTL_MIN = 10;
const RESEND_COOLDOWN_SEC = 60;
const MAX_ATTEMPTS = 5; // mỗi mã
const TOKEN_TTL = '30m';
// Giữ dấu "đã dùng" lâu hơn hạn token một chút (token hết hạn thì tự bị từ chối)
const TOKEN_TTL_SEC = 30 * 60 + 60;
const TOKEN_PURPOSE = 'registration-email';

// Mã băm bằng khóa HMAC riêng của OTP đăng ký (secretBox.HASH_PURPOSE) — trước đây
// dùng chung khóa với mã khôi phục 2FA ('backup-codes').
const HASH_PURPOSE = secretBox.HASH_PURPOSE.REGISTRATION_EMAIL_OTP;
const hashCode = (code) => secretBox.keyedHash(String(code ?? ''), HASH_PURPOSE);
// Chuyển tiếp: mã cấp trước bản này (bản cũ còn chạy lúc triển khai) lưu băm theo
// khóa cũ. Mã sống OTP_TTL_MIN phút ⇒ chỉ nhận dạng cũ trong 2 × TTL kể từ lúc
// tiến trình khởi động; sau đó dòng cũ chắc chắn đã hết hạn, chỉ còn khóa mới.
const LEGACY_HASH_UNTIL = Date.now() + 2 * OTP_TTL_MIN * 60 * 1000;
const sameHash = (a, b) => {
	const x = Buffer.from(a);
	const y = Buffer.from(String(b));
	return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const codeMatches = (storedHash, code) =>
	sameHash(hashCode(code), storedHash) ||
	(Date.now() < LEGACY_HASH_UNTIL && sameHash(secretBox.keyedHash(String(code ?? '')), storedHash));

const normalizeEmail = (email) =>
	String(email ?? '')
		.trim()
		.toLowerCase();
// Khớp cột email_hash char(64): sha256 email chữ thường (không khóa — chỉ để so khớp)
const hashEmail = (email) =>
	crypto.createHash('sha256').update(normalizeEmail(email)).digest('hex');

// Mặc định bật; Cấu hình hệ thống TRAINING_REGISTRATION_EMAIL_OTP = 'false' ⇒ tắt
const isRequired = async () =>
	(await systemSettingService.getValue('TRAINING_REGISTRATION_EMAIL_OTP')) !== 'false';

const invalidOtp = () =>
	httpError(400, 'Mã xác minh không đúng hoặc đã hết hạn. Vui lòng xin mã mới.');

const deliver = async (email, code) => {
	await mailService.send({
		to: email,
		subject: trainingCenter.subjectOf('Mã xác minh email đăng ký khóa đào tạo'),
		html: mailService.renderRegistrationOtpEmail({
			code,
			ttlMin: OTP_TTL_MIN,
			contact: await trainingCenter.contactOf(),
		}),
		attachments: [mailService.LOGO_ATTACHMENT],
		route: 'OTP',
	});
	// Chỉ cho dev (giống quên mật khẩu): production không bao giờ ghi mã ra log
	if (process.env.NODE_ENV !== 'production' && !(await mailService.isEnabled()))
		logger.info(`[registration-otp] ${maskEmail(email) ?? '(email)'}: ${code}`);
};

/**
 * Cấp mã OTP cho 1 email. Phản hồi luôn cùng hình dạng; xin lại quá sớm ⇒ 429.
 * @param {{ email: string, staffUserId?: string | null }} target email nhận mã (nội viện:
 *   email trong hồ sơ nhân sự nếu có email thật — người gọi đã chọn)
 * @returns {Promise<{ challenge_id: string, to_masked: string | null, ttl_min: number }>}
 */
const issue = async ({ email, staffUserId = null }) => {
	const emailHash = hashEmail(email);
	const pool = await getPool();
	const recent = (
		await pool
			.request()
			.input('h', sql.Char(64), emailHash)
			.input('sec', sql.Int, RESEND_COOLDOWN_SEC)
			.query(
				`SELECT 1 AS x FROM registration_email_otps WHERE email_hash = @h AND created_at > ${dateAdd('SECOND', '-@sec', utcNowSql)}`,
			)
	).recordset[0];
	if (recent)
		throw httpError(
			429,
			`Vừa gửi mã tới email này. Vui lòng chờ ${RESEND_COOLDOWN_SEC} giây rồi xin lại.`,
		);

	const challengeId = crypto.randomBytes(16).toString('hex');
	const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
	// Mã cũ của email này bị thay — mỗi email chỉ 1 mã còn hiệu lực
	await queryBatch(
		pool
			.request()
			.input('id', sql.VarChar(32), challengeId)
			.input('h', sql.Char(64), emailHash)
			.input('sid', sql.VarChar(20), staffUserId || null)
			.input('code_hash', sql.Char(64), hashCode(code))
			.input('min', sql.Int, OTP_TTL_MIN),
		[
			'DELETE FROM registration_email_otps WHERE email_hash = @h',
			`INSERT INTO registration_email_otps (id, email_hash, staff_user_id, code_hash, expires_at)
			 VALUES (@id, @h, @sid, @code_hash, ${dateAdd('MINUTE', '@min', utcNowSql)})`,
		],
	);

	// Gửi nền, không chờ SMTP
	deliver(email, code).catch((err) =>
		logger.error('❌ Gửi mã xác minh email đăng ký thất bại:', err.message),
	);
	return { challenge_id: challengeId, to_masked: maskEmail(email), ttl_min: OTP_TTL_MIN };
};

/**
 * Đổi mã đúng lấy email_token. Sai mã / hết hạn / hết lượt / mã đã dùng ⇒ cùng 1 lỗi 400.
 * @param {string} challengeId
 * @param {string} code
 * @returns {Promise<{ email_token: string }>}
 */
const verify = async (challengeId, code) => {
	if (!/^[a-f0-9]{32}$/.test(String(challengeId ?? ''))) throw invalidOtp();
	const pool = await getPool();
	// Giữ chỗ 1 lượt thử NGUYÊN TỬ trước khi so mã (nhiều request cùng lúc không vượt MAX_ATTEMPTS)
	const row = (
		await pool
			.request()
			.input('id', sql.VarChar(32), challengeId)
			.input('max', sql.Int, MAX_ATTEMPTS)
			.query(
				updateReturning(
					'UPDATE registration_email_otps SET attempts = attempts + 1',
					`id = @id AND attempts < @max AND expires_at > ${utcNowSql}`,
					'id, email_hash, staff_user_id, code_hash',
				),
			)
	).recordset[0];
	if (!row) throw invalidOtp();

	if (!codeMatches(row.code_hash, code)) throw invalidOtp();

	// Mã chỉ dùng 1 lần
	await pool
		.request()
		.input('id', sql.VarChar(32), challengeId)
		.query('DELETE FROM registration_email_otps WHERE id = @id');

	const payload = { eh: row.email_hash, jti: crypto.randomBytes(8).toString('hex') };
	if (row.staff_user_id) payload.sid = row.staff_user_id;
	return { email_token: signToken(TOKEN_PURPOSE, payload, TOKEN_TTL) };
};

/**
 * @param {unknown} token
 * @returns {{ eh: string, sid: string | null, jti: string | null } | null} null khi thiếu /
 *   sai chữ ký / hết hạn
 */
const readToken = (token) => {
	if (typeof token !== 'string' || !token || token.length > 2000) return null;
	try {
		const p = verifyToken(TOKEN_PURPOSE, token);
		if (typeof p.eh !== 'string' || !/^[a-f0-9]{64}$/.test(p.eh)) return null;
		return {
			eh: p.eh,
			sid: typeof p.sid === 'string' ? p.sid : null,
			jti: typeof p.jti === 'string' && p.jti ? p.jti : null,
		};
	} catch {
		return null;
	}
};

/**
 * Tiêu thụ email_token: mỗi token chứng minh email cho ĐÚNG 1 lần đăng ký / bổ sung hồ
 * sơ (không dùng lại cho nhiều bản đăng ký trong 30 phút). Gọi ngay trước bước ghi,
 * SAU khi đã đối chiếu email (tokenMatchesEmail) và kiểm tra dữ liệu — lỗi nhập liệu
 * không làm mất token. Đọc thử thông tin (điền sẵn hồ sơ nội viện) thì KHÔNG gọi.
 * @param {{ eh?: string, sid?: string | null, jti?: string | null } | null | undefined} proof
 *   kết quả readToken
 * @returns {Promise<boolean>} false = token thiếu jti hoặc đã được dùng
 */
const consumeToken = async (proof) =>
	!!proof?.jti && consumeOnce(TOKEN_PURPOSE, proof.jti, TOKEN_TTL_SEC);

const ALREADY_USED =
	'Mã xác minh email đã được dùng cho một lần gửi trước. Vui lòng xác minh email lại.';

/** So băm email của token với 1 email (thời gian không phụ thuộc vị trí sai). */
const tokenMatchesEmail = (proof, email) => {
	if (!proof || !email) return false;
	const a = Buffer.from(proof.eh);
	const b = Buffer.from(hashEmail(email));
	return a.length === b.length && crypto.timingSafeEqual(a, b);
};

// Job dọn dữ liệu (accountMaintenanceJob): mã hết hạn mà không dùng thì nằm lại mãi.
// expires_at là timestamptz ⇒ so với new Date() (thời điểm thật).
const purgeExpired = async (pool) => {
	const r = await (pool || (await getPool()))
		.request()
		.input('now', sql.DateTime2, new Date())
		.query('DELETE FROM registration_email_otps WHERE expires_at < @now');
	return r.rowsAffected?.[0] ?? 0;
};

module.exports = {
	issue,
	verify,
	readToken,
	consumeToken,
	ALREADY_USED,
	tokenMatchesEmail,
	hashEmail,
	normalizeEmail,
	isRequired,
	purgeExpired,
	OTP_TTL_MIN,
	RESEND_COOLDOWN_SEC,
	MAX_ATTEMPTS,
};
