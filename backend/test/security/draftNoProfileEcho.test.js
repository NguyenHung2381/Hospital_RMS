// Đơn / tờ trình NHÁP của đăng ký khóa học công khai (fillFromStaffProfile({ draft })) không được
// điền dữ liệu hồ sơ đã lưu — findings C09. File nháp trả thẳng cho người gọi, mà người gọi mới
// chỉ biết họ tên + mã NV: điền từ hồ sơ là lộ dân tộc, quê quán, bằng cấp, năm sinh...
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const STAFF = {
	id: 'U77',
	full_name: 'Trần Văn Mẫu',
	staff_number: 4567,
	email: 'mau@member.local',
	department_id: 'D9',
	date_of_birth: new Date('1979-02-20T00:00:00Z'),
	gender: 'male',
	phone_number: '0987000111',
	qualification: 'Điều dưỡng',
	department_name: 'Khoa Nội',
};
const SNAP = {
	full_name: STAFF.full_name,
	ethnicity: 'ZZETHNIC',
	hometown: 'ZZHOMETOWN',
	graduated_school: 'ZZSCHOOL',
	graduated_year: 2001,
	work_specialty: 'ZZSPEC',
};
install(async (text, inputs) => {
	if (/FROM users u/.test(text)) return inputs.sn === STAFF.staff_number ? [STAFF] : [];
	if (/FROM trainees WHERE staff_user_id = @uid/.test(text)) return [];
	if (/WHERE r\.staff_user_id = @uid/.test(text))
		return [{ id: 'R1', snapshot: JSON.stringify(SNAP), created_at: new Date() }];
	return [];
});
require('../../src/modules/settings/systemSettingService').getValue = async () => undefined;

const { fillFromStaffProfile } = require('../../src/modules/public/publicStaffProfileFill');

const run = async (mw, body) => {
	const req = { body: { ...body } };
	await new Promise((resolve, reject) => mw(req, {}, (err) => (err ? reject(err) : resolve())));
	return req.body;
};
const WHO = { staff_number: '4567', full_name: 'tran van mau', course_id: 'C1' };

test('tờ trình nháp: không chép ngày sinh từ hồ sơ', async () => {
	const b = await run(fillFromStaffProfile({ draft: 'proposal' }), WHO);
	assert.deepEqual(b, WHO);
});

test('đơn nháp: không điền trường nào từ hồ sơ / bài đăng ký cũ', async () => {
	const body = { ...WHO, source: 'internal' };
	const b = await run(fillFromStaffProfile({ draft: 'application' }), body);
	assert.deepEqual(b, body);
});

test('gửi đăng ký (không phải nháp) vẫn tự điền ô trống như cũ', async () => {
	const b = await run(fillFromStaffProfile(), { ...WHO, source: 'internal' });
	assert.equal(b.hometown, 'ZZHOMETOWN');
	// Dân tộc là dữ liệu nhạy cảm: chỉ tự điền khi đã xác minh email hồ sơ nhân sự (ở đây chưa)
	assert.equal(b.ethnicity, undefined);
});
