// Nhập danh sách người tham dự hội nghị từ Excel (seminarImportService.importExcel):
//  - MNV của B đi với họ tên của A ⇒ không liên kết, không lưu MNV, có cảnh báo;
//  - file ghi "Ngoại viện" mà chỉ trùng họ tên cán bộ ⇒ giữ ngoại viện + đơn vị;
//  - nhập lại cùng tệp ⇒ không thêm bản sao (kể cả người không có tài khoản);
//  - lần trước cấp CME lỗi ⇒ nhập lại cùng tệp vẫn xét cấp cho người đã nhập.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { install } = require('../support/txFakeDb');

const USERS = [
	{ id: 'UB', full_name: 'Trần Văn Bình', staff_number: 200, department_name: 'Khoa Nội' },
	{ id: 'UL', full_name: 'Nguyễn Thị Lan', staff_number: 300, department_name: 'Khoa Ngoại' },
];
const SEMINAR = { id: 'HT1', event_year: 2026, grants_cme: true, cme_default_credits: 2 };
const fake = install((text, _inputs, f) => {
	if (/FROM roles WHERE code/.test(text)) return [{ id: 'R_DEPT', code: 'dept_head' }];
	if (/FROM seminars WHERE id = @id/.test(text)) return [SEMINAR];
	if (/FROM users u/.test(text)) return USERS;
	if (/SELECT id, user_id, full_name, dob, dob_text, organization/.test(text))
		return f.written(/INSERT INTO seminar_participants/).map((w) => ({
			id: w.inputs.id,
			user_id: w.inputs.user_id,
			full_name: w.inputs.full_name,
			dob: w.inputs.dob,
			dob_text: w.inputs.dob_text,
			organization: w.inputs.organization,
		}));
	return undefined;
});
require('../../src/modules/events/eventService').broadcast = () => {};
require('../../src/modules/persons/personService').syncPersons = async () => {};
const cme = require('../../src/modules/seminars/seminarCmeService');
const cmeCalls = [];
let cmeFailOnce = false;
cme.issueCme = async (_sid, ids) => {
	cmeCalls.push(ids);
	if (cmeFailOnce) {
		cmeFailOnce = false;
		throw new Error('hết hạn khoá sổ CME');
	}
	return { issued: ids.length, from: 1, to: ids.length, year: 2026 };
};
const svc = require('../../src/modules/seminars/seminarImportService');

const HEAD = ['Họ và tên', 'Ngày sinh', 'Đơn vị công tác', 'MNV', 'Nguồn', 'Số tín chỉ'];
const xlsx = async (rows) => {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('DS');
	ws.addRow(HEAD);
	for (const r of rows) ws.addRow(r);
	return Buffer.from(await wb.xlsx.writeBuffer());
};
const run = async (rows, opts = {}) =>
	svc.importExcel(
		{ buffer: await xlsx(rows), seminar_id: 'HT1', canCme: true, ...opts },
		'U_ADMIN',
	);
const rowOf = (out, name) => out.rows.find((r) => r.raw_name === name);

test.beforeEach(() => {
	fake.reset();
	cmeCalls.length = 0;
	cmeFailOnce = false;
});

test('MNV của B + họ tên của A ⇒ không liên kết, không lưu MNV, có cảnh báo', async () => {
	const out = await run([['Nguyễn Văn An', '01/02/1985', '', 200, '', 3]], { dry_run: true });
	const r = rowOf(out, 'Nguyễn Văn An');
	assert.equal(r.matched_user, null);
	assert.equal(r.full_name, 'Nguyễn Văn An');
	assert.equal(r.staff_number, null);
	assert.ok(r.warnings.some((w) => /MNV 200 là của cán bộ Trần Văn Bình/.test(w)));
});

test('MNV + họ tên cùng khớp ⇒ liên kết như cũ (bỏ qua dấu / hoa thường)', async () => {
	const out = await run([['TRẦN VĂN BÌNH', '', '', 200, '', '']], { dry_run: true });
	const r = rowOf(out, 'TRẦN VĂN BÌNH');
	assert.equal(r.matched_user?.id, 'UB');
	assert.equal(r.source, 'internal');
});

test('"Ngoại viện" + chỉ trùng họ tên cán bộ ⇒ giữ ngoại viện và đơn vị, không liên kết', async () => {
	const out = await run([['Nguyễn Thị Lan', '', 'BV tỉnh X', '', 'Ngoại viện', '']], {
		dry_run: true,
	});
	const r = rowOf(out, 'Nguyễn Thị Lan');
	assert.equal(r.matched_user, null);
	assert.equal(r.source, 'external');
	assert.equal(r.organization, 'BV tỉnh X');
	assert.ok(r.warnings.some((w) => /giữ ngoại viện/.test(w)));
});

test('không ghi nguồn + trùng họ tên đúng 1 cán bộ ⇒ vẫn tự liên kết nội viện', async () => {
	const out = await run([['Nguyễn Thị Lan', '', '', '', '', '']], { dry_run: true });
	assert.equal(rowOf(out, 'Nguyễn Thị Lan').matched_user?.id, 'UL');
});

test('"Ngoại viện" kể cả khi khớp MNV + họ tên ⇒ vẫn giữ ngoại viện, cảnh báo', async () => {
	const out = await run([['Nguyễn Thị Lan', '', 'BV X', 300, 'Ngoại viện', '']], {
		dry_run: true,
	});
	const r = rowOf(out, 'Nguyễn Thị Lan');
	assert.equal(r.matched_user, null);
	assert.equal(r.source, 'external');
	assert.equal(r.organization, 'BV X');
	assert.ok(r.warnings.some((w) => /MNV \+ họ tên khớp cán bộ .*giữ ngoại viện/.test(w)));
});

const FILE = [
	['Trần Văn Bình', '', '', 200, 'Nội viện', 3],
	['Lê Văn Cường', '01/01/1980', 'BV tỉnh X', '', 'Ngoại viện', 3],
	['Phạm Thị Dung', '', 'BV tỉnh Y', '', 'Ngoại viện', 3],
];

test('nhập lại cùng tệp ⇒ không thêm bản sao, kể cả người không tài khoản', async () => {
	const first = await run(FILE);
	assert.equal(first.inserted, 3);
	const again = await run(FILE);
	assert.equal(again.inserted, 0);
	assert.equal(again.skipped_existing, 3);
	assert.equal(fake.written(/INSERT INTO seminar_participants/).length, 3);
	// Bản xem trước của lần nhập lại cũng báo trước
	const preview = await run(FILE, { dry_run: true });
	assert.equal(preview.summary.existing, 3);
});

test('dòng lặp lại trong cùng file ⇒ chỉ thêm 1', async () => {
	const out = await run([FILE[1], FILE[1]]);
	assert.equal(out.inserted, 1);
	assert.equal(fake.written(/INSERT INTO seminar_participants/).length, 1);
});

test('cấp CME lỗi ⇒ nhập lại cùng tệp vẫn xét cấp cho người đã nhập, đúng thứ tự file', async () => {
	cmeFailOnce = true;
	const first = await run(FILE, { issue_cme: true });
	assert.equal(first.cme_issued, 0);
	assert.ok(first.warnings.some((w) => /chưa cấp được số CME/.test(w)));
	const ids = fake.written(/INSERT INTO seminar_participants/).map((w) => w.inputs.id);
	assert.deepEqual(cmeCalls[0], ids);

	const again = await run(FILE, { issue_cme: true });
	assert.equal(again.inserted, 0);
	assert.deepEqual(cmeCalls[1], ids, 'xét lại đủ 3 người theo thứ tự file');
	assert.equal(again.cme_issued, 3);
});

test('nhập dùng khoá theo hội nghị (2 lượt nhập cùng lúc không cùng thêm 1 người)', async () => {
	const db = require('../../src/config/db');
	const locks = [];
	const orig = db.lockResource;
	db.lockResource = async (_tx, key) => {
		locks.push(key);
		return true;
	};
	try {
		await run(FILE);
	} finally {
		db.lockResource = orig;
	}
	assert.deepEqual(locks, ['seminar_participants_import:HT1']);
});
