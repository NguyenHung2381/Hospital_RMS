const { norm, stripQualification } = require('../../utils/vietnameseText');

// Họ tên thành viên (người thêm thành viên tự gõ) có cùng là một người với họ tên của
// tài khoản / hồ sơ khớp theo mã NV hay email không: bỏ học vị, bỏ dấu, không phân biệt
// hoa thường và dấu câu — "PGS.TS. Nguyễn Văn A" khớp "nguyen van a". Chuỗi rỗng không
// khớp gì (thiếu họ tên thì không coi là cùng người).
const sameName = (a, b) => {
	const x = norm(stripQualification(a));
	return !!x && x === norm(stripQualification(b));
};

module.exports = { sameName };
