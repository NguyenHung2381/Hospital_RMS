// Danh sách người tham dự (seminarService.getById → file xuất + ngăn chi tiết): người nội viện
// có tài khoản mà dòng chỉ lưu họ tên / MNV / khoa ⇒ bù trường trống theo hồ sơ cán bộ.
//  - đơn vị công tác = tên cơ sở; ngày sinh, giới tính, TĐCM, SĐT, email theo hồ sơ;
//  - "Ông/Bà" suy từ giới tính, không lấy mã trình độ (cột chỉ 10 ký tự);
//  - giá trị đã ghi trên dòng được giữ; ngày sinh dạng chữ không bị ghi đè;
//  - ngoại viện / không liên kết tài khoản ⇒ giữ nguyên.
const test = require('node:test');
const assert = require('node:assert/strict');
const { withStaffProfile } = require('../../src/modules/seminars/seminarService');

const FACILITY = 'Bệnh viện Hữu nghị Đa khoa Nghệ An';
const DOB = new Date('1999-10-28T00:00:00Z');
const base = {
	id: 'P1',
	user_id: 'NV1',
	source: 'internal',
	full_name: 'Trần Thị Linh',
	title_prefix: null,
	dob: null,
	dob_text: null,
	gender: null,
	organization: null,
	qualification_raw: null,
	phone: null,
	email: null,
	user_dob: DOB,
	user_gender: 'female',
	user_phone: '0912345678',
	user_email: 'linh@bvnghean.vn',
	user_person_email: null,
	user_qualification: 'CN Dinh dưỡng',
};

test('nội viện chỉ có MNV ⇒ bù đủ theo hồ sơ cán bộ', () => {
	const p = withStaffProfile(base, FACILITY);
	assert.equal(p.organization, FACILITY);
	assert.equal(p.dob, DOB);
	assert.equal(p.gender, 'female');
	assert.equal(p.title_prefix, 'Bà');
	assert.equal(p.qualification_raw, 'CN Dinh dưỡng');
	assert.equal(p.phone, '0912345678');
	assert.equal(p.email, 'linh@bvnghean.vn');
});

test('giá trị đã ghi trên dòng được giữ; chuỗi rỗng coi như trống', () => {
	const p = withStaffProfile(
		{
			...base,
			organization: 'Khoa A',
			title_prefix: 'BS',
			phone: '  ',
			email: 'x@y.vn',
			dob: '2000-01-01',
		},
		FACILITY,
	);
	assert.equal(p.organization, 'Khoa A');
	assert.equal(p.title_prefix, 'BS');
	assert.equal(p.phone, '0912345678');
	assert.equal(p.email, 'x@y.vn');
	assert.equal(p.dob, '2000-01-01');
});

test('ngày sinh dạng chữ ⇒ không ghi đè bằng ngày sinh tài khoản', () => {
	const p = withStaffProfile({ ...base, dob_text: '1999' }, FACILITY);
	assert.equal(p.dob, null);
	assert.equal(p.dob_text, '1999');
});

test('email tự sinh @member.local ⇒ lấy email hồ sơ người, không có thì để trống', () => {
	const fake = { ...base, user_email: 'NV1@member.local' };
	assert.equal(
		withStaffProfile({ ...fake, user_person_email: 'linh@gmail.com' }, FACILITY).email,
		'linh@gmail.com',
	);
	assert.equal(withStaffProfile(fake, FACILITY).email, null);
});

test('không rõ giới tính ⇒ để trống Ông/Bà', () => {
	assert.equal(withStaffProfile({ ...base, user_gender: null }, FACILITY).title_prefix, null);
});

test('ngoại viện / không có tài khoản ⇒ giữ nguyên dòng', () => {
	const ext = { ...base, user_id: null, source: 'external', organization: 'BV Bạch Mai' };
	assert.equal(withStaffProfile(ext, FACILITY), ext);
	// Có tài khoản nhưng giữ ngoại viện ⇒ không gán tên cơ sở làm đơn vị
	assert.equal(withStaffProfile({ ...base, source: 'external' }, FACILITY).organization, null);
});
