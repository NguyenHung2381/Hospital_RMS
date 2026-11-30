// Nhập CCHN từ Excel không được ghi nhầm người / lẫn dữ liệu / ghi dở / đè chỉnh sửa người khác
// (staffLicenseImportService) — CSDL giả có giao dịch (txFakeDb) để thấy dữ liệu ĐÃ commit.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { install } = require('../support/txFakeDb');

// Đồng bộ persons sau khi ghi ngày sinh không thuộc phạm vi test này
process.env.PERSON_DUAL_WRITE = 'false';

const HEADER = [
	'MNV',
	'Họ và tên',
	'Ngày tháng năm sinh',
	'Phạm vi hành nghề ĐƠN',
	'Số CCHN',
	'Nơi cấp khác Nghệ An',
	'Ngày cấp chứng chỉ hành nghề',
];

/** @param {any[][]} rows */
async function buildFile(rows) {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('HN');
	ws.addRow(HEADER);
	for (const r of rows) ws.addRow(r);
	return wb.xlsx.writeBuffer();
}

const AN = {
	user_id: 'NV1001',
	staff_number: 1001,
	full_name: 'Nguyễn Văn An',
	department_name: null,
	license_id: 'LIC1',
	license_no: '000111/NA-CCHN',
	issued_date: '2015-03-15',
	issuing_authority: 'Sở Y tế Nghệ An',
	practice_scope: 'Khám bệnh, chữa bệnh nội khoa',
	date_of_birth: '1975-05-20',
};
const BINH = {
	user_id: 'NV1002',
	staff_number: 1002,
	full_name: 'Trần Thị Bình',
	department_name: null,
	license_id: null,
	date_of_birth: null,
};

/** @type {any[]} */
let users = [];
const fake = install(async (text) => (text.includes('FROM users u') ? users : undefined));
const { importExcel } = require('../../src/modules/staffLicenses/staffLicenseImportService');

const DOB_BINH = new Date(Date.UTC(1972, 8, 4));
const uniqueViolation = () =>
	Object.assign(new Error('duplicate key value violates unique constraint'), {
		code: '23505',
		severity: 'ERROR',
	});

/** @param {any[][]} rows @param {boolean} dry_run */
const run = async (rows, dry_run) =>
	importExcel({ buffer: await buildFile(rows), dry_run }, 'ADMIN');

test.beforeEach(() => {
	fake.reset();
	users = [{ ...AN }, { ...BINH }];
});

test('MNV và họ tên lệch nhau: bỏ qua dòng kèm lý do, không ghi gì cho người mang MNV đó', async () => {
	// Dòng ghi tên An nhưng mang MNV của Bình
	const rows = [
		[1002, 'Nguyễn Văn An', DOB_BINH, 'Nội khoa', '000999/NA-CCHN', null, '01/01/2020'],
	];

	const preview = await run(rows, true);
	assert.deepEqual(preview.rows, []);
	assert.equal(preview.skipped.length, 1);
	assert.equal(preview.skipped[0].row, 2);
	assert.match(preview.skipped[0].reason, /Nguyễn Văn An.*khác tên.*1002.*Trần Thị Bình/);

	const res = await run(rows, false);
	assert.equal(res.written, 0);
	assert.deepEqual(fake.committed, [], 'không ghi CCHN hay ngày sinh cho Bình');
});

test('họ tên chỉ khác dấu / hoa thường / khoảng trắng vẫn coi là khớp', async () => {
	const res = await run([[1002, '  TRAN thi  binh ', DOB_BINH]], false);
	assert.equal(res.written, 1);
	assert.equal(fake.written(/UPDATE users SET/).length, 1);
});

test('2 dòng trùng MNV, dòng sau ghi tên người khác: dòng sau bị bỏ qua, không ghép ngày sinh vào hồ sơ', async () => {
	const rows = [
		[1001, 'Nguyễn Văn An', null, null, '000111/NA-CCHN', 'Sở Y tế Hà Tĩnh'],
		[1001, 'Trần Thị Bình', DOB_BINH],
	];
	const preview = await run(rows, true);
	assert.deepEqual(
		preview.skipped.map((s) => s.row),
		[3],
	);
	assert.match(preview.skipped[0].reason, /khác tên/);
	const [an] = preview.rows;
	assert.equal(an.user_values.date_of_birth, undefined, 'không lấy ngày sinh của dòng tên Bình');

	await run(rows, false);
	assert.deepEqual(fake.written(/UPDATE users SET/), []);
	const [lic] = fake.written(/staff_practice_licenses/);
	assert.equal(lic.inputs.user_id, 'NV1001');
	assert.equal(lic.inputs.issuing_authority, 'Sở Y tế Hà Tĩnh');
});

test('2 dòng trùng MNV mâu thuẫn dữ liệu (dòng sau để trống tên): không gộp, bỏ qua cả nhóm và báo rõ trường lệch', async () => {
	const rows = [
		[1002, 'Trần Thị Bình', null, null, '000222/NA-CCHN'],
		[1002, '', new Date(Date.UTC(1980, 0, 1)), null, '000333/NA-CCHN'],
	];
	const preview = await run(rows, true);
	assert.deepEqual(preview.rows, []);
	assert.deepEqual(
		preview.skipped.map((s) => s.row),
		[2, 3],
	);
	for (const s of preview.skipped) {
		assert.match(s.reason, /MNV 1002 có 2 dòng \(2, 3\)/);
		assert.match(s.reason, /Số CCHN/);
		assert.doesNotMatch(s.reason, /Ngày sinh/, 'ô trống ở dòng đầu không tính là mâu thuẫn');
	}

	const res = await run(rows, false);
	assert.equal(res.written, 0);
	assert.deepEqual(fake.committed, []);
});

test('2 dòng trùng MNV bổ sung cho nhau (không mâu thuẫn): vẫn gộp như trước', async () => {
	const rows = [
		[1002, 'Trần Thị Bình', DOB_BINH],
		[1002, 'Trần Thị Bình', null, 'Điều dưỡng', '000222/NA-CCHN'],
	];
	const preview = await run(rows, true);
	assert.deepEqual(preview.skipped, []);
	const [binh] = preview.rows;
	assert.equal(binh.status, 'new');
	assert.equal(binh.values.license_no, '000222/NA-CCHN');
	assert.equal(binh.user_values.date_of_birth, '1972-09-04');
	assert.ok(binh.warnings.some((w) => /Trùng MNV ở các dòng 2, 3 — đã gộp/.test(w)));
});

test('số CCHN đã thuộc người khác: cả dòng hoàn tác (không đổi ngày sinh), không tính là đã ghi', async () => {
	const rows = [
		[1001, 'Nguyễn Văn An', null, null, '000111/NA-CCHN', 'Sở Y tế Hà Tĩnh'],
		[1002, 'Trần Thị Bình', DOB_BINH, 'Điều dưỡng', '000111/NA-CCHN-X'],
	];
	fake.failOnce(/INSERT INTO staff_practice_licenses/, uniqueViolation());
	const res = await run(rows, false);

	assert.equal(res.written, 1, 'chỉ dòng của An được tính');
	assert.equal(res.summary.new, 0);
	assert.equal(res.summary.changed, 1);
	assert.deepEqual(fake.written(/UPDATE users SET/), [], 'ngày sinh của Bình không bị đổi');
	assert.deepEqual(
		fake.written(/staff_practice_licenses/).map((w) => w.inputs.user_id),
		['NV1001'],
	);
	assert.ok(fake.rollbacks >= 1);
	const skip = res.skipped.find((s) => s.row === 3);
	assert.match(skip?.reason ?? '', /000111\/NA-CCHN-X đã gán cho nhân sự khác/);
	assert.ok(res.warnings.some((w) => /Dòng 3 \(MNV 1002\).*bỏ qua, không đổi gì/.test(w)));
});

test('lỗi CSDL khác (không phải trùng số CCHN) vẫn ném ra, dòng đó không ghi dở', async () => {
	fake.failOnce(/UPDATE users SET/);
	await assert.rejects(
		run([[1002, 'Trần Thị Bình', DOB_BINH, 'Điều dưỡng', '000222/NA-CCHN']], false),
		/lỗi giả lập/,
	);
	assert.deepEqual(fake.committed, [], 'hồ sơ CCHN đã INSERT trong giao dịch cũng bị hoàn tác');
});

test('chỉ ghi trường thật sự thay đổi: ô trùng giá trị cũ không ghi đè (phạm vi, ngày cấp, ngày sinh)', async () => {
	// File chỉ đổi nơi cấp; phạm vi / ngày cấp / số CCHN / ngày sinh y như dữ liệu đang có
	const rows = [
		[
			1001,
			'Nguyễn Văn An',
			new Date(Date.UTC(1975, 4, 20)),
			'Khám bệnh, chữa bệnh nội khoa',
			'000111/NA-CCHN',
			'Sở Y tế Hà Tĩnh',
			'15/03/2015',
		],
	];
	const preview = await run(rows, true);
	assert.deepEqual(
		preview.rows[0].changes.map((c) => c.field),
		['issuing_authority'],
	);

	const res = await run(rows, false);
	assert.equal(res.written, 1);
	const [upd] = fake.written(/UPDATE staff_practice_licenses/);
	assert.match(upd.text, /SET issuing_authority = @issuing_authority,\s+updated_at/);
	for (const f of ['practice_scope', 'license_no', 'issued_date'])
		assert.ok(!(f in upd.inputs) && !upd.text.includes(`${f} =`), `không ghi ${f}`);
	assert.deepEqual(fake.written(/UPDATE users SET/), [], 'ngày sinh không đổi thì không ghi');
});

// File chỉ đổi nơi cấp; phạm vi trong file là giá trị cũ
const AN_ROW = [
	1001,
	'Nguyễn Văn An',
	null,
	'Khám bệnh, chữa bệnh nội khoa',
	'000111/NA-CCHN',
	'Sở Y tế Hà Tĩnh',
];
/** @param {any} preview */
const tokensOf = (preview) => preview.rows.flatMap((r) => r.changes.map((c) => c.token));

test('xác nhận kèm thay đổi đã xem trước: người khác sửa phạm vi sau lúc xem trước → không bị file đè, nơi cấp vẫn ghi', async () => {
	const preview = await run([AN_ROW], true);
	assert.deepEqual(
		preview.rows[0].changes.map((c) => c.field),
		['issuing_authority'],
	);
	// Cán bộ khác sửa phạm vi giữa lúc xem trước và lúc bấm xác nhận
	users[0].practice_scope = 'Nội khoa; siêu âm tổng quát';
	const res = await importExcel(
		{ buffer: await buildFile([AN_ROW]), dry_run: false, expected: tokensOf(preview) },
		'ADMIN',
	);

	assert.equal(res.written, 1);
	const [upd] = fake.written(/UPDATE staff_practice_licenses/);
	assert.ok(!('practice_scope' in upd.inputs), 'không ghi lại phạm vi cũ trong file');
	assert.equal(upd.inputs.issuing_authority, 'Sở Y tế Hà Tĩnh');
	assert.ok(
		res.warnings.some((w) => /Phạm vi hành nghề trong hệ thống đã đổi sau khi xem trước/.test(w)),
	);
});

test('xác nhận kèm thay đổi đã xem trước: chính trường đó bị sửa sau lúc xem trước → bỏ qua dòng, không ghi', async () => {
	const preview = await run([AN_ROW], true);
	users[0].issuing_authority = 'Bộ Y tế';
	const res = await importExcel(
		{ buffer: await buildFile([AN_ROW]), dry_run: false, expected: tokensOf(preview) },
		'ADMIN',
	);
	assert.equal(res.written, 0);
	assert.deepEqual(fake.committed, []);
	assert.match(res.skipped[0]?.reason ?? '', /đã đổi sau khi xem trước/);
	assert.ok(res.warnings.some((w) => /Nơi cấp .*hiện là "Bộ Y tế"/.test(w)));
});

test('xác nhận kèm thay đổi đã xem trước: dữ liệu không đổi thì ghi y như bản xem trước', async () => {
	const rows = [AN_ROW, [1002, 'Trần Thị Bình', DOB_BINH, 'Điều dưỡng', '000222/NA-CCHN']];
	const preview = await run(rows, true);
	const res = await importExcel(
		{ buffer: await buildFile(rows), dry_run: false, expected: tokensOf(preview) },
		'ADMIN',
	);
	assert.equal(res.written, 2);
	assert.deepEqual(res.skipped, []);
	assert.equal(fake.written(/UPDATE users SET/).length, 1);
	assert.equal(fake.written(/INSERT INTO staff_practice_licenses/).length, 1);
});
