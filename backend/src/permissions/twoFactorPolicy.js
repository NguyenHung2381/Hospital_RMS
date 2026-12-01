const { getPool, sql, utcNowSql, queryBatch } = require('../config/db');
const { ALL_PERMISSIONS } = require('./catalog');
const userStatusCache = require('./userStatusCache');
const systemSettingService = require('../modules/settings/systemSettingService');

// Bắt buộc xác thực 2 lớp cho tài khoản quản trị: superuser, hoặc vai trò có
// ít nhất 1 quyền đánh dấu `critical` trong catalog (tạo / sửa người dùng, sửa
// vai trò, phân quyền, cấu hình hệ thống...) — lộ mật khẩu của các tài khoản
// này là mất quyền kiểm soát cả hệ thống.
//
// Chuyển tiếp: lần đầu hệ thống thấy tài khoản thuộc diện bắt buộc mà chưa bật
// 2FA, ghi users.twofa_required_since; trong TWOFA_GRACE_DAYS ngày (mặc định 14)
// chỉ nhắc, quá hạn thì chặn mọi API trừ các API để bật 2FA.
// Tắt hẳn: REQUIRE_2FA_FOR_ADMINS=false — đặt ở màn Cấu hình hệ thống (ưu tiên) hoặc .env.
const CRITICAL_KEYS = new Set(ALL_PERMISSIONS.filter((p) => p.critical).map((p) => p.key));
const SUPERUSER_KEY = 'system:manage';

const GRACE_SETTING_KEY = 'TWOFA_GRACE_DAYS';
const DEFAULT_GRACE_DAYS = 14;
// Trần số ngày gia hạn: giá trị khổng lồ (vd 1e20) làm deadline thành Invalid Date,
// mọi phép so sánh với NaN đều false ⇒ tài khoản nằm ở 'grace' mãi mãi.
const MAX_GRACE_DAYS = 365;

const envEnabled = () => process.env.REQUIRE_2FA_FOR_ADMINS !== 'false';
// Giá trị lạ (âm, không phải số nguyên, vượt trần — lưu trước khi có validator,
// hoặc sửa thẳng DB / .env) ⇒ dùng mặc định, không bao giờ để deadline vô hạn.
const graceDays = (raw = process.env.TWOFA_GRACE_DAYS) => {
	if (raw === undefined || raw === null || String(raw).trim() === '') return DEFAULT_GRACE_DAYS;
	const n = Number(raw);
	return Number.isInteger(n) && n >= 0 && n <= MAX_GRACE_DAYS ? n : DEFAULT_GRACE_DAYS;
};

// Kiểm tra giá trị nhập ở màn Cấu hình hệ thống (đăng ký ở settings/settingRules.js).
const validateSetting = (key, value) => {
	if (key !== GRACE_SETTING_KEY || value === null || value === undefined || value === '')
		return null;
	const n = Number(value);
	return Number.isInteger(n) && n >= 0 && n <= MAX_GRACE_DAYS
		? null
		: `Số ngày gia hạn bật 2FA phải là số nguyên từ 0 đến ${MAX_GRACE_DAYS}`;
};

const requiresTwoFactor = (permissionKeys, enabled = envEnabled()) => {
	if (!enabled || !permissionKeys) return false;
	if (permissionKeys.has(SUPERUSER_KEY)) return true;
	for (const key of permissionKeys) if (CRITICAL_KEYS.has(key)) return true;
	return false;
};

// Trạng thái 2FA bắt buộc của 1 tài khoản:
//   { state: null }                              — không thuộc diện / đã bật 2FA
//   { state: 'grace',    deadline: Date }        — phải bật trước deadline
//   { state: 'required', deadline: Date }        — đã quá hạn, bị chặn tới khi bật
// Lần đầu thuộc diện: ghi mốc bắt đầu (nguyên tử, không ghi đè mốc cũ).
const twoFactorState = async ({ userId, totpEnabled, requiredSince }, permissionKeys) => {
	const [on, days] = await Promise.all([
		systemSettingService.getValue('REQUIRE_2FA_FOR_ADMINS'),
		systemSettingService.getValue(GRACE_SETTING_KEY),
	]);
	if (totpEnabled || !requiresTwoFactor(permissionKeys, on !== 'false')) return { state: null };

	let since = requiredSince ? new Date(requiredSince) : null;
	if (!since) {
		const pool = await getPool();
		const r = await queryBatch(pool.request().input('id', sql.VarChar(20), userId), [
			`UPDATE users SET twofa_required_since = ${utcNowSql}
				WHERE id = @id AND twofa_required_since IS NULL`,
			`SELECT twofa_required_since FROM users WHERE id = @id`,
		]);
		since = new Date(r.recordset[0]?.twofa_required_since ?? Date.now());
		userStatusCache.clear(userId);
	}
	const deadline = new Date(since.getTime() + graceDays(days) * 24 * 60 * 60 * 1000);
	return { state: Date.now() >= deadline.getTime() ? 'required' : 'grace', deadline };
};

module.exports = {
	requiresTwoFactor,
	twoFactorState,
	graceDays,
	validateSetting,
	MAX_GRACE_DAYS,
	CRITICAL_KEYS,
};
