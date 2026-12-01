// Nhập ghi nhận CME từ Excel (cmeRecordImportService.importExcel):
//  1. Họ tên của A + Mã NV của B ⇒ dòng không hợp lệ, không ghi tín chỉ cho B;
//  2. tự tạo NV mới: hai người khác tên cùng 1 Mã NV mới ⇒ dòng sau bị bỏ, không gộp tài khoản;
//  3. hai lượt nhập chạy chồng nhau ⇒ chỉ 1 bản ghi (kiểm tra trùng lúc ghi, có khóa theo người);
//  4. khóa so trùng gồm cả danh mục, vai trò, Đến ngày — khác một trong số đó không phải trùng;
//  5. tài khoản mới + hoạt động của người đó cùng 1 giao dịch: không lưu được hoạt động nào thì
//     không còn tài khoản, không gửi thông báo; kết quả đếm đúng.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { install } = require('../support/txFakeDb');

const USERS = [{ id: 'UB', full_name: 'Trần Văn Bình', staff_number: 200 }];
const CATEGORIES = [
	{ id: 'C1', name: 'Hội thảo', group_id: 'G1', conversion_value: 0, group_name: 'Nhóm 1' },
	{ id: 'C2', name: 'Tự học', group_id: 'G1', conversion_value: 0, group_name: 'Nhóm 1' },
];
/** Ghi nhận đã có trong hệ thống (ngoài các câu INSERT của test) */
let EXISTING = [];

// Ghi nhận CME đã commit: EXISTING + các câu INSERT INTO cme_records đã commit
const records = (f) => [
	...EXISTING,
	...f.written(/INSERT INTO cme_records/).map((w) => ({
		user_id: w.inputs.user_id,
		year: w.inputs.year,
		category_id: w.inputs.category_id,
		title: w.inputs.title,
		role: w.inputs.role,
		activity_date: w.inputs.activity_date,
		end_date: w.inputs.end_date,
		credits: w.inputs.credits,
	})),
];

const fake = install((text, inputs, f) => {
	if (/FROM roles WHERE code/.test(text))
		return [
			{ id: 'R_DEPT', code: 'dept_head' },
			{ id: 'R_MEMBER', code: 'member' },
		];
	if (/SELECT id, full_name, staff_number FROM users WHERE is_active/.test(text)) return USERS;
	if (/FROM cme_credit_categories c LEFT JOIN cme_credit_groups/.test(text)) return CATEGORIES;
	if (/SELECT id, name, code FROM departments$/.test(text.trim()))
		return [{ id: 'K1', name: 'Khoa Nội', code: 'NOI' }];
	if (/SELECT staff_number, is_active FROM users/.test(text))
		return USERS.map((u) => ({ staff_number: u.staff_number, is_active: true }));
	if (/FROM topic_members/.test(text)) return [];
	// Bước ghi kiểm tra trùng theo 1 người; bước xem trước đọc theo danh sách người
	if (/FROM cme_records WHERE user_id = @user_id/.test(text))
		return records(f).filter((r) => r.user_id === inputs.user_id && r.year === inputs.year);
	if (/FROM cme_records/.test(text) && /SELECT/.test(text)) {
		if (gate && --gate.waitFor === 0) gate.open();
		const users = JSON.parse(inputs.users || '[]');
		return records(f).filter((r) => users.includes(r.user_id));
	}
	if (/SELECT id FROM users WHERE username/.test(text)) return [];
	return undefined;
});

// Khóa tư vấn giả có chờ thật: giữ tới khi giao dịch kết thúc, giao dịch đang giữ thì lấy lại
// được ngay (như pg_advisory_xact_lock), để hai lượt nhập chạy chồng nhau phải xếp hàng ở bước
// kiểm tra trùng.
const db = require('../../src/config/db');
/** @type {Map<string, { owner: any, done: Promise<void> }>} */
const locks = new Map();
// Cổng chặn mọi giao dịch tới khi đủ số lượt xem trước (dựng cảnh hai lượt nhập cùng đọc
// "chưa có bản ghi" rồi mới ghi); null = không chặn.
/** @type {{ waitFor: number, open: () => void, opened: Promise<void> } | null} */
let gate = null;
const plainTx = db.withTransaction;
db.withTransaction = async (fn) => {
	if (gate) await gate.opened;
	/** @type {(() => void)[]} */
	const held = [];
	try {
		return await plainTx((tx) => {
			/** @type {any} */ (tx).held = held;
			return fn(tx);
		});
	} finally {
		for (const release of held) release();
	}
};
db.lockResource = async (tx, resource) => {
	while (locks.has(resource)) {
		const cur = /** @type {{ owner: any, done: Promise<void> }} */ (locks.get(resource));
		if (cur.owner === tx) return true;
		await cur.done;
	}
	/** @type {() => void} */
	let release = () => {};
	const done = new Promise((r) => {
		release = () => r(undefined);
	});
	locks.set(resource, { owner: tx, done: /** @type {Promise<void>} */ (done) });
	/** @type {any} */ (tx).held.push(() => {
		locks.delete(resource);
		release();
	});
	return true;
};

require('../../src/modules/events/eventService').broadcast = () => {};
require('../../src/modules/persons/personService').syncPerson = async () => null;
let seq = 0;
require('../../src/modules/topics/topicMemberService').genUserIdInTx = async () => `NVNOI${++seq}`;
const notificationService = require('../../src/modules/notifications/notificationService');
/** @type {string[][]} */
const notified = [];
notificationService.pushWithEmail = async (_type, _title, ids) => {
	notified.push(ids);
};
notificationService.push = async () => {};

const svc = require('../../src/modules/cme/cmeRecordImportService');

const HEAD = ['Mã NV', 'Họ và tên', 'Danh mục', 'Tên hoạt động', 'Vai trò', 'Giờ tín chỉ'];
const HEAD_DATES = [...HEAD, 'Từ ngày', 'Đến ngày'];
const xlsx = async (rows) => {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('CME');
	ws.addRow(rows[0].length > HEAD.length ? HEAD_DATES : HEAD);
	for (const r of rows) ws.addRow(r);
	return Buffer.from(await wb.xlsx.writeBuffer());
};
const run = async (rows, { dry_run = false, ...defaults } = {}) =>
	svc.importExcel(
		{ buffer: await xlsx(rows), dry_run, defaults: { year: 2026, ...defaults } },
		'U_ADMIN',
	);
const inserts = () => fake.written(/INSERT INTO cme_records/);
const userInserts = () => fake.written(/INSERT INTO users/);

test.beforeEach(() => {
	fake.reset();
	EXISTING = [];
	notified.length = 0;
	gate = null;
});

// ─── 1. Mã NV của B, họ tên của A ────────────────────────────────────────────

test('Mã NV của B + họ tên của A ⇒ dòng không hợp lệ, có lý do, không ghi gì', async () => {
	const preview = await run([[200, 'Nguyễn Văn An', '', 'Hội nghị', '', 3]], { dry_run: true });
	const [r] = preview.rows;
	assert.equal(r.valid, false);
	assert.equal(r.user_id, null);
	assert.equal(r.name_conflict, true);
	assert.ok(r.warnings.some((w) => /khác hệ thống "Trần Văn Bình" \(Mã NV 200\)/.test(w)));

	// Bật tự tạo NV cũng không tạo người mới cho Mã NV đã có chủ
	const out = await run([[200, 'Nguyễn Văn An', '', 'Hội nghị', '', 3]], { create_missing: true });
	assert.equal(out.inserted, 0);
	assert.equal(inserts().length, 0);
	assert.equal(userInserts().length, 0);
	assert.equal(out.skipped_rows[0].missing_user, false, 'không gợi ý "Thêm NV" cho Mã NV này');
});

test('Mã NV + họ tên cùng một người (khác hoa thường / dấu cách) ⇒ vẫn nhập', async () => {
	const out = await run([[200, 'TRẦN  VĂN BÌNH', '', 'Hội nghị', '', 3]]);
	assert.equal(out.inserted, 1);
	assert.equal(inserts()[0].inputs.user_id, 'UB');
});

// ─── 2. Hai người khác tên cùng 1 Mã NV mới ─────────────────────────────────

test('Tự tạo NV: Mã NV mới dùng cho hai người khác tên ⇒ chỉ dòng đầu được nhập', async () => {
	const rows = [
		[900, 'Lê Văn Cường', '', 'Hội nghị A', '', 2],
		[900, 'Phạm Thị Dung', '', 'Hội nghị B', '', 5],
		[900, '', '', 'Hội nghị C', '', 1],
	];
	const preview = await run(rows, { dry_run: true, create_missing: true });
	assert.equal(preview.rows[0].valid, true);
	assert.equal(preview.rows[1].valid, false);
	assert.equal(preview.rows[1].new_staff, null);
	assert.ok(
		preview.rows[1].warnings.some((w) => /đã dùng cho "Lê Văn Cường" ở dòng trước/.test(w)),
	);
	assert.equal(preview.rows[2].valid, true, 'dòng trống họ tên vẫn theo người của dòng đầu');
	assert.equal(preview.summary.new_staff, 1);

	const out = await run(rows, { create_missing: true });
	assert.equal(userInserts().length, 1);
	assert.equal(userInserts()[0].inputs.full_name, 'Lê Văn Cường');
	assert.equal(out.created_staff.length, 1);
	assert.deepEqual(
		inserts().map((w) => w.inputs.title),
		['Hội nghị A', 'Hội nghị C'],
	);
	const skipped = out.skipped_rows.find((r) => r.full_name_raw === 'Phạm Thị Dung');
	assert.equal(skipped.user_id, null);
	assert.equal(skipped.missing_user, false);
});

// ─── 3. Hai lượt nhập chạy chồng nhau ───────────────────────────────────────

test('Hai lượt nhập cùng file chạy song song ⇒ chỉ 1 bản ghi cho mỗi hoạt động', async () => {
	const rows = [
		[200, 'Trần Văn Bình', '', 'Hội nghị tim mạch', '', 3],
		[200, 'Trần Văn Bình', '', 'Tự học online', '', 1],
	];
	// Cả hai lượt xem trước xong (đều chưa thấy bản ghi nào) rồi mới bắt đầu ghi
	/** @type {() => void} */
	let open = () => {};
	const opened = new Promise((r) => {
		open = () => r(undefined);
	});
	gate = { waitFor: 2, open, opened: /** @type {Promise<void>} */ (opened) };
	const [a, b] = await Promise.all([run(rows), run(rows)]);
	gate = null;
	assert.ok(
		[...a.skipped_rows, ...b.skipped_rows, ...a.warnings, ...b.warnings].every(
			(x) => !/Trùng ghi nhận đã có trong hệ thống/.test(JSON.stringify(x)),
		),
		'bước xem trước của cả hai lượt đều chưa thấy trùng',
	);
	assert.equal(inserts().length, 2);
	assert.equal(a.inserted + b.inserted, 2);
	const dupRows = [...a.skipped_rows, ...b.skipped_rows];
	assert.equal(dupRows.length, 2);
	assert.ok(dupRows.every((r) => r.duplicate === 'existing'));
	assert.ok(dupRows.every((r) => r.warnings.some((w) => /Trùng ghi nhận vừa có/.test(w))));
});

test('Chọn nhập cả dòng trùng ⇒ bước ghi không chặn', async () => {
	EXISTING = [
		{
			user_id: 'UB',
			year: 2026,
			category_id: null,
			title: 'Hội nghị tim mạch',
			role: null,
			activity_date: null,
			end_date: null,
			credits: 3,
		},
	];
	const rows = [[200, 'Trần Văn Bình', '', 'Hội nghị tim mạch', '', 3]];
	const out = await run(rows, { include_duplicates: true });
	assert.equal(out.inserted, 1);
});

// ─── 4. Khóa so trùng có danh mục, vai trò, Đến ngày ────────────────────────

test('Khác danh mục / vai trò / Đến ngày ⇒ không phải trùng, cả lúc xem trước lẫn lúc ghi', async () => {
	EXISTING = [
		{
			user_id: 'UB',
			year: 2026,
			category_id: 'C2',
			title: 'Hội nghị tim mạch',
			role: 'Báo cáo viên',
			activity_date: '2026-03-01',
			end_date: '2026-03-02',
			credits: 4,
		},
	];
	const same = [200, 'Trần Văn Bình', 'Tự học', 'Hội nghị tim mạch', 'Báo cáo viên', 4];
	const rows = [
		[...same, '01/03/2026', '02/03/2026'], // trùng hoàn toàn
		[200, 'Trần Văn Bình', 'Hội thảo', ...same.slice(3), '01/03/2026', '02/03/2026'], // khác danh mục
		[...same.slice(0, 4), 'Tham dự', 4, '01/03/2026', '02/03/2026'], // khác vai trò
		[...same, '01/03/2026', '03/03/2026'], // khác Đến ngày
	];
	const preview = await run(rows, { dry_run: true });
	assert.deepEqual(
		preview.rows.map((r) => r.duplicate),
		['existing', null, null, null],
	);

	const out = await run(rows);
	assert.equal(out.inserted, 3);
	assert.deepEqual(
		inserts().map((w) => [w.inputs.category_id, w.inputs.role, w.inputs.end_date]),
		[
			['C1', 'Báo cáo viên', '2026-03-02'],
			['C2', 'Tham dự', '2026-03-02'],
			['C2', 'Báo cáo viên', '2026-03-03'],
		],
	);
});

test('Hai dòng trong file chỉ khác vai trò ⇒ không đánh dấu trùng dòng trong file', async () => {
	const rows = [
		[200, 'Trần Văn Bình', '', 'Hội nghị', 'Chủ tọa', 2],
		[200, 'Trần Văn Bình', '', 'Hội nghị', 'Báo cáo viên', 2],
		[200, 'Trần Văn Bình', '', 'Hội nghị', 'Báo cáo viên', 2],
	];
	const preview = await run(rows, { dry_run: true });
	assert.deepEqual(
		preview.rows.map((r) => r.duplicate),
		[null, null, 'file'],
	);
});

// ─── 5. Tài khoản mới + hoạt động cùng 1 giao dịch ─────────────────────────

test('Tự tạo NV: lưu hoạt động lỗi ⇒ không còn tài khoản, không thông báo, đếm đúng', async () => {
	fake.failOnce(/INSERT INTO cme_records/);
	const out = await run([[901, 'Võ Thị Em', '', 'Hội nghị', '', 2]], { create_missing: true });
	assert.equal(userInserts().length, 0, 'tài khoản đã hoàn tác');
	assert.equal(inserts().length, 0);
	assert.equal(out.inserted, 0);
	assert.equal(out.created_staff.length, 0);
	assert.equal(notified.length, 0);
	assert.ok(out.warnings.some((w) => /Không tạo được nhân viên Võ Thị Em \(Mã NV 901\)/.test(w)));
	assert.equal(out.skipped_rows[0].missing_user, true, 'vẫn cho "Thêm NV" rồi nhập tiếp');
});

test('Tự tạo NV: một dòng của người đó lỗi ⇒ hoàn tác cả người, người khác vẫn nhập', async () => {
	const rows = [
		[902, 'Đỗ Văn Phúc', '', 'Hội nghị 1', '', 2],
		[903, 'Hồ Thị Giang', '', 'Hội nghị 2', '', 2],
		[903, 'Hồ Thị Giang', '', 'Hội nghị 3', '', 2],
	];
	// Người mới tạo tuần tự theo thứ tự trong file ⇒ câu chèn đầu tiên (của Phúc) lỗi
	fake.failOnce(/INSERT INTO cme_records/, new Error('lỗi ghi giả lập'));
	const out = await run(rows, { create_missing: true });
	assert.deepEqual(
		userInserts().map((w) => w.inputs.full_name),
		['Hồ Thị Giang'],
	);
	assert.equal(out.created_staff.length, 1);
	assert.equal(out.created_staff[0].full_name, 'Hồ Thị Giang');
	assert.equal(out.inserted, 2);
	assert.equal(inserts().length, 2);
	assert.ok(inserts().every((w) => w.inputs.user_id === out.created_staff[0].id));
	assert.deepEqual(notified, [[out.created_staff[0].id]]);
});

test('Tự tạo NV: mọi hoạt động lưu được ⇒ tài khoản + hoạt động cùng commit, thông báo 1 lần', async () => {
	const rows = [
		[904, 'Bùi Văn Hải', '', 'Hội nghị 1', '', 2],
		[904, 'Bùi Văn Hải', '', 'Hội nghị 2', '', 3],
	];
	const out = await run(rows, { create_missing: true });
	assert.equal(userInserts().length, 1);
	assert.equal(out.created_staff.length, 1);
	assert.equal(out.inserted, 2);
	assert.equal(out.skipped_rows.length, 0);
	assert.ok(inserts().every((w) => w.inputs.user_id === out.created_staff[0].id));
	assert.deepEqual(notified, [[out.created_staff[0].id]]);
});

// ─── H120: lỗi CSDL khi lưu dòng không lộ tên ràng buộc / cột cho người nhập ──
const pgError = (code, message, extra = {}) =>
	Object.assign(new Error(message), { code, severity: 'ERROR', ...extra });

test('Lưu dòng lỗi CSDL ⇒ cảnh báo thân thiện, không lộ tên ràng buộc / cột PostgreSQL', async () => {
	fake.failOnce(
		/INSERT INTO cme_records/,
		pgError(
			'23514',
			'new row for relation "cme_records" violates check constraint "chk_cme_credits"',
			{
				constraint: 'chk_cme_credits',
			},
		),
	);
	const out = await run([[200, 'Trần Văn Bình', '', 'Hội nghị', '', 3]]);
	assert.equal(out.inserted, 0);
	const text = JSON.stringify(out);
	assert.doesNotMatch(text, /chk_cme_credits|cme_records|violates/);
	assert.match(
		out.skipped_rows[0].warnings.join(' '),
		/Lỗi khi lưu: Có giá trị nằm ngoài điều kiện cho phép/,
	);
});

test('Tự tạo NV: lỗi CSDL khi lưu ⇒ lý do thân thiện, không lộ cột PostgreSQL', async () => {
	fake.failOnce(
		/INSERT INTO cme_records/,
		pgError(
			'23502',
			'null value in column "category_id" of relation "cme_records" violates not-null constraint',
			{
				column: 'category_id',
			},
		),
	);
	const out = await run([[905, 'Lê Thị Kim', '', 'Hội nghị', '', 2]], { create_missing: true });
	// chỉ xét các câu thông báo (row còn có khoá category_id của chính dữ liệu dòng)
	const text = JSON.stringify([out.warnings, out.skipped_rows.map((r) => r.warnings)]);
	assert.doesNotMatch(text, /category_id|cme_records|not-null/);
	assert.ok(out.warnings.some((w) => /Thiếu thông tin bắt buộc/.test(w)));
});
