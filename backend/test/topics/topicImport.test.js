// Hồi quy nhập đề tài từ Excel (topicImportService): chạy thật importExcel (đọc file, xem
// trước, ghi) trên CSDL giả có giao dịch — thấy được dữ liệu CÒN LẠI sau khi 1 bước lỗi.
//   1. đề tài trùng tên trong đợt: thu hẹp theo khoa / thể loại, còn ≥ 2 thì bỏ dòng
//   2. họ tên trong file lệch người của MNV: bỏ thành viên; khớp thì lưu theo hồ sơ nhân sự
//   3. cộng sự không MNV lặp trong khối chỉ ghi 1 lần
//   4. đề tài + thành viên cùng 1 transaction: 1 người lỗi ⇒ không còn gì, không đổi trạng thái
//   5. nhập lại đặt tiếp trạng thái cho đề tài còn ở mức trước (chỉ tiến, không lùi)
//   6. có quy trình duyệt nhiều bước active: trạng thái đặt bằng người nhập THẬT (không còn
//      topicService.update(..., true) bỏ qua chốt chặn quy trình) ⇒ không có workflows:manage
//      thì không đổi được; có thì đổi được và đóng quy trình đang chạy của đề tài đã có
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');

process.env.PERSON_DUAL_WRITE = 'false'; // không đụng bảng persons

const { install } = require('../support/txFakeDb');

const state = {
	/** @type {any[]} */ users: [],
	/** @type {any[]} */ topics: [],
	/** @type {Record<string, any[]>} */ members: {},
	/** @type {string | null} */ failMember: null,
	workflowActive: false,
};

const fake = install((text, inputs) => {
	if (/SELECT id, name, abbr FROM categories/.test(text))
		return [
			{ id: 'C1', name: 'Đề tài cơ sở', abbr: 'DT' },
			{ id: 'C2', name: 'Sáng kiến', abbr: 'SK' },
		];
	if (/SELECT id, name, code FROM departments/.test(text))
		return [
			{ id: 'D1', name: 'Khoa Nội', code: 'NOI' },
			{ id: 'D2', name: 'Khoa Ngoại', code: 'NGOAI' },
		];
	if (/SELECT id, name, year FROM research_rounds/.test(text))
		return [{ id: 'R1', name: 'Đợt 1/2026', year: 2026 }];
	if (/FROM users WHERE staff_number IS NOT NULL/.test(text)) return state.users;
	if (/SELECT id, title, round_id, department_id, category_id, status FROM topics/.test(text))
		return state.topics;
	if (/SELECT \(SELECT abbr FROM categories/.test(text)) return [{ abbr: 'DT', year: 2026 }];
	if (/FROM topics t\s+LEFT JOIN research_rounds/.test(text)) {
		const t = state.topics.find((x) => x.id === inputs.id);
		return [{ id: inputs.id, status: t?.status ?? 'submitted', round_id: 'R1' }];
	}
	// H092: bổ sung thành viên vào đề tài có sẵn — đọc lại trạng thái có khoá trong transaction
	if (/SELECT status FROM topics WHERE id = @id FOR UPDATE/.test(text)) {
		const t = state.topics.find((x) => x.id === inputs.id);
		// lockStatus: trạng thái đổi giữa lúc đọc danh sách và lúc ghi (vd vừa được duyệt)
		return t ? [{ status: state.lockStatus?.[t.id] ?? t.status }] : [];
	}
	if (/FROM topic_members tm\s+LEFT JOIN users/.test(text))
		return state.members[inputs.topic_id] ?? [];
	if (/INSERT INTO topic_members/.test(text) && inputs.ho_ten === state.failMember)
		throw new Error('vi phạm ràng buộc giả lập');
	if (/SELECT @new_id AS id/.test(text)) return [{ id: inputs.new_id }];
	if (/SELECT 1 AS x WHERE EXISTS \(SELECT 1 FROM workflow_definitions/.test(text))
		return state.workflowActive ? [{ x: 1 }] : [];
	return undefined;
});

const svc = require('../../src/modules/topics/topicImportService');

// Người nhập: quản lý toàn viện có quyền phê duyệt (như vai trò admin mẫu) — trạng thái đặt
// qua topicService.update với đúng người này, không còn chế độ bỏ qua kiểm tra.
const ADMIN = {
	id: 'ADMIN',
	role_id: 'VT09',
	permissions: new Set(['topics:read', 'topics:create', 'topics:update', 'topics:approve']),
	permissionScopes: new Map([
		['topics:read', 'all'],
		['topics:create', 'all'],
		['topics:update', 'all'],
		['topics:approve', 'all'],
	]),
};

const HEADER = [
	'STT',
	'Khoa/phòng/TT',
	'Tên Sáng kiến/Đề tài',
	'Thể loại',
	'Vai trò',
	'Họ và tên',
	'Chức vụ',
	'MNV',
];
/** @param {any[][]} rows [stt, khoa, tên đề tài, thể loại, vai trò, họ tên, chức vụ, MNV] */
const xlsx = async (rows) => {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('Đề tài');
	ws.addRow(HEADER);
	for (const r of rows) ws.addRow(r);
	return Buffer.from(await wb.xlsx.writeBuffer());
};

const run = async (rows, { dry_run = false, status = 'submitted', actor = ADMIN } = {}) =>
	svc.importExcel(
		{
			buffer: await xlsx(rows),
			dry_run,
			defaults: { round_id: 'R1', article_type: 'de_tai', status },
		},
		actor,
	);

const reset = () => {
	fake.reset();
	state.users = [];
	state.topics = [];
	state.members = {};
	state.failMember = null;
	state.workflowActive = false;
	state.lockStatus = {};
};

const memberInserts = () => fake.written(/INSERT INTO topic_members/).map((w) => w.inputs);
const statusWrites = () =>
	fake.written(/UPDATE topics SET/).filter((w) => w.inputs.status !== undefined);

// ── 1. Đề tài trùng tên trong đợt ───────────────────────────────────────────────
const twin = (id, dept, cat = 'C1') => ({
	id,
	title: 'Đề tài A',
	round_id: 'R1',
	department_id: dept,
	category_id: cat,
	status: 'submitted',
});

test('1 trùng tên: khoa trong file chọn đúng đề tài, thành viên ghi vào đề tài đó', async () => {
	reset();
	state.topics = [twin('DT_2026_001', 'D1'), twin('DT_2026_002', 'D2')];
	const rows = [[1, 'Khoa Ngoại', 'Đề tài A', 'Đề tài cơ sở', '', 'Lê Văn C', '', '']];

	const preview = await run(rows, { dry_run: true });
	assert.equal(preview.rows[0].existing_id, 'DT_2026_002');
	assert.equal(preview.rows[0].valid, true);

	const out = await run(rows);
	assert.deepEqual(out.failures, []);
	assert.equal(out.completed, 1);
	assert.deepEqual(
		memberInserts().map((m) => m.topic_id),
		['DT_2026_002'],
	);
	assert.equal(fake.written(/INSERT INTO topics/).length, 0);
});

test('1 trùng tên: thể loại trong file cũng thu hẹp ứng viên', async () => {
	reset();
	state.topics = [twin('DT_2026_001', 'D1', 'C1'), twin('SK_2026_001', 'D1', 'C2')];
	const out = await run([[1, 'Khoa Nội', 'Đề tài A', 'Sáng kiến', '', 'Lê Văn C', '', '']], {
		dry_run: true,
	});
	assert.equal(out.rows[0].existing_id, 'SK_2026_001');
});

test('1 trùng tên: còn ≥ 2 đề tài khớp ⇒ báo "nhiều hồ sơ cùng khớp", không ghi gì', async () => {
	reset();
	state.topics = [twin('DT_2026_001', 'D1'), twin('DT_2026_002', 'D1')];
	const rows = [[1, 'Khoa Nội', 'Đề tài A', 'Đề tài cơ sở', '', 'Lê Văn C', '', '']];

	const preview = await run(rows, { dry_run: true });
	const r = preview.rows[0];
	assert.equal(r.valid, false);
	assert.equal(r.existing_id, null);
	assert.match(r.errors.join('\n'), /Nhiều hồ sơ cùng khớp.*DT_2026_001, DT_2026_002/);

	await run(rows);
	assert.equal(fake.committed.length, 0, JSON.stringify(fake.committed));
});

test('1 trùng tên: không đề tài nào cùng khoa/thể loại ⇒ bỏ dòng, không tạo đề tài trùng tên', async () => {
	reset();
	state.topics = [twin('DT_2026_001', 'D1')];
	const rows = [[1, 'Khoa Ngoại', 'Đề tài A', 'Đề tài cơ sở', '', 'Lê Văn C', '', '']];
	const preview = await run(rows, { dry_run: true });
	assert.equal(preview.rows[0].valid, false);
	assert.match(preview.rows[0].errors.join('\n'), /khác khoa\/thể loại \(DT_2026_001\)/);
	await run(rows);
	assert.equal(fake.committed.length, 0);
});

// ── 2. Họ tên ↔ MNV ─────────────────────────────────────────────────────────────
test('2 họ tên lệch người của MNV ⇒ bỏ thành viên kèm lý do, không ghép tên A với mã B', async () => {
	reset();
	state.users = [{ full_name: 'Trần Thị B', staff_number: 222, department_id: 'D2' }];
	const rows = [
		[1, 'Khoa Nội', 'Đề tài mới', 'Đề tài cơ sở', '', 'Nguyễn Văn A', '', 222],
		[1, 'Khoa Nội', 'Đề tài mới', 'Đề tài cơ sở', '', 'Lê Văn C', '', ''],
	];

	const preview = await run(rows, { dry_run: true });
	const r = preview.rows[0];
	assert.deepEqual(
		r.members.map((m) => m.name),
		['Lê Văn C'],
	);
	assert.match(
		r.warnings.join('\n'),
		/Dòng 2: họ tên "Nguyễn Văn A" không khớp MNV 222 \(Trần Thị B\)/,
	);

	await run(rows);
	const ins = memberInserts();
	assert.equal(ins.length, 1);
	assert.equal(ins[0].ho_ten, 'Lê Văn C');
	assert.ok(!ins.some((m) => m.staff_number === 222));
});

test('2 họ tên khớp MNV (khác học vị / dấu cách) ⇒ lưu theo hồ sơ nhân sự', async () => {
	reset();
	state.users = [{ full_name: 'Trần Thị B', staff_number: 222, department_id: 'D2' }];
	await run([[1, 'Khoa Nội', 'Đề tài mới', 'Đề tài cơ sở', '', 'ThS. trần  thị b', '', 222]]);
	const [m] = memberInserts();
	assert.equal(m.ho_ten, 'Trần Thị B');
	assert.equal(m.staff_number, 222);
	assert.equal(m.department_id, 'D2'); // khoa của người đó, không phải khoa đề tài
});

// ── 3. Cộng sự không MNV lặp ─────────────────────────────────────────────────────
test('3 cộng sự không MNV lặp trong khối ⇒ chỉ ghi 1 lần ngay lần nhập đầu', async () => {
	reset();
	const out = await run([
		[1, 'Khoa Nội', 'Đề tài mới', 'Đề tài cơ sở', '', 'Nguyễn Văn A', '', ''],
		[1, 'Khoa Nội', 'Đề tài mới', 'Đề tài cơ sở', '', 'Lê Cộng Sự', '', ''],
		[1, 'Khoa Nội', 'Đề tài mới', 'Đề tài cơ sở', '', 'Lê  cộng sự', '', ''],
	]);
	assert.deepEqual(out.failures, []);
	assert.equal(out.members_added, 2);
	assert.deepEqual(
		memberInserts().map((m) => m.ho_ten),
		['Nguyễn Văn A', 'Lê Cộng Sự'],
	);
});

test('3 nhập lại: người đã có (theo họ tên khi không MNV) không ghi thêm', async () => {
	reset();
	state.topics = [twin('DT_2026_001', 'D1')];
	state.members.DT_2026_001 = [{ ho_ten: 'Lê Cộng Sự', staff_number: null }];
	const out = await run([
		[1, 'Khoa Nội', 'Đề tài A', 'Đề tài cơ sở', '', 'Lê Cộng Sự', '', ''],
		[1, 'Khoa Nội', 'Đề tài A', 'Đề tài cơ sở', '', 'Lê Cộng Sự', '', ''],
	]);
	assert.equal(out.members_added, 0);
	assert.equal(memberInserts().length, 0);
});

// ── 4. Một transaction cho đề tài + thành viên ───────────────────────────────────
test('4 1 thành viên lỗi ⇒ hoàn tác cả đề tài lẫn thành viên, không đổi trạng thái', async () => {
	reset();
	state.failMember = 'Lê Văn C';
	const out = await run(
		[
			[1, 'Khoa Nội', 'Đề tài mới', 'Đề tài cơ sở', '', 'Nguyễn Văn A', '', ''],
			[1, 'Khoa Nội', 'Đề tài mới', 'Đề tài cơ sở', '', 'Lê Văn C', '', ''],
		],
		{ status: 'approved' },
	);
	assert.equal(out.inserted, 0);
	assert.equal(out.members_added, 0);
	assert.equal(fake.written(/INSERT INTO topics/).length, 0);
	assert.equal(memberInserts().length, 0);
	assert.equal(statusWrites().length, 0);
	assert.equal(out.failures.length, 1);
	assert.match(out.failures[0], /Lê Văn C \(dòng 3\).*chưa tạo đề tài/);
});

test('4 thành công ⇒ đề tài và thành viên commit cùng 1 transaction rồi mới đặt trạng thái', async () => {
	reset();
	const out = await run(
		[
			[1, 'Khoa Nội', 'Đề tài mới', 'Đề tài cơ sở', '', 'Nguyễn Văn A', '', ''],
			[1, 'Khoa Nội', 'Đề tài mới', 'Đề tài cơ sở', '', 'Lê Văn C', '', ''],
		],
		{ status: 'approved' },
	);
	assert.deepEqual(out.failures, []);
	assert.equal(out.inserted, 1);
	const scopes = fake.log
		.filter((l) => /INSERT INTO (topics|topic_members) /.test(l.text))
		.map((l) => l.scope);
	assert.equal(scopes.length, 3);
	assert.equal(new Set(scopes).size, 1, scopes.join(','));
	assert.equal(statusWrites().length, 1);
	assert.equal(statusWrites()[0].inputs.status, 'approved');
});

test('4 đề tài đã có: thành viên bổ sung lỗi ⇒ không còn ai, không đổi trạng thái', async () => {
	reset();
	state.topics = [twin('DT_2026_001', 'D1')];
	state.failMember = 'Lê Văn C';
	const out = await run(
		[
			[1, 'Khoa Nội', 'Đề tài A', 'Đề tài cơ sở', '', 'Nguyễn Văn A', '', ''],
			[1, 'Khoa Nội', 'Đề tài A', 'Đề tài cơ sở', '', 'Lê Văn C', '', ''],
		],
		{ status: 'approved' },
	);
	assert.equal(memberInserts().length, 0);
	assert.equal(statusWrites().length, 0);
	assert.match(out.failures[0], /chưa bổ sung thành viên nào cho đề tài DT_2026_001/);
});

// ── 5. Nhập lại đặt tiếp trạng thái ──────────────────────────────────────────────
test('5 đề tài đã có còn "Chờ phê duyệt" ⇒ xem trước báo, nhập lại đặt trạng thái', async () => {
	reset();
	state.topics = [twin('DT_2026_001', 'D1')];
	state.members.DT_2026_001 = [{ ho_ten: 'Nguyễn Văn A', staff_number: null }];
	const rows = [[1, 'Khoa Nội', 'Đề tài A', 'Đề tài cơ sở', '', 'Nguyễn Văn A', '', '']];

	const preview = await run(rows, { dry_run: true, status: 'approved' });
	assert.equal(preview.rows[0].status_update, 'approved');
	assert.equal(preview.summary.status_updates, 1);
	assert.match(preview.rows[0].warnings.join('\n'), /sẽ cập nhật trạng thái sang "Đã phê duyệt"/);

	const out = await run(rows, { status: 'approved' });
	assert.deepEqual(out.failures, []);
	assert.equal(out.status_updated, 1);
	assert.equal(memberInserts().length, 0);
	const [w] = statusWrites();
	assert.equal(w.inputs.status, 'approved');
	assert.equal(w.inputs.id, 'DT_2026_001');
});

test('5 không lùi / đổi ngang trạng thái đã có người xử lý', async () => {
	for (const [current, wanted] of [
		['approved', 'cancelled'],
		['rejected', 'approved'],
		['approved', 'submitted'],
		['supplement', 'approved'],
	]) {
		reset();
		state.topics = [{ ...twin('DT_2026_001', 'D1'), status: current }];
		const rows = [[1, 'Khoa Nội', 'Đề tài A', 'Đề tài cơ sở', '', 'Nguyễn Văn A', '', '']];
		const preview = await run(rows, { dry_run: true, status: wanted });
		assert.equal(preview.rows[0].status_update, null, `${current} → ${wanted}`);
		await run(rows, { status: wanted });
		assert.equal(statusWrites().length, 0, `${current} → ${wanted}`);
	}
});

// ── 6. Quy trình duyệt nhiều bước active ─────────────────────────────────────────
test('6 quy trình active, người nhập không có workflows:manage ⇒ không đặt được trạng thái (đề tài mới lẫn đã có)', async () => {
	reset();
	state.workflowActive = true;
	state.topics = [twin('DT_2026_001', 'D1')];
	state.members.DT_2026_001 = [{ ho_ten: 'Nguyễn Văn A', staff_number: null }];
	const out = await run(
		[
			[1, 'Khoa Nội', 'Đề tài A', 'Đề tài cơ sở', '', 'Nguyễn Văn A', '', ''],
			[2, 'Khoa Nội', 'Đề tài mới', 'Đề tài cơ sở', '', 'Lê Văn C', '', ''],
		],
		{ status: 'approved' },
	);
	assert.equal(statusWrites().length, 0);
	assert.equal(out.status_updated, 0);
	assert.equal(out.failures.length, 2);
	for (const f of out.failures)
		assert.match(f, /chưa đặt được trạng thái — Đề tài đang áp dụng quy trình duyệt nhiều bước/);
	assert.equal(fake.written(/UPDATE workflow_/).length, 0);
});

test('6 người nhập là người thật: thiếu actor (chỉ truyền mã) ⇒ lỗi lập trình, không ghi gì', async () => {
	reset();
	await assert.rejects(
		svc.importExcel({ buffer: await xlsx([]), dry_run: true, defaults: {} }, 'ADMIN'),
		/cần actor/,
	);
});

test('6 quy trình active, có workflows:manage ⇒ đặt được trạng thái, đóng quy trình đang chạy của đề tài đã có', async () => {
	reset();
	state.workflowActive = true;
	state.topics = [twin('DT_2026_001', 'D1')];
	state.members.DT_2026_001 = [{ ho_ten: 'Nguyễn Văn A', staff_number: null }];
	const manager = {
		...ADMIN,
		id: 'SUPER',
		permissions: new Set([...ADMIN.permissions, 'workflows:manage']),
	};
	const out = await run([[1, 'Khoa Nội', 'Đề tài A', 'Đề tài cơ sở', '', 'Nguyễn Văn A', '', '']], {
		status: 'cancelled',
		actor: manager,
	});
	assert.deepEqual(out.failures, []);
	assert.equal(out.status_updated, 1);
	assert.equal(statusWrites()[0].inputs.status, 'cancelled');
	const closed = fake.written(/UPDATE workflow_instances SET status = @wf_status/);
	assert.equal(closed.length, 1);
	assert.equal(closed[0].inputs.wf_entity_id, 'DT_2026_001');
	assert.equal(closed[0].inputs.wf_status, 'rejected'); // instance không có 'cancelled'
	// đóng quy trình cùng transaction với câu đổi trạng thái đề tài
	const scopeOf = (re) => fake.log.find((l) => re.test(l.text))?.scope;
	assert.equal(
		scopeOf(/UPDATE workflow_instances SET status = @wf_status/),
		scopeOf(/UPDATE topics SET[\s\S]*status = @status/),
	);
});

// ── H092: chỉ bổ sung thành viên cho đề tài còn đang xét ─────────────────────────
for (const status of ['approved', 'rejected', 'cancelled']) {
	test(`H092: đề tài có sẵn đang "${status}" ⇒ dòng bị loại, không thêm thành viên`, async () => {
		reset();
		state.topics = [{ ...twin('DT_2026_001', 'D1'), status }];
		const rows = [[1, 'Khoa Nội', 'Đề tài A', 'Đề tài cơ sở', '', 'Lê Văn C', '', '']];
		const preview = await run(rows, { dry_run: true });
		assert.equal(preview.rows[0].valid, false);
		assert.match(preview.rows[0].errors.join(' '), /chỉ bổ sung thành viên cho đề tài/);
		const out = await run(rows);
		assert.equal(out.completed, 0);
		assert.deepEqual(memberInserts(), []);
	});
}

test('H092 (đối chứng): đề tài có sẵn đang "supplement" ⇒ vẫn bổ sung thành viên', async () => {
	reset();
	state.topics = [{ ...twin('DT_2026_001', 'D1'), status: 'supplement' }];
	const out = await run([[1, 'Khoa Nội', 'Đề tài A', 'Đề tài cơ sở', '', 'Lê Văn C', '', '']]);
	assert.deepEqual(out.failures, []);
	assert.deepEqual(
		memberInserts().map((m) => m.topic_id),
		['DT_2026_001'],
	);
});

test('H092: đề tài vừa được duyệt sau lúc đọc danh sách ⇒ kiểm lại có khoá, không thêm thành viên', async () => {
	reset();
	state.topics = [twin('DT_2026_001', 'D1')];
	state.lockStatus = { DT_2026_001: 'approved' };
	const out = await run([[1, 'Khoa Nội', 'Đề tài A', 'Đề tài cơ sở', '', 'Lê Văn C', '', '']]);
	assert.equal(out.failures.length, 1);
	assert.match(out.failures[0], /Đã phê duyệt/);
	assert.deepEqual(memberInserts(), []);
});
