// Cấp tài khoản thành viên đề tài (topicMemberService.grantAccounts) với CSDL
// giả: thành viên khớp mã NV / email với tài khoản CÓ SẴN không được làm thay
// đổi mật khẩu, vai trò, khoa, username, hạn dùng hay trạng thái của tài khoản đó.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('./fakeDb');

const ROLES = [
	{ id: 'VT01', code: 'admin' },
	{ id: 'VT05', code: 'topic_leader' },
	{ id: 'VT06', code: 'member' },
];
// Tài khoản có sẵn, tra theo mã NV của thành viên
const EXISTING = {
	100: {
		id: 'NVADMIN01',
		username: 'quantri',
		role_id: 'VT01',
		role_code: 'admin',
		is_active: 1,
		account_expires_at: null,
	},
	200: {
		id: 'NVK1_0200',
		username: 'NVB_0200',
		role_id: 'VT06',
		role_code: 'member',
		is_active: 0,
		account_expires_at: new Date('2020-01-01'),
		deactivated_reason: 'expired', // job hết hạn khóa — được mở lại
	},
	300: {
		id: 'NVK1_0300',
		username: 'NVC_0300',
		role_id: 'VT06',
		role_code: 'member',
		is_active: 0,
		account_expires_at: new Date('2999-01-01'),
	},
};
let members = [];
const TOPIC = { id: 'DT1', status: 'approved', is_legacy: false, code: 'K1' };
let topic = TOPIC;

const log = install(async (text, inputs) => {
	if (/FROM roles WHERE code IS NOT NULL/.test(text)) return ROLES;
	if (/SELECT t\.id, t\.status, t\.is_legacy, d\.code/.test(text))
		return topic ? [{ ...topic }] : [];
	if (/FROM topic_members tm/.test(text)) return members;
	if (/WHERE \(u\.topic_member_id = @member_id/.test(text)) {
		const u = EXISTING[inputs.staff_number];
		// H076: khớp theo mã NV, cùng họ tên với thành viên ⇒ được liên kết
		return u ? [{ ...u, full_name: 'Nguyễn Văn B', match_kind: 'staff_number' }] : [];
	}
	// idGenerator.genUserId: MAX(id) của dải NVK1 ⇒ mã kế tiếp NVK10999
	if (/SELECT MAX\(id\) AS v FROM users WHERE id LIKE @pattern/.test(text))
		return [{ v: 'NVK10998' }];
	return [];
});
require('../../src/modules/persons/personService').linkTopicMemberToUser = async () => {};
require('../../src/modules/notifications/notificationService').push = async () => {};
require('../../src/modules/events/eventService').broadcast = () => {};
const { grantAccounts } = require('../../src/modules/topics/topicMemberService');

const member = (id, staff_number, role = 'member') => ({
	id,
	ho_ten: 'Nguyễn Văn B',
	email: null,
	staff_number,
	phone_number: null,
	position: null,
	role,
	member_department_id: 'K9',
	topic_department_id: 'K1',
	end_date: new Date('2030-12-31'),
});

const writesFor = (from, uid) =>
	log
		.slice(from)
		.filter((q) => /UPDATE users|INSERT INTO users/.test(q.text) && q.inputs.uid === uid);

test('tài khoản quản trị trùng mã NV: chỉ liên kết, không đổi mật khẩu/vai trò/khoa/username', async () => {
	members = [member('TM1', 100, 'leader')];
	const from = log.length;
	const { credentials } = await grantAccounts('DT1', null, 'ACTOR');
	const writes = writesFor(from, 'NVADMIN01');
	assert.equal(writes.length, 1);
	assert.doesNotMatch(
		writes[0].text,
		/password|role_id|department_id|username|is_active|account_expires_at/,
	);
	assert.equal(credentials[0].username, 'quantri');
	assert.equal(credentials[0].password_plain, null);
	assert.ok(credentials[0].note);
});

test('tài khoản thành viên đã hết hạn: mở lại + gia hạn, không đổi mật khẩu/khoa/username', async () => {
	members = [member('TM2', 200)];
	const from = log.length;
	const { credentials } = await grantAccounts('DT1', null, 'ACTOR');
	const [w] = writesFor(from, 'NVK1_0200');
	assert.match(w.text, /is_active = CASE/);
	assert.doesNotMatch(w.text, /password|department_id|username/);
	assert.equal(w.inputs.role_id, 'VT06'); // thành viên thường: giữ vai trò
	assert.equal(credentials[0].password_plain, null);
	assert.equal(credentials[0].note, null);
});

test('tài khoản thành viên bị khóa tay (chưa hết hạn): báo cần quản trị mở lại', async () => {
	members = [member('TM3', 300, 'leader')];
	const from = log.length;
	const { credentials } = await grantAccounts('DT1', null, 'ACTOR');
	const [w] = writesFor(from, 'NVK1_0300');
	assert.equal(w.inputs.role_id, 'VT05'); // được nâng lên chủ nhiệm
	assert.match(credentials[0].note, /khóa/);
});

test('thành viên chưa có tài khoản: tạo mới với mật khẩu = tên đăng nhập, bắt đổi', async () => {
	members = [member('TM4', 400)];
	const from = log.length;
	const { credentials } = await grantAccounts('DT1', null, 'ACTOR');
	const [w] = writesFor(from, 'NVK10999');
	assert.match(w.text, /INSERT INTO users[\s\S]*must_change_password/);
	assert.ok(credentials[0].username);
	// Mật khẩu mặc định = tên đăng nhập (passwordPolicy.defaultPassword)
	assert.equal(credentials[0].password_plain, credentials[0].username);
});

test('kiểm đề tài theo thứ tự: không tồn tại 404 → nhập bổ sung 400 → chưa duyệt 400 → thiếu mã khoa 400', async () => {
	members = [member('TM5', 500)];
	const rejects = (over, statusCode, message) =>
		assert.rejects(
			(async () => {
				topic = over && { ...TOPIC, ...over };
				return grantAccounts('DT1', null, 'ACTOR');
			})(),
			{ statusCode, message },
		);
	try {
		await rejects(null, 404, 'Không tìm thấy đề tài');
		await rejects(
			{ is_legacy: true, status: 'submitted', code: null },
			400,
			'Đề tài nhập bổ sung (đã hoàn thành) không cấp tài khoản thành viên.',
		);
		await rejects(
			{ status: 'submitted', code: null },
			400,
			'Đề tài chưa được phê duyệt nên chưa thể cấp tài khoản thành viên',
		);
		await rejects({ code: null }, 400, 'Không xác định được khoa/phòng để tạo tài khoản');
	} finally {
		topic = TOPIC;
	}
});
