// NV09: một shared string được nhiều ô tham chiếu bị nhân thành bản sao cho từng ô
// (/excel/parse, readSheet) — chặn bằng trần độ dài ô + ngân sách tổng ký tự trích ra.
// Kích thước test giữ nhỏ (vài MB ký tự), không gây áp lực bộ nhớ thật.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const {
	cellText,
	charBudget,
	readSheet,
	MAX_CELL_CHARS,
	MAX_EXTRACTED_CHARS,
} = require('../../src/utils/excelImport');

// ExcelJS gộp chuỗi trùng thành MỘT shared string ⇒ file nén rất nhỏ dù nhiều ô
const fanoutXlsx = async (text, cells, header = null) => {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('S');
	if (header) ws.addRow(header);
	for (let r = 0; r < cells; r++) ws.addRow([text]);
	return Buffer.from(await wb.xlsx.writeBuffer({ useSharedStrings: true }));
};

const parseHandler = () => {
	const router = require('../../src/modules/system/excel.routes');
	const layer = router.stack.find((l) => l.route?.path === '/parse');
	return layer.route.stack[layer.route.stack.length - 1].handle;
};

const callParse = async (buffer) => {
	const handle = parseHandler();
	return new Promise((resolve, reject) => {
		const res = {
			status() {
				return this;
			},
			json(b) {
				resolve(b);
				return this;
			},
		};
		handle({ file: { buffer } }, res, (e) => reject(e || new Error('next() không lỗi')));
	});
};

test('/excel/parse: shared string nhân ra nhiều ô vượt ngân sách ⇒ 400, không trả mảng khổng lồ', async () => {
	const text = 'ab '.repeat(10000); // 30.000 ký tự (< trần một ô)
	const cells = Math.ceil(MAX_EXTRACTED_CHARS / 29999) + 5; // ~180 ô ⇒ > 5 triệu ký tự
	const buf = await fanoutXlsx(text, cells);
	assert.ok(buf.length < 50 * 1024, `file thử phải nhỏ, được ${buf.length} byte`);
	await assert.rejects(callParse(buf), (e) => e.statusCode === 400 && /quá lớn/.test(e.message));
});

test('/excel/parse: file bình thường vẫn đọc được', async () => {
	const buf = await fanoutXlsx('Khoa Nội', 20, ['Họ và tên']);
	const body = await callParse(buf);
	const rows = body.data?.rows ?? body.rows;
	assert.equal(rows.length, 21);
	assert.equal(rows[1][0], 'Khoa Nội');
});

test('cellText: ô dài quá 32.767 ký tự ⇒ 400', () => {
	assert.equal(cellText({ text: 'x'.repeat(MAX_CELL_CHARS) }).length, MAX_CELL_CHARS);
	assert.throws(
		() => cellText({ text: 'x'.repeat(MAX_CELL_CHARS + 1) }),
		(e) => e.statusCode === 400,
	);
});

test('/excel/parse: một ô dài quá trần ⇒ 400', async () => {
	const buf = await fanoutXlsx('y'.repeat(MAX_CELL_CHARS + 1), 1);
	await assert.rejects(callParse(buf), (e) => e.statusCode === 400 && /32767/.test(e.message));
});

test('charBudget cộng dồn và báo 400 khi vượt', () => {
	const take = charBudget(10);
	assert.equal(take('abcde'), 'abcde');
	take('fghij');
	assert.throws(
		() => take('k'),
		(e) => e.statusCode === 400,
	);
});

test('readSheet: shared string nhân ra nhiều dòng vượt ngân sách ⇒ 400', async () => {
	const buf = await fanoutXlsx('ab '.repeat(1000), 50, ['Họ và tên']);
	const opts = {
		matchers: [['full_name', (h) => h === 'ho va ten']],
		isValid: (c) => !!c.full_name,
		headerError: 'no header',
		isEmpty: (get, row) => !get(row, 'full_name'),
	};
	// 50 dòng × ~3.000 ký tự ≈ 150k > trần 100k
	await assert.rejects(
		readSheet(buf, { ...opts, maxChars: 100_000 }),
		(e) => e.statusCode === 400 && /quá lớn/.test(e.message),
	);
	// Trần mặc định đủ rộng cho file này
	const { rows } = await readSheet(buf, opts);
	assert.equal(rows.length, 50);
});
