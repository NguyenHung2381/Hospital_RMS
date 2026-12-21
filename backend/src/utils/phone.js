// 0912345678 ≡ 84912345678 ≡ +84 912 345 678 ≡ 0912.345.678
// Dưới 11 số thì '84' là đầu số 084… bị Excel bỏ mất số 0, không phải mã quốc gia
const normalizePhone = (v) => {
	const digits = String(v ?? '').replace(/\D/g, '');
	return digits.length >= 11 && digits.startsWith('84') ? `0${digits.slice(2)}` : digits;
};

// Số ghi vào users.phone_number (varchar 10): hồ sơ học viên / thành viên cho nhập tới 20 ký tự.
// Không gọn về 10 số được (số nước ngoài, 2 số một ô) ⇒ để trống, số gốc vẫn ở hồ sơ.
const accountPhone = (v) => {
	const phone = normalizePhone(v);
	return phone && phone.length <= 10 ? phone : null;
};

module.exports = { normalizePhone, accountPhone };
