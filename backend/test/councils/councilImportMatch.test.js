// Hồi quy councilImportService.importExcel — đối chiếu người / đề tài khi nhập hội đồng từ
// Excel lịch bảo vệ (layout cột "Hội đồng" nhiều dòng: tên / khoa / vai trò):
//  1. ghế thay thế so theo NGƯỜI đã đối chiếu, không chỉ theo tên (2 cán bộ cùng tên khác khoa);
//  2. dòng lặp nguyên tên đề tài đã khớp là dòng trùng, không trượt sang tìm gần đúng;
//  3. chống trùng tính cả chuyên gia ngoài viện, không tạo hội đồng rỗng;
//  4. bộ 5 người trùng hội đồng đã có ⇒ bổ sung đề tài mới vào hội đồng đó;
//  5. chuyên gia ngoài viện trùng tên nhân viên không bị thay bằng tài khoản nội viện.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');

const fakeDb = require('../auth/fakeDb');
const { norm, dice } = require('../../src/utils/vietnameseText');

const ROLES = ['Chủ tịch', 'Thư ký', 'Phản biện 1', 'Phản biện 2', 'Thành viên'];
const NOI = 'Khoa Nội';
const user = (id, full_name, department_name = NOI) => ({
	id,
	full_name,
	department_id: department_name,
	department_name,
	specialty_group: 'Nội',
	qualification: null,
});
const BASE_USERS = [
	user('U1', 'Lê Văn Chủ'),
	user('U2', 'Lê Văn Thư'),
	user('U3', 'Lê Văn Phản'),
	user('U4', 'Lê Văn Biện'),
	user('U5', 'Lê Văn Viên'),
];
// 5 ghế [tên, khoa] theo thứ tự Chủ tịch → Thành viên
const BASE_SEATS = BASE_USERS.map((u) => [u.full_name, NOI]);

const state = { users: [], externals: [], topics: [], existing: [] };
const setup = ({ users = BASE_USERS, externals = [], topics = [], existing = [] } = {}) => {
	Object.assign(state, { users, externals, topics, existing });
	log.length = 0;
};

const log = fakeDb.install(async (text, inputs) => {
	// H047: kiểm ghế hội đồng — tài khoản cá nhân đang hoạt động
	if (/FROM users WHERE id = @seat_user_id/.test(text))
		return [{ full_name: 'Người ngồi ghế', is_active: true, is_shared: 0 }];
	if (/FROM research_rounds WHERE id = @id/.test(text)) return [{ id: 'DOT20261' }];
	if (/FROM users u\s+LEFT JOIN departments/.test(text)) return state.users;
	if (/FROM external_reviewers/.test(text)) return state.externals;
	if (/FROM topics t WHERE t.round_id/.test(text)) return state.topics;
	if (/FROM council_members cm/.test(text)) return state.existing;
	if (/SELECT @new_id AS id/.test(text)) return [{ id: 'HD_NEW' }];
	if (/FROM councils c\s+LEFT JOIN research_rounds/.test(text)) return [{ id: 'HD_NEW' }];
	// Gán đề tài: mọi đề tài trong lô còn trống ⇒ số dòng cập nhật = số mã đề tài
	if (/^\s*UPDATE topics SET council_id/.test(text))
		return Object.keys(inputs)
			.filter((k) => /^id\d+$/.test(k))
			.map(() => ({}));
	if (/^\s*UPDATE topics SET session/.test(text)) return [{}];
	if (/SELECT 1 AS x FROM topics/.test(text)) return [{ x: 1 }];
	return [];
});
require('../../src/modules/access/roleCodes').inputRoleId = async (req, name) =>
	req.input(name, null, 'R_DEPT');

const svc = require('../../src/modules/councils/councilImportService');

/** @param {{ title: string, seats: string[][] }[]} rows */
const buildFile = async (rows) => {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('Lịch bảo vệ');
	ws.addRow(['STT', 'Tên đề tài', 'Hội đồng', '', '', 'Phiên', 'Địa điểm']);
	rows.forEach((r, i) =>
		ws.addRow([
			i + 1,
			r.title,
			r.seats.map((s) => s[0]).join('\n'),
			r.seats.map((s) => s[1]).join('\n'),
			ROLES.slice(0, r.seats.length).join('\n'),
			'Phiên 1',
			'Hội trường A',
		]),
	);
	return Buffer.from(await wb.xlsx.writeBuffer());
};

const run = async (rows, dry_run) =>
	svc.importExcel({ buffer: await buildFile(rows), round_id: 'DOT20261', dry_run }, 'ADMIN');

const writes = (re) => log.filter((l) => re.test(l.text));
const assignedTopicIds = () =>
	writes(/^\s*UPDATE topics SET council_id/).flatMap((l) =>
		Object.entries(l.inputs)
			.filter(([k]) => /^id\d+$/.test(k))
			.map(([, v]) => v),
	);

// ─── 1. Ghế thay thế: hai cán bộ cùng tên ở hai khoa ────────────────────────
test('ghế thay thế: cùng tên khác khoa là người khác ⇒ ghi đúng người ở khoa trong file', async () => {
	const A_NOI = user('UA_NOI', 'Nguyễn Văn A', NOI);
	const A_NGOAI = user('UA_NGOAI', 'Nguyễn Văn A', 'Khoa Ngoại');
	setup({
		users: [...BASE_USERS, A_NOI, A_NGOAI],
		topics: [
			{ id: 'DT1', title: 'Đề tài một về tim mạch', council_id: null },
			{ id: 'DT2', title: 'Đề tài hai về hô hấp', council_id: null },
			{ id: 'DT3', title: 'Đề tài ba về phẫu thuật', council_id: null },
		],
	});
	const withReviewer = (dept) => [
		BASE_SEATS[0],
		BASE_SEATS[1],
		['Nguyễn Văn A', dept],
		BASE_SEATS[3],
		BASE_SEATS[4],
	];
	const rows = [
		{ title: 'Đề tài một về tim mạch', seats: withReviewer(NOI) },
		{ title: 'Đề tài hai về hô hấp', seats: withReviewer(NOI) },
		{ title: 'Đề tài ba về phẫu thuật', seats: withReviewer('Khoa Ngoại') },
	];

	const preview = await run(rows, true);
	assert.equal(preview.councils.length, 1);
	const [c] = preview.councils;
	assert.equal(c.seats.find((s) => s.role === 'reviewer1').matched.id, 'UA_NOI');
	const t3 = c.topics.find((t) => t.matched?.id === 'DT3');
	assert.deepEqual(
		t3.substitutes.map((s) => [s.role, s.matched?.id]),
		[['reviewer1', 'UA_NGOAI']],
	);
	for (const t of c.topics.filter((x) => x.matched?.id !== 'DT3')) {
		assert.equal(t.substitutes.length, 0);
	}

	setup({ users: state.users, topics: state.topics });
	await run(rows, false);
	const subs = writes(/INSERT INTO council_seat_substitutes/);
	assert.equal(subs.length, 1);
	assert.equal(subs[0].inputs.topic_id, 'DT3');
	assert.equal(subs[0].inputs.role, 'reviewer1');
	assert.equal(subs[0].inputs.user_id, 'UA_NGOAI');
});

// ─── 2. Dòng lặp đã khớp chính xác ───────────────────────────────────────────
test('dòng lặp nguyên tên đề tài: cảnh báo trùng, không gán thêm đề tài gần giống', async () => {
	const A = 'Nghiên cứu điều trị tăng huyết áp ở người cao tuổi';
	const B = 'Nghiên cứu điều trị tăng huyết áp ở người cao tuổi tại khoa';
	assert.ok(dice(norm(A), norm(B)) >= 0.85, 'tiền đề: B đủ giống A để tìm gần đúng vớ phải');
	setup({
		topics: [
			{ id: 'DTA', title: A, council_id: null },
			{ id: 'DTB', title: B, council_id: null },
		],
	});
	const rows = [
		{ title: A, seats: BASE_SEATS },
		{ title: A, seats: BASE_SEATS },
	];

	const preview = await run(rows, true);
	assert.equal(preview.topics_matched, 1);
	const [first, dup] = preview.councils[0].topics;
	assert.equal(first.matched.id, 'DTA');
	assert.equal(first.skip_assign, undefined);
	assert.equal(dup.matched.id, 'DTA');
	assert.equal(dup.skip_assign, true);
	assert.match(dup.warning, /Dòng lặp.*dòng 2/);
	assert.ok(preview.warnings.some((w) => /Dòng lặp/.test(w)));

	setup({ topics: state.topics });
	const r = await run(rows, false);
	assert.equal(r.topics_assigned, 1);
	assert.deepEqual(assignedTopicIds(), ['DTA']);
});

// ─── 3 + 4. Chống trùng có chuyên gia ngoài viện / bổ sung hội đồng đã có ─────
const EXPERT = { id: 'EX1', full_name: 'Phạm Chuyên Gia', organization: 'Bệnh viện Bạch Mai' };
const SEATS_WITH_EXPERT = [...BASE_SEATS.slice(0, 4), [EXPERT.full_name, EXPERT.organization]];
const EXISTING_WITH_EXPERT = [
	...BASE_USERS.slice(0, 4).map((u) => ({
		council_id: 'HD_OLD',
		user_id: u.id,
		external_reviewer_id: null,
	})),
	{ council_id: 'HD_OLD', user_id: null, external_reviewer_id: 'EX1' },
];

test('nhập lại file có chuyên gia ngoài viện: nhận ra trùng, không tạo hội đồng rỗng', async () => {
	const topics = [
		{ id: 'DT1', title: 'Đề tài một về tim mạch', council_id: 'HD_OLD' },
		{ id: 'DT2', title: 'Đề tài hai về hô hấp', council_id: 'HD_OLD' },
	];
	const rows = topics.map((t) => ({ title: t.title, seats: SEATS_WITH_EXPERT }));
	const env = { externals: [EXPERT], topics, existing: EXISTING_WITH_EXPERT };

	setup(env);
	const preview = await run(rows, true);
	const [c] = preview.councils;
	assert.equal(c.duplicate, true);
	assert.equal(c.duplicate_of, 'HD_OLD');
	assert.equal(c.topics_to_assign, 0);
	assert.equal(preview.topics_matched, 0);

	setup(env);
	const r = await run(rows, false);
	assert.equal(r.councils_created, 0);
	assert.equal(r.topics_assigned, 0);
	assert.equal(writes(/INSERT INTO councils/).length, 0);
	assert.equal(writes(/INSERT INTO council_members/).length, 0);
});

test('hội đồng mới mà mọi đề tài đã thuộc hội đồng khác: không tạo hội đồng', async () => {
	const topics = [{ id: 'DT1', title: 'Đề tài một về tim mạch', council_id: 'HD_KHAC' }];
	const rows = [{ title: topics[0].title, seats: BASE_SEATS }];

	setup({ topics });
	const preview = await run(rows, true);
	assert.equal(preview.councils[0].duplicate, false);
	assert.equal(preview.councils[0].topics_to_assign, 0);
	assert.ok(preview.warnings.some((w) => /không tạo hội đồng/.test(w)));

	setup({ topics });
	const r = await run(rows, false);
	assert.equal(r.councils_created, 0);
	assert.equal(writes(/INSERT INTO councils/).length, 0);
});

test('file bổ sung cho hội đồng đã có: gán đề tài mới vào hội đồng đó, xem trước đếm đúng', async () => {
	const topics = [
		{ id: 'DT1', title: 'Đề tài một về tim mạch', council_id: 'HD_OLD' },
		{ id: 'DT2', title: 'Đề tài hai về hô hấp', council_id: null },
	];
	const rows = topics.map((t) => ({ title: t.title, seats: SEATS_WITH_EXPERT }));
	const env = { externals: [EXPERT], topics, existing: EXISTING_WITH_EXPERT };

	setup(env);
	const preview = await run(rows, true);
	const [c] = preview.councils;
	assert.equal(c.duplicate_of, 'HD_OLD');
	assert.equal(c.topics_to_assign, 1);
	assert.equal(preview.topics_matched, 1);
	assert.ok(preview.warnings.some((w) => /bổ sung 1 đề tài vào hội đồng đó/.test(w)));

	setup(env);
	const r = await run(rows, false);
	assert.equal(r.councils_created, 0);
	assert.equal(r.councils_extended, 1);
	assert.equal(r.topics_assigned, 1);
	assert.equal(writes(/INSERT INTO councils/).length, 0);
	const upd = writes(/^\s*UPDATE topics SET council_id/);
	assert.equal(upd.length, 1);
	assert.equal(upd[0].inputs.council_id, 'HD_OLD');
	assert.deepEqual(assignedTopicIds(), ['DT2']);
	const session = writes(/^\s*UPDATE topics SET session/);
	assert.deepEqual(
		session.map((l) => [l.inputs.council_id, l.inputs.id0, l.inputs.id1, l.inputs.session]),
		[['HD_OLD', 'DT2', undefined, 'morning']],
	);
});

// ─── 5. Chuyên gia ngoài viện trùng tên nhân viên ────────────────────────────
const memberSeat = async ({ externals = [], dept }) => {
	const staff = user('U_TRAN', 'Trần Thị B', NOI);
	setup({
		users: [...BASE_USERS.slice(0, 4), staff],
		externals,
		topics: [{ id: 'DT1', title: 'Đề tài một về tim mạch', council_id: null }],
	});
	const preview = await run(
		[{ title: 'Đề tài một về tim mạch', seats: [...BASE_SEATS.slice(0, 4), ['Trần Thị B', dept]] }],
		true,
	);
	return { seat: preview.councils[0].seats.find((s) => s.role === 'member'), preview };
};
const EXPERT_B = { id: 'EX_B', full_name: 'Trần Thị B', organization: 'Bệnh viện Bạch Mai' };

test('chuyên gia trùng tên nhân viên: đơn vị trong file khớp danh bạ ⇒ chọn chuyên gia', async () => {
	const { seat } = await memberSeat({ externals: [EXPERT_B], dept: 'Bệnh viện Bạch Mai' });
	assert.deepEqual([seat.matched.type, seat.matched.id], ['external', 'EX_B']);
	assert.equal(seat.warning, undefined);
});

test('chuyên gia trùng tên nhân viên: đơn vị lệch cả hai ⇒ chọn chuyên gia, có cảnh báo', async () => {
	const { seat, preview } = await memberSeat({ externals: [EXPERT_B], dept: 'Đại học Y Hà Nội' });
	assert.deepEqual([seat.matched.type, seat.matched.id], ['external', 'EX_B']);
	assert.match(seat.warning, /không khớp/);
	assert.ok(preview.warnings.some((w) => /ghế member: .*cần kiểm tra lại/.test(w)));
});

test('đơn vị trong file lệch khoa nhân viên, không có trong danh bạ ⇒ không tự chọn nhân viên', async () => {
	const { seat, preview } = await memberSeat({ dept: 'Bệnh viện Bạch Mai' });
	assert.equal(seat.matched, undefined);
	assert.match(seat.error, /không tự chọn/);
	assert.ok(preview.warnings.some((w) => /ghế member: .*không tự chọn/.test(w)));
});

test('đơn vị trong file khớp khoa nhân viên ⇒ vẫn chọn nhân viên dù có chuyên gia trùng tên', async () => {
	const { seat } = await memberSeat({ externals: [EXPERT_B], dept: NOI });
	assert.deepEqual([seat.matched.type, seat.matched.id], ['user', 'U_TRAN']);
});

test('nhiều chuyên gia trùng tên, đơn vị không khớp ai ⇒ báo mơ hồ, không chọn', async () => {
	const { seat } = await memberSeat({
		externals: [EXPERT_B, { id: 'EX_B2', full_name: 'Trần Thị B', organization: 'BV Chợ Rẫy' }],
		dept: 'Đại học Y Hà Nội',
	});
	assert.equal(seat.matched, undefined);
	assert.match(seat.error, /2 chuyên gia ngoài viện cùng tên/);
});
