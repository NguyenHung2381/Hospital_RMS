const { getPool, sql } = require('../config/db');
const { createLocalCache } = require('./localCache');

// Lớp xác thực thứ 2 cho các API cần token: JWT (middlewares/auth.js) chỉ xác
// minh được chữ ký + hạn dùng — không biết tài khoản có vừa bị vô hiệu hóa
// SAU khi token đã phát hành hay không (stateless). Cache 60s để tránh query
// DB mỗi request, đủ ngắn để việc vô hiệu hóa tài khoản có hiệu lực gần như
// ngay, thay vì phải chờ token tự hết hạn (tối đa 8h). Khóa tạm do đăng nhập
// sai (locked_until) cố ý không xét ở đây — xem middlewares/auth.js.
// user_id → { isActive, roleId, departmentId, accountExpiresAt, tokenVersion, mustChangePassword,
// tempPasswordIssuedAt, totpEnabled, twofaRequiredSince }. clear(userId) xóa ở instance này VÀ
// báo các instance khác.
const { get, set, clear } = createLocalCache('userStatus', 60 * 1000);

const load = async (userId) => {
	const cached = get(userId);
	if (cached) return cached;

	const pool = await getPool();
	const result = await pool
		.request()
		.input('id', sql.VarChar(20), userId)
		.query(
			`SELECT is_active, role_id, department_id, account_expires_at, token_version, must_change_password,
			        temp_password_issued_at, totp_enabled, twofa_required_since FROM users WHERE id = @id`,
		);

	// role_id / department_id / account_expires_at lấy từ DB chứ không từ JWT:
	// JWT phát hành lúc đăng nhập, nên admin đổi vai trò / chuyển khoa / gia hạn
	// tài khoản sẽ không có hiệu lực tới khi token hết hạn (tối đa 8h). Cùng
	// định dạng ngày 'YYYY-MM-DD' với payload JWT (sessionTokenService.issueTokens).
	const row = result.recordset[0];
	const status = {
		isActive: !!row?.is_active,
		roleId: row?.role_id ?? null,
		departmentId: row?.department_id ?? null,
		accountExpiresAt: row?.account_expires_at
			? new Date(row.account_expires_at).toISOString().split('T')[0]
			: null,
		tokenVersion: row?.token_version ?? 0,
		mustChangePassword: !!row?.must_change_password,
		tempPasswordIssuedAt: row?.temp_password_issued_at ?? null,
		totpEnabled: !!row?.totp_enabled,
		twofaRequiredSince: row?.twofa_required_since ?? null,
	};
	set(userId, status);
	return status;
};

module.exports = { load, clear };
