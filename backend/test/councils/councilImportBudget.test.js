// Bổ sung NV09 cho nhập hội đồng: councilImportService có cellText riêng (giữ xuống
// dòng) nên trước đây không có trần độ dài ô lẫn ngân sách ký tự như excelImport.
// Kích thước test giữ nhỏ (vài MB ký tự).
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');

const fakeDb = require('../auth/fakeDb');
const { MAX_CELL_CHARS, MAX_EXTRACTED_CHARS } = require('../../src/utils/excelImport');

const SEATS = ['An Một', 'An Hai', 'An Ba', 'An Bốn', 'An Năm'];
const TOPIC = { id: 'DT1', title: 'Nghiên cứu điều trị tăng huyết áp', council_id: null };
fakeDb.install(async (text) => {
	if (/FROM research_rounds WHERE id = @id/.test(text)) return [{ id: 'DOT20261' }];
	if (/FROM users u\s+LEFT JOIN departments/.test(text))
		return SEATS.map((full_name, i) => ({
			id: `U${i}`,
			full_name,
			department_id: 'K1',
			department_name: 'Khoa Nội',
			specialty_group: 'Nội',
			qualification: null,
		}));
	if (/FROM topics t WHERE t.round_id/.test(text)) return [TOPIC];
	return [];
});
require('../../src/modules/access/roleCodes').inputRoleId = async (req, name) =>
	req.input(name, null, 'R_DEPT');

const svc = require('../../src/modules/councils/councilImportService');

// Layout 5 cột ghế; `rows` dòng cùng một tiêu đề ⇒ ExcelJS gộp thành MỘT shared string
const buildFile = async (title, rows) => {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('HD');
	ws.addRow([
		'STT',
		'Tên đề tài',
		'Chủ tịch',
		'Thư ký',
		'Phản biện 1',
		'Phản biện 2',
		'Thành viên',
	]);
	for (let i = 0; i < rows; i++) ws.addRow([i + 1, title, ...SEATS]);
	return Buffer.from(await wb.xlsx.writeBuffer({ useSharedStrings: true }));
};
const dryRun = async (buffer) =>
	svc.importExcel({ buffer, round_id: 'DOT20261', dry_run: true }, 'ADMIN');

test('nhập hội đồng: shared string nhân ra nhiều dòng vượt ngân sách ⇒ 400', async () => {
	const rows = Math.ceil(MAX_EXTRACTED_CHARS / 30000) + 5; // ~180 dòng × 30.000 ký tự
	const buf = await buildFile('ab '.repeat(10000), rows);
	assert.ok(buf.length < 50 * 1024, `file thử phải nhỏ, được ${buf.length} byte`);
	await assert.rejects(dryRun(buf), (e) => e.statusCode === 400 && /quá lớn/.test(e.message));
});

test('nhập hội đồng: ô dài quá 32.767 ký tự ⇒ 400', async () => {
	const buf = await buildFile('y'.repeat(MAX_CELL_CHARS + 1), 1);
	await assert.rejects(dryRun(buf), (e) => e.statusCode === 400 && /32767/.test(e.message));
});

test('nhập hội đồng: file bình thường vẫn ra bản xem trước', async () => {
	const out = await dryRun(await buildFile(TOPIC.title, 1));
	assert.equal(out.dry_run, true);
	assert.equal(out.topics_total, 1);
	assert.equal(out.councils[0].seats.length, 5);
});
