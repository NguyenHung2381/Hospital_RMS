const { getPool, sql, withTransaction, nowSql, dateDiff } = require('../config/db');
const notificationService = require('../modules/notifications/notificationService');
const { markOnce } = require('./dedupe');
const { todayKeyVN, todayVN } = require('../utils/vnDate');
const logger = require('../config/logger');
const { ROLE, roleIdOf } = require('../modules/access/roleCodes');
const registrationEmailOtpService = require('../modules/training/registration/registrationEmailOtpService');
const { PASSWORD_MAX_AGE_DAYS } = require('../utils/passwordPolicy');

// Job nền bảo trì tài khoản:
//  1. Khoá tài khoản thành viên (mã member) đã quá hạn (trước là sp_deactivate_expired_accounts).
//  2. Cảnh báo người dùng có mật khẩu quá hạn lâu ngày chưa đổi.
//  3. Dọn refresh token / OTP quên mật khẩu / OTP xác minh email đăng ký khóa học hết hạn.
const PASSWORD_WARNING_INTERVAL_DAYS = 30; // nhắc lại mỗi 30 ngày, không phải mỗi ngày

// Khoá tài khoản thành viên quá hạn; trả số tài khoản đã khoá. Hạn là ngày
// (account_expires_at < hôm nay theo giờ VN). Đếm trước rồi khoá trong cùng
// transaction: rowsAffected của SQL Server tính cả câu trong trigger audit.
// Vai trò tra theo mã (roles.code), không theo id: id vai trò là dữ liệu, có thể
// được đánh số lại — ghi cứng 'VT06' từng có nguy cơ khoá nhầm vai trò khác.
const deactivateExpired = async (tx) => {
	const memberRole = await roleIdOf(ROLE.MEMBER);
	if (!memberRole) {
		logger.warn(
			'[job:account_maintenance] Không có vai trò mã "member" — bỏ qua khoá tài khoản hết hạn',
		);
		return 0;
	}
	const req = () =>
		tx
			.request()
			.input('role_id', sql.VarChar(10), memberRole) // chỉ tài khoản thành viên (tạm thời)
			.input('today', sql.Date, todayVN())
			// Cột BIT so / gán qua tham số: PG là boolean, không nhận số 0/1
			.input('on', sql.Bit, true)
			.input('off', sql.Bit, false);
	const cond = `is_active = @on AND role_id = @role_id
		AND account_expires_at IS NOT NULL AND account_expires_at < @today`;
	const n = Number(
		(await req().query(`SELECT COUNT(*) AS n FROM users WHERE ${cond}`)).recordset[0].n,
	);
	if (n > 0)
		await req().query(
			// deactivated_reason = 'expired': chỉ khóa do hết hạn mới được mở lại khi cấp
			// tài khoản đề tài (topicMemberService.grantAccounts); khóa tay của quản trị thì không.
			`UPDATE users SET is_active = @off, deactivated_reason = 'expired', updated_at = ${nowSql} WHERE ${cond}`,
		);
	return n;
};

const deactivateExpiredAccounts = async (pool) => {
	const firstTimeToday = await markOnce('deactivate_expired_accounts', todayKeyVN());
	if (!firstTimeToday) return; // đã chạy hôm nay (vd server restart nhiều lần)
	const deactivated = await withTransaction(deactivateExpired, pool);
	if (deactivated > 0)
		logger.info(`[job:account_maintenance] Đã vô hiệu hóa ${deactivated} tài khoản hết hạn.`);
};

const warnStalePasswords = async (pool) => {
	// Cùng điều kiện với thẻ "Mật khẩu cũ" ở trang Tài khoản (userService.getGlobalStats)
	const stale = (
		await pool.request().input('days', sql.Int, PASSWORD_MAX_AGE_DAYS).query(`
			SELECT id, email, full_name
			FROM users
			WHERE is_active = 'true'
			  AND password_changed_at IS NOT NULL
			  AND ${dateDiff('DAY', 'password_changed_at', nowSql)} >= @days
		`)
	).recordset;

	for (const user of stale) {
		// Nhắc lại mỗi PASSWORD_WARNING_INTERVAL_DAYS ngày (dedupe theo "chu kỳ"
		// thay vì theo ngày cụ thể) để không spam mỗi đêm.
		const cycle = Math.floor(Date.now() / (PASSWORD_WARNING_INTERVAL_DAYS * 86400000));
		const firstTime = await markOnce('password_expiry_warning', `${user.id}:${cycle}`);
		if (!firstTime) continue;

		await notificationService.pushWithEmail(
			'password_expiry_warning',
			'Mật khẩu của bạn đã lâu chưa đổi',
			[user.id],
			{
				message: `Mật khẩu tài khoản của bạn chưa đổi hơn ${PASSWORD_MAX_AGE_DAYS} ngày. Vui lòng đổi mật khẩu mới để đảm bảo an toàn tài khoản.`,
				mailEvent: 'PASSWORD_EXPIRY',
			},
		);
	}
};

// Refresh token đã thu hồi được giữ lại tới hết hạn để phát hiện dùng lại
// (sessionTokenService.refreshAccessToken) — sau đó thì xóa; mỗi lần làm mới phiên
// (15 phút/lần) sinh thêm 1 dòng nên bảng tăng nhanh nếu không dọn.
const purgeExpiredRefreshTokens = async (pool) => {
	const result = await pool
		.request()
		.query(`DELETE FROM refresh_tokens WHERE expires_at < ${nowSql}`);
	const purged = result.rowsAffected?.[0] ?? 0;
	if (purged > 0) logger.info(`[job:account_maintenance] Đã xóa ${purged} refresh token hết hạn.`);
};

// Mã OTP quên mật khẩu chỉ bị xoá khi xin mã mới hoặc đặt lại thành công; mã
// hết hạn mà không dùng thì nằm lại mãi. expires_at là timestamptz nên so với
// new Date() (thời điểm thật).
const purgeExpiredResetOtps = async (pool) => {
	const result = await pool
		.request()
		.input('now', sql.DateTime2, new Date())
		.query('DELETE FROM password_reset_otps WHERE expires_at < @now');
	const purged = result.rowsAffected?.[0] ?? 0;
	if (purged > 0) logger.info(`[job:account_maintenance] Đã xóa ${purged} mã OTP hết hạn.`);
};

// OTP xác minh email của form đăng ký khóa học: mã đúng bị xoá ngay khi dùng, mã hết
// hạn mà không dùng thì dọn ở đây (registrationEmailOtpService.purgeExpired).
const purgeExpiredRegistrationOtps = async (pool) => {
	const purged = await registrationEmailOtpService.purgeExpired(pool);
	if (purged > 0)
		logger.info(`[job:account_maintenance] Đã xóa ${purged} mã OTP đăng ký khóa học hết hạn.`);
};

const run = async () => {
	const pool = await getPool();
	await deactivateExpiredAccounts(pool);
	await warnStalePasswords(pool);
	await purgeExpiredRefreshTokens(pool);
	await purgeExpiredResetOtps(pool);
	await purgeExpiredRegistrationOtps(pool);
};

module.exports = { run, purgeExpiredResetOtps, purgeExpiredRegistrationOtps, deactivateExpired };
