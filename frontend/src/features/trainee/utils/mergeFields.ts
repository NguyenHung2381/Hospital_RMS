// Nhãn trường thông tin khi gộp / hoàn tác gộp học viên (TraineeMergeModal, TraineeMergeUndoModal)

export const FIELD_LABEL: Record<string, string> = {
	full_name: 'Họ và tên',
	dob: 'Ngày sinh',
	gender: 'Giới tính',
	national_id: 'CCCD',
	national_id_issued_date: 'Ngày cấp CCCD',
	national_id_issued_place: 'Nơi cấp CCCD',
	phone: 'Điện thoại',
	email: 'Email',
	address: 'Địa chỉ',
	permanent_address: 'Hộ khẩu thường trú',
	birth_province: 'Nơi sinh',
	trainee_type_id: 'Đối tượng',
	department_id: 'Khoa / phòng',
	workplace: 'Nơi công tác',
	position: 'Chức vụ',
	qualification: 'Trình độ',
	graduated_school: 'Trường đào tạo',
	graduated_year: 'Năm tốt nghiệp',
	graduated_date: 'Ngày tốt nghiệp',
	degree_issued_date: 'Ngày cấp bằng',
	avatar_url: 'Ảnh đại diện',
	legacy_code: 'Mã sổ thực hành cũ',
	notes: 'Ghi chú',
};
export const DATE_FIELDS = new Set(['dob', 'national_id_issued_date', 'graduated_date', 'degree_issued_date']);
