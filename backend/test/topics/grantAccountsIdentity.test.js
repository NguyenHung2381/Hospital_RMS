// Hardening H5 — cấp tài khoản thành viên đề tài (topicMemberService.grantAccounts) khớp tài
// khoản có sẵn theo mã NV / email do NGƯỜI THÊM THÀNH VIÊN tự nhập:
//   H076/H084: chỉ liên kết khi họ tên tài khoản khớp họ tên thành viên (đã chuẩn hoá); khác
//              tên ⇒ không liên kết, không tạo tài khoản mới, báo người cấp.
//   H077:      khớp CHỈ qua email ⇒ không điền mã NV / SĐT / chức vụ vào tài khoản.
//   H078:      has_existing_account báo cả trường hợp khớp email (và cờ khác họ tên).
//   H040:      tài khoản MỚI không nhận email thành viên (chưa xác minh) làm kênh đặt lại mật khẩu.
//   H083:      GET /topics/:id/members chỉ trả thông tin tài khoản cho người quản lý tài khoản.
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const ROLES = [
	{ id: 'VT05', code: 'topic_leader' },
	{ id: 'VT06', code: 'member' },
];
let members = [];
let existing = {}; // mã thành viên → tài khoản có sẵn mà truy vấn khớp sẽ trả
let memberRows = []; // getMembers
const log = install(async (text, inputs) => {
	if (/FROM roles WHERE code IS NOT NULL/.test(text)) return ROLES;
	if (/SELECT t\.id, t\.status, t\.is_legacy, d\.code/.test(text))
		return [{ id: 'DT1', status: 'approved', is_legacy: false, code: 'K1' }];
	if (/FROM topic_members tm\s+INNER JOIN topics t/.test(text)) return members;
	if (/WHERE \(u\.topic_member_id = @member_id/.test(text)) {
		const acc = existing[inputs.member_id];
		return acc ? [acc] : [];
	}
	if (/FROM topic_members tm\s+LEFT JOIN users u/.test(text)) return memberRows;
	return [];
});
require('../../src/modules/persons/personService').linkTopicMemberToUser = async () => {};
require('../../src/modules/notifications/notificationService').pushWithEmail = async () => {};
require('../../src/modules/events/eventService').broadcast = () => {};
const svc = require('../../src/modules/topics/topicMemberService');
// Tài khoản mới: mã sinh theo khoa (NVK1xxxx) ⇒ email giả <mã>@member.local
const PLACEHOLDER = /^nvk1\d{4}@member\.local$/;

const member = (over = {}) => ({
	id: 'TM1',
	ho_ten: 'Nguyễn Văn B',
	email: null,
	staff_number: 1234,
	phone_number: '0912345678',
	position: 'Bác sĩ',
	role: 'member',
	member_department_id: 'K1',
	topic_department_id: 'K1',
	end_date: new Date('2030-12-31'),
	...over,
});
const account = (over = {}) => ({
	id: 'U_OLD',
	username: 'NVB_1234',
	full_name: 'Nguyễn Văn B',
	role_id: 'VT06',
	role_code: 'member',
	is_active: 1,
	account_expires_at: new Date('2031-01-01'),
	deactivated_reason: null,
	match_kind: 'staff_number',
	...over,
});

const grant = async (m, acc) => {
	members = [m];
	existing = acc ? { [m.id]: acc } : {};
	const from = log.length;
	let result;
	let error;
	try {
		result = await svc.grantAccounts('DT1', null, 'ACTOR');
	} catch (e) {
		error = e;
	}
	const entries = log.slice(from);
	return {
		result,
		error,
		userUpdate: entries.find((q) => /^\s*UPDATE users/.test(q.text)),
		userInsert: entries.find((q) => /INSERT INTO users/.test(q.text)),
		memberLink: entries.find((q) => /UPDATE topic_members\s+SET user_id/.test(q.text)),
	};
};

test('H076/H084: mã NV khớp tài khoản KHÁC họ tên ⇒ không liên kết, không tạo tài khoản, 409 báo người cấp', async () => {
	const r = await grant(member(), account({ full_name: 'Trần Thị C' }));
	assert.equal(r.error?.statusCode, 409);
	assert.match(r.error.message, /không khớp tài khoản NVB_1234 \(Trần Thị C\)/);
	assert.match(r.error.message, /mã NV/);
	assert.equal(r.userUpdate, undefined, 'không sửa tài khoản người khác');
	assert.equal(r.userInsert, undefined, 'không tạo tài khoản trùng mã NV');
	assert.equal(r.memberLink, undefined, 'không gắn tài khoản vào thành viên');
});

test('H076/H084: email khớp tài khoản khác họ tên ⇒ cùng bị từ chối, báo theo email', async () => {
	const r = await grant(
		member({ staff_number: null, email: 'nguoi.khac@bv.vn' }),
		account({ full_name: 'Lê Văn D', match_kind: 'email' }),
	);
	assert.equal(r.error?.statusCode, 409);
	assert.match(r.error.message, /cùng email/);
	assert.equal(r.memberLink, undefined);
});

test('H076: lô nhiều thành viên — người khác tên nằm trong skipped kèm lý do, người khác vẫn cấp', async () => {
	// thành viên đầu khớp tài khoản khác tên, thành viên sau không có tài khoản ⇒ tạo mới
	members = [member(), member({ id: 'TM2', staff_number: 99, ho_ten: 'Phạm Văn E' })];
	existing = { TM1: account({ full_name: 'Trần Thị C' }) };
	const { credentials, skipped } = await svc.grantAccounts('DT1', null, 'ACTOR');
	assert.equal(skipped.length, 1);
	assert.equal(skipped[0].member_id, 'TM1');
	assert.equal(skipped[0].code, 'ACCOUNT_NAME_MISMATCH');
	assert.match(skipped[0].reason, /không khớp/);
	assert.equal(credentials.length, 1);
	assert.equal(credentials[0].member_id, 'TM2');
});

test('H076 (đối chứng): cùng người, gõ khác dấu / có học vị ⇒ vẫn liên kết', async () => {
	const r = await grant(
		member({ ho_ten: 'ThS. nguyen van b' }),
		account({ full_name: 'Nguyễn Văn B' }),
	);
	assert.equal(r.error, undefined, r.error?.message);
	assert.ok(r.memberLink, 'liên kết tài khoản có sẵn');
	assert.equal(r.result.credentials[0].user_id, 'U_OLD');
	assert.equal(r.result.credentials[0].password_plain, null);
});

test('H076 (đối chứng): tài khoản đã gắn với chính dòng thành viên ⇒ không đòi khớp tên', async () => {
	const r = await grant(member(), account({ full_name: 'Tên đã đổi', match_kind: 'member' }));
	assert.equal(r.error, undefined, r.error?.message);
	assert.ok(r.memberLink);
});

test('SĐT thành viên dài hơn cột users.phone_number (10) ⇒ gọn lại rồi mới điền vào tài khoản có sẵn', async () => {
	const phoneOf = async (phone_number) =>
		(await grant(member({ phone_number }), account())).userUpdate.inputs.phone_number;
	assert.equal(await phoneOf('+84 912 345 678'), '0912345678');
	assert.equal(await phoneOf('0912345678 / 0987654321'), null);
});

test('H077: khớp CHỈ qua email ⇒ không điền mã NV / SĐT / chức vụ người khai nhập', async () => {
	const r = await grant(
		member({ email: 'b@bv.vn', staff_number: 5555 }),
		account({ match_kind: 'email' }),
	);
	assert.equal(r.error, undefined, r.error?.message);
	assert.ok(r.userUpdate);
	assert.equal(r.userUpdate.inputs.staff_number, null);
	assert.equal(r.userUpdate.inputs.phone_number, null);
	assert.equal(r.userUpdate.inputs.position_detail, null);
});

test('H077 (đối chứng): khớp theo mã NV (cùng họ tên) ⇒ điền ô trống như cũ', async () => {
	const r = await grant(member(), account({ match_kind: 'staff_number' }));
	assert.equal(r.userUpdate.inputs.staff_number, 1234);
	assert.equal(r.userUpdate.inputs.phone_number, '0912345678');
	assert.equal(r.userUpdate.inputs.position_detail, 'Bác sĩ');
	assert.match(r.userUpdate.text, /staff_number = COALESCE\(staff_number, @staff_number\)/);
});

test('H040: tài khoản MỚI không nhận email thành viên chưa xác minh — dùng email giả .local, ghi chú cho người cấp', async () => {
	const r = await grant(member({ email: 'ke.gian@ngoai.vn' }), null);
	assert.equal(r.error, undefined, r.error?.message);
	assert.ok(r.userInsert);
	assert.match(r.userInsert.inputs.email, PLACEHOLDER);
	assert.notEqual(r.userInsert.inputs.email, 'ke.gian@ngoai.vn');
	assert.match(r.result.credentials[0].note, /chưa được xác minh/);
	assert.ok(r.result.credentials[0].password_plain, 'vẫn trả mật khẩu tạm cho người cấp');
});

test('H040 (đối chứng): thành viên không có email ⇒ email giả như cũ, không ghi chú', async () => {
	const r = await grant(member({ email: null }), null);
	assert.match(r.userInsert.inputs.email, PLACEHOLDER);
	assert.equal(r.result.credentials[0].note, null);
});

test('H078: getMembers khớp tài khoản qua EMAIL (không có mã NV) ⇒ has_existing_account = 1', async () => {
	memberRows = [
		{
			id: 'TM1',
			ho_ten: 'Nguyễn Văn B',
			user_id: null,
			staff_number: null,
			email: 'b@bv.vn',
			existing_full_name: 'Nguyễn Văn B',
			existing_match_kind: 'email',
		},
		{
			id: 'TM2',
			ho_ten: 'Phạm Văn E',
			user_id: null,
			staff_number: 77,
			email: null,
			existing_full_name: 'Đỗ Thị G',
			existing_match_kind: 'staff_number',
		},
		{ id: 'TM3', ho_ten: 'X', user_id: null, existing_full_name: null, existing_match_kind: null },
		{ id: 'TM4', ho_ten: 'Y', user_id: 'U9', existing_full_name: null, existing_match_kind: null },
	];
	const from = log.length;
	const out = await svc.getMembers('DT1');
	const q = log.slice(from).find((e) => /FROM topic_members tm/.test(e.text));
	// cùng điều kiện khớp với lúc cấp: theo dòng thành viên, mã NV HOẶC email
	assert.match(q.text, /ux\.email = tm\.email/);
	assert.match(q.text, /ux\.staff_number = tm\.staff_number/);
	const byId = Object.fromEntries(out.map((m) => [m.id, m]));
	assert.equal(byId.TM1.has_existing_account, 1);
	assert.equal(byId.TM1.existing_account_match, 'email');
	assert.equal(byId.TM1.existing_account_name_mismatch, false);
	assert.equal(byId.TM2.has_existing_account, 1);
	assert.equal(byId.TM2.existing_account_name_mismatch, true, 'báo trước người cấp: khác họ tên');
	assert.equal(byId.TM3.has_existing_account, 0);
	assert.equal(byId.TM4.has_existing_account, 0, 'đã liên kết ⇒ không phải "đã có tài khoản"');
	assert.ok(!('existing_full_name' in byId.TM2), 'không lộ họ tên tài khoản khớp');
});

// ─── H083: thu hẹp thông tin tài khoản trong GET /topics/:id/members ─────────────────────
const TEMPLATES = require('../../database/seed/system-roles.json');
const { narrowMemberAccounts } = require('../../src/modules/topics/topicPolicy');
const seedUser = (code) => {
	const t = TEMPLATES[code];
	const keys = new Set(Object.keys(t.grants));
	if (t.superuser) keys.add('system:manage');
	return {
		id: `U_${code}`,
		department_id: 'K1',
		permissions: keys,
		permissionScopes: new Map(Object.entries(t.grants).filter(([, s]) => s)),
	};
};
const ROW = {
	id: 'TM1',
	ho_ten: 'Nguyễn Văn B',
	account_granted: 1,
	user_id: 'U1',
	username: 'NVB_1234',
	account_is_active: 0,
	account_expires_at: '2030-12-31',
	has_existing_account: 1,
	existing_account_match: 'staff_number',
	existing_account_name_mismatch: false,
};
const ACCOUNT_FIELDS = [
	'username',
	'account_is_active',
	'account_expires_at',
	'has_existing_account',
	'existing_account_match',
	'existing_account_name_mismatch',
];

for (const code of ['topic_leader', 'member']) {
	test(`H083: ${code} (thành viên đề tài) không thấy username / trạng thái / hạn / cờ "đã có TK"`, () => {
		const [m] = narrowMemberAccounts([ROW], seedUser(code));
		for (const k of ACCOUNT_FIELDS) assert.ok(!(k in m), `không trả ${k}`);
		assert.equal(m.account_granted, 1, 'vẫn biết thành viên đã có tài khoản hay chưa');
		assert.equal(m.ho_ten, 'Nguyễn Văn B');
	});
}

for (const code of ['admin', 'research_manager', 'dept_head']) {
	test(`H083 (đối chứng): ${code} (users:read / người cấp) vẫn thấy thông tin tài khoản`, () => {
		const [m] = narrowMemberAccounts([ROW], seedUser(code));
		for (const k of ACCOUNT_FIELDS) assert.ok(k in m, `có ${k}`);
	});
}
