const crypto = require('crypto');
const {
	getPool,
	sql,
	nowSql,
	utcNowSql,
	dateAdd,
	updateReturning,
	queryBatch,
} = require('../../config/db');
const mailService = require('../notifications/mailService');
const secretBox = require('../../utils/secretBox');
const credentialService = require('./credentialService');
const systemSettingService = require('../settings/systemSettingService');
const { bumpTokenVersion } = require('./sessionVersion');
const { checkPassword } = require('../../utils/passwordPolicy');
const { httpError } = require('../../utils/httpError');
const logger = require('../../config/logger');

const securityEvents = require('../audit/securityEventService');

const OTP_TTL_MIN = 10;
const RESEND_COOLDOWN_SEC = 60;
const MAX_ATTEMPTS = 5; // mỗi mã
// Tổng số lần nhập sai (mọi mã) của 1 tài khoản trong 24h. Chỉ giới hạn theo
// mã là không đủ: cứ RESEND_COOLDOWN_SEC giây là xin được mã mới với bộ đếm về
// 0 — rải qua nhiều IP thì dò được ~7.200 mã/ngày (≈0,7% trúng/ngày). Đếm event
// 'password_reset_failed' ở security_events (giống lockMinutesFor), đủ ngưỡng
// thì ngừng cấp mã và ngừng nhận mã cho tới khi cửa sổ 24h trôi qua.
const MAX_DAILY_FAILURES = 10;
const FAILURE_EVENT = 'password_reset_failed';

// Mã băm bằng khóa HMAC riêng của OTP quên mật khẩu (secretBox.HASH_PURPOSE) — trước
// đây dùng chung khóa với mã khôi phục 2FA ('backup-codes'). Chuyển tiếp: mã cấp
// trước bản này lưu theo khóa cũ; mã sống OTP_TTL_MIN phút nên chỉ nhận dạng cũ
// trong 2 × TTL kể từ lúc tiến trình khởi động.
const hashCode = (code) =>
	secretBox.keyedHash(String(code), secretBox.HASH_PURPOSE.PASSWORD_RESET_OTP);
const LEGACY_HASH_UNTIL = Date.now() + 2 * OTP_TTL_MIN * 60 * 1000;
const sameHash = (a, b) => {
	const x = Buffer.from(a);
	const y = Buffer.from(String(b));
	return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const codeMatches = (storedHash, code) =>
	sameHash(hashCode(code), storedHash) ||
	(Date.now() < LEGACY_HASH_UNTIL && sameHash(secretBox.keyedHash(String(code)), storedHash));

const recentFailures = async (pool, userId) =>
	(
		await pool
			.request()
			.input('type', sql.VarChar(50), FAILURE_EVENT)
			.input('id', sql.VarChar(50), userId).query(`
				SELECT COUNT(*) AS n FROM security_events
				WHERE event_type = @type AND target_id = @id
					AND created_at > ${dateAdd('HOUR', -24, nowSql)}
			`)
	).recordset[0].n;

// Admin tắt ở Cấu hình hệ thống → khóa cả xin mã lẫn đặt lại (mặc định bật).
const assertEnabled = async () => {
	if ((await systemSettingService.getValue('PASSWORD_RESET_ENABLED')) === 'false') {
		throw httpError(403, 'Chức năng quên mật khẩu đang tắt, vui lòng liên hệ quản trị viên');
	}
};

const invalidOtp = () => ({ statusCode: 400, message: 'Mã OTP không đúng hoặc đã hết hạn' });

// `login` là username hoặc email (có "@"), giống ô đăng nhập. users.email chưa
// UNIQUE: email dùng chung nhiều tài khoản thì không biết là ai → coi như không có.
const findActiveUser = async (pool, login) => {
	const rows = (
		await pool.request().input('login', sql.VarChar(100), login)
			.query(`SELECT id, username, full_name, email FROM users
				WHERE ${login.includes('@') ? 'email' : 'username'} = @login AND is_active = 'true'
				ORDER BY id OFFSET 0 ROWS FETCH NEXT 2 ROWS ONLY`)
	).recordset;
	return rows.length === 1 ? rows[0] : null;
};

// Luôn trả thành công dù tài khoản/email không tồn tại — không để dò username.
// Mail tắt (MAIL_ENABLED != true) thì mã chỉ có trong log server (dev).
const requestOtp = async (login) => {
	await assertEnabled();
	const pool = await getPool();
	const user = await findActiveUser(pool, login);
	if (!user?.email) return;

	// Chống spam mail: chỉ cấp mã mới sau RESEND_COOLDOWN_SEC giây
	const recent = (
		await pool
			.request()
			.input('id', sql.VarChar(20), user.id)
			.input('sec', sql.Int, RESEND_COOLDOWN_SEC)
			.query(
				`SELECT 1 AS x FROM password_reset_otps WHERE user_id = @id AND created_at > ${dateAdd('SECOND', '-@sec', utcNowSql)}`,
			)
	).recordset[0];
	if (recent) return;
	if ((await recentFailures(pool, user.id)) >= MAX_DAILY_FAILURES) return;

	const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
	await queryBatch(
		pool
			.request()
			.input('id', sql.VarChar(20), user.id)
			.input('hash', sql.Char(64), hashCode(code))
			.input('min', sql.Int, OTP_TTL_MIN),
		[
			`DELETE FROM password_reset_otps WHERE user_id = @id`,
			`INSERT INTO password_reset_otps (user_id, code_hash, expires_at)
			VALUES (@id, @hash, ${dateAdd('MINUTE', '@min', utcNowSql)})`,
		],
	);

	// Gửi nền, KHÔNG chờ: SMTP mất hàng trăm ms – vài giây và chỉ chạy khi tài
	// khoản có thật — chờ thì thời gian phản hồi để lộ username nào tồn tại.
	deliverOtp(user, code).catch((err) =>
		logger.error('❌ Gửi mã đặt lại mật khẩu thất bại:', err.message),
	);
};

const deliverOtp = async (user, code) => {
	// Link chỉ mang tên đăng nhập, KHÔNG mang OTP (kể cả khi xin mã bằng email)
	const appUrl = (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, '');
	const resetUrl = `${appUrl}/quen-mat-khau?u=${encodeURIComponent(user.username)}`;
	await mailService.send({
		to: user.email,
		subject: 'Mã xác nhận đặt lại mật khẩu',
		html: mailService.renderOtpEmail({
			fullName: user.full_name,
			code,
			ttlMin: OTP_TTL_MIN,
			resetUrl,
		}),
		attachments: [mailService.LOGO_ATTACHMENT],
		route: 'OTP',
	});
	// Chỉ cho dev: ở production ai đọc được log là đặt lại được mật khẩu người khác
	if (process.env.NODE_ENV !== 'production' && !(await mailService.isEnabled()))
		logger.info(`[reset-otp] ${user.username}: ${code}`);
};

const resetPassword = async (login, code, newPassword, ip = null) => {
	await assertEnabled();
	const pool = await getPool();
	const user = await findActiveUser(pool, login);
	if (!user || (await recentFailures(pool, user.id)) >= MAX_DAILY_FAILURES) throw invalidOtp();

	// Giữ chỗ 1 lượt thử NGUYÊN TỬ trước khi so mã — đọc attempts rồi mới tăng
	// thì nhiều request cùng lúc đều thấy attempts = 0 và vượt MAX_ATTEMPTS.
	const row = (
		await pool
			.request()
			.input('id', sql.VarChar(20), user.id)
			.input('max', sql.Int, MAX_ATTEMPTS)
			.query(
				updateReturning(
					'UPDATE password_reset_otps SET attempts = attempts + 1',
					`user_id = @id AND attempts < @max AND expires_at > ${utcNowSql}`,
					'new.user_id AS id, new.code_hash',
				),
			)
	).recordset[0];
	if (!row) throw invalidOtp();

	if (!codeMatches(row.code_hash, code)) {
		await securityEvents.log({
			eventType: FAILURE_EVENT,
			targetType: 'user',
			targetId: user.id,
			ip,
			detail: 'Sai mã OTP đặt lại mật khẩu',
		});
		throw invalidOtp();
	}

	// Route chỉ so mật khẩu với chuỗi người dùng gõ (có thể là email) → so lại với username thật.
	// Kiểm tra SAU khi OTP đúng để không lộ username cho người chưa có mã.
	const policyError = checkPassword(newPassword, { username: user.username });
	if (policyError) throw httpError(400, policyError);

	const hashed = await credentialService.hashPassword(newPassword);
	// failed_login_count / locked_until là bộ đếm DUY NHẤT của tài khoản, dùng chung cho
	// sai mật khẩu và sai mã TOTP — và là lớp duy nhất chặn dò mã 6 số từ nhiều IP
	// (authService.login). Đặt lại mật khẩu chỉ khôi phục yếu tố 1; nếu xóa bộ đếm thì kẻ
	// chiếm được hộp thư lặp "reset → đoán 5 mã TOTP → reset" để có thêm 5 lượt mỗi
	// vòng và gỡ cả khóa đang có. Tài khoản bật TOTP thì GIỮ NGUYÊN bộ đếm và khóa
	// (hết khóa theo locked_until; đăng nhập đủ 2 bước mới xóa — resetFailedLogins).
	// Tài khoản không TOTP: xóa như cũ để người quên mật khẩu bị khóa vì gõ sai vào lại được.
	await queryBatch(
		pool.request().input('id', sql.VarChar(20), row.id).input('password', sql.VarChar(255), hashed),
		[
			`UPDATE users SET password = @password, password_changed_at = ${nowSql}, must_change_password = 'false',
			       temp_password_issued_at = NULL,
			       failed_login_count = CASE WHEN totp_enabled THEN failed_login_count ELSE 0 END,
			       locked_until = CASE WHEN totp_enabled THEN locked_until ELSE NULL END,
			       updated_at = ${nowSql}, updated_by = @id
			WHERE id = @id`,
			`DELETE FROM password_reset_otps WHERE user_id = @id`,
			`DELETE FROM refresh_tokens WHERE user_id = @id`,
		],
	);
	await bumpTokenVersion(row.id, pool);
	// Đặt lại bằng OTP qua email thành công — dấu hiệu chiếm tài khoản qua hộp thư phải
	// thấy được ở Nhật ký bảo mật, không chỉ trong file activity log.
	await securityEvents.log({
		eventType: 'password_reset_self',
		actorId: row.id,
		targetType: 'user',
		targetId: row.id,
		ip,
		detail: 'Tự đặt lại mật khẩu bằng mã OTP qua email',
	});
};

module.exports = { requestOtp, resetPassword };
