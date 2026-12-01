const { sql } = require('../../config/db');
const { ROLE, inputRoleId } = require('../access/roleCodes');
const { httpError } = require('../../utils/httpError');

// H047: ghế hội đồng (ghế gốc council_members, ghế thay thế theo đề tài) chỉ nhận TÀI KHOẢN CÁ
// NHÂN đang hoạt động. getEligibleUsers / nhập Excel / xếp tự động đã lọc như vậy, nhưng API
// thêm / sửa ghế và đặt ghế thay thế nhận thẳng user_id client gửi — tài khoản dùng chung của
// khoa (vai trò dept_head: nhiều người cùng đăng nhập) giữ ghế thì ai trong khoa cũng chấm /
// chốt kết luận thay thành viên hội đồng; tài khoản đã khóa giữ ghế thì ghế đó bỏ trống.
// Xung đột tác giả / cùng khoa vẫn chỉ cảnh báo (cho phép), không chặn ở đây.
// `executor`: pool hoặc transaction của người gọi (nhập Excel / xếp tự động chạy trong tx).
const assertSeatUser = async (executor, userId) => {
	if (userId == null || userId === '') return;
	const req = await inputRoleId(
		executor.request().input('seat_user_id', sql.VarChar(20), String(userId)),
		'dept_head_role',
		ROLE.DEPT_HEAD,
	);
	const u = (
		await req.query(`
      SELECT full_name, is_active,
             CASE WHEN role_id = @dept_head_role THEN 1 ELSE 0 END AS is_shared
      FROM users WHERE id = @seat_user_id`)
	).recordset[0];
	if (!u) throw httpError(400, 'Không tìm thấy tài khoản được xếp vào ghế hội đồng.');
	if (u.is_shared === 1 || u.is_shared === true)
		throw httpError(
			400,
			`"${u.full_name}" là tài khoản dùng chung của khoa — không xếp vào ghế hội đồng được. Chọn tài khoản cá nhân của thành viên.`,
			{ code: 'COUNCIL_SEAT_SHARED_ACCOUNT' },
		);
	if (!(u.is_active === true || u.is_active === 1 || u.is_active === 'true'))
		throw httpError(
			400,
			`Tài khoản "${u.full_name}" đang bị khóa — không xếp vào ghế hội đồng được.`,
			{ code: 'COUNCIL_SEAT_INACTIVE_ACCOUNT' },
		);
};

module.exports = { assertSeatUser };
