// Điền sẵn form đăng ký (ngoại viện) cho tài khoản học viên đã đăng nhập: GET
// /me/training/registration-profile trả kind 'trainee' từ hồ sơ trainees.user_id của CHÍNH tài
// khoản + bản khai gần nhất của hồ sơ đó (registrationProfileService.getMine / mergeExternalProfile).
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

// uid → hồ sơ học viên gắn tài khoản học viên (câu loadOwnTrainee)
const OWN = {
	HV_ACC: {
		id: 'HV1',
		full_name: 'Trần Văn B',
		dob: new Date('1991-02-03T00:00:00Z'),
		gender: 'Nam',
		national_id: '040091000123',
		phone: '0912345678',
		email: null,
		workplace: 'BV huyện X',
		graduated_year: 2015,
		graduated_date: new Date('2099-01-01T00:00:00Z'),
	},
};
// trainee_id → bản khai gần nhất
const SNAP = {
	HV1: { email: 'b@x.vn', graduated_major: 'Đa khoa', phone: '0999999999', ethnicity: 'Kinh' },
};
const log = install(async (text, inputs) => {
	if (/SELECT id, code FROM roles/.test(text)) return [{ id: 'R_TRAINEE', code: 'trainee' }];
	if (/JOIN trainees t ON t\.user_id = u\.id/.test(text)) {
		assert.equal(inputs.trainee_role, 'R_TRAINEE');
		return OWN[inputs.uid] ? [OWN[inputs.uid]] : [];
	}
	if (/WHERE e\.trainee_id = @tid AND r\.anonymized_at IS NULL/.test(text))
		return SNAP[inputs.tid] ? [{ snapshot: JSON.stringify(SNAP[inputs.tid]) }] : [];
	return [];
});

const svc = require('../../src/modules/public/registrationProfileService');

test('tài khoản học viên: kind trainee, hồ sơ học viên ưu tiên hơn bản khai', async () => {
	const r = await svc.getMine({ id: 'HV_ACC' });
	assert.equal(r.kind, 'trainee');
	assert.equal(r.full_name, 'Trần Văn B');
	assert.equal(r.profile.full_name, 'Trần Văn B');
	assert.equal(r.profile.dob, '1991-02-03');
	assert.equal(r.profile.gender, 'male');
	assert.equal(r.profile.national_id, '040091000123');
	// SĐT có trong hồ sơ học viên ⇒ không lấy của bản khai
	assert.equal(r.profile.phone, '0912345678');
	// Hồ sơ trống ⇒ lấy bản khai
	assert.equal(r.profile.email, 'b@x.vn');
	assert.equal(r.profile.graduated_major, 'Đa khoa');
	assert.equal(r.profile.workplace, 'BV huyện X');
	assert.equal(r.profile.graduated_year, '2015');
	// Ngày tốt nghiệp ở tương lai = dữ liệu hỏng ⇒ bỏ; dân tộc form không còn hỏi ⇒ không điền
	assert.equal(r.profile.graduated_date, undefined);
	assert.equal(r.profile.ethnicity, undefined);
	// Không có phần nhân viên
	assert.equal(r.staff_number, undefined);
});

test('tài khoản không phải học viên, cũng không phải nhân viên ⇒ 404 như cũ', async () => {
	await assert.rejects(
		svc.getMine({ id: 'U_KHAC' }),
		(e) => e.statusCode === 404 || e.status === 404,
	);
	// Đã tra hồ sơ học viên theo CHÍNH uid đang đăng nhập rồi mới sang nhánh nhân viên
	const q = log.filter((l) => /JOIN trainees t ON t\.user_id = u\.id/.test(l.text));
	assert.equal(q.at(-1).inputs.uid, 'U_KHAC');
});

test('mergeExternalProfile: CCCD lệch giới tính / năm sinh bị bỏ để nhập lại', () => {
	const out = svc.mergeExternalProfile(
		{ full_name: 'A', dob: '1991-02-03', gender: 'female', national_id: '040091000123' },
		null,
	);
	assert.equal(out.national_id, undefined);
	assert.equal(out.full_name, 'A');
});

test('mergeExternalProfile: không có dữ liệu ⇒ rỗng', () => {
	assert.deepEqual(svc.mergeExternalProfile(null, null), {});
	assert.deepEqual(svc.mergeExternalProfile({ address: '  ' }, { phone: '' }), {});
});
