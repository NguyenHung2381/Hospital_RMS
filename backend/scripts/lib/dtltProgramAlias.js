// Tên chương trình trong file của phòng Đào tạo → mã chương trình, khi khác tên trong
// danh mục. Dùng chung cho import-dtlt-lessons.js (nhập) và check-dtlt-programs.js (đối chiếu).
// Khóa viết dễ đọc như trong file; so khớp theo norm (bỏ dấu, dấu câu).
const { norm } = require('../../src/utils/vietnameseText');

const normKeys = (obj) => Object.fromEntries(Object.entries(obj).map(([k, v]) => [norm(k), v]));

const PROGRAM_ALIAS = normKeys({
	// "Chi tiết chương trình học ĐTLT.xlsx"
	'cac benh noi tiet - roi loan chuyen hoa co ban': 'ĐTLT_3',
	'ky thuat than nhan tao co ban - dieu duong, ktv': 'ĐTLT_46',
	'ky thuat than nhan tao co ban - bac si': 'ĐTLT_47',
	'ky thuat tiem khop co ban': 'ĐTLT_53',
	'te bao hoc co ban chan doan cac khoi u': 'ĐTLT_1',
	'noi soi chan doan duong tieu hoa tren': 'ĐTLT_68',
	'noi soi dai truc trang': 'ĐTLT_8',
	'hoa sinh lam sang co ban': 'ĐTLT_10',
	'doc phim x.quang co ban': 'ĐTLT_20',
	'doc phim cat lop vi tinh co ban': 'ĐTLT_21',
	'kiem soat nhiem khuan co ban': 'ĐTLT_31',
	'tiem an toan va quan ly chat thai ran y te': 'ĐTLT_34',
	// "TỔNG HỢP CHƯƠNG TRÌNH.xlsx"
	'ky thuat than nhan tao co ban - dieu duong, ky thuat vien': 'ĐTLT_46',
	'dieu duong tai mui hong': 'ĐTLT_25',
	'huong dan chan doan va dieu tri suy tim': 'ĐTLT_12',
});

module.exports = { PROGRAM_ALIAS, normKeys };
