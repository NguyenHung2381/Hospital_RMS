// Danh sách CME tách 2 sheet (seminarCmeExcel): chỉ người đã có số, nội viện xếp theo
// khoa/phòng, ngoại viện xếp theo đơn vị công tác, cùng nhóm thì theo số CME; nhóm trống cuối.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { addCmeSplitSheets } = require('../../src/modules/seminars/seminarCmeExcel');

const P = (o) => ({ cme_year: 2026, cme_status: 'issued', ...o });
const rows = [
	P({
		full_name: 'Nội A',
		source: 'internal',
		cme_seq: 5,
		cme_certificate_no: '0005',
		user_department_name: 'Khoa Nội',
	}),
	P({
		full_name: 'Nội B',
		source: 'internal',
		cme_seq: 2,
		cme_certificate_no: '0002',
		department_raw: 'Khoa Cấp cứu',
	}),
	P({
		full_name: 'Nội C',
		source: 'internal',
		cme_seq: 1,
		cme_certificate_no: '0001',
		user_department_name: 'Khoa Nội',
	}),
	P({ full_name: 'Nội D', source: 'internal', cme_seq: 3, cme_certificate_no: '0003' }),
	P({
		full_name: 'Ngoại A',
		source: 'external',
		cme_seq: 4,
		cme_certificate_no: '0004',
		organization: 'Viện Tim',
	}),
	P({
		full_name: 'Ngoại B',
		source: 'external',
		cme_seq: 6,
		cme_certificate_no: '0006',
		organization: 'Bệnh viện Bạch Mai',
	}),
	P({
		full_name: 'Ngoại C',
		source: 'external',
		cme_seq: 7,
		cme_certificate_no: '0007',
		organization: 'Bệnh viện Bạch Mai',
	}),
	{ full_name: 'Chưa cấp', source: 'internal', cme_seq: null, user_department_name: 'Khoa A' },
];

/** Cột "Họ và tên" của các dòng dữ liệu (dưới hàng tiêu đề). */
const names = (ws) => {
	const col = ws.getRow(ws.headRow).values.indexOf('Họ và tên');
	const out = [];
	for (let r = ws.headRow + 1; r <= ws.rowCount; r++) out.push(ws.getRow(r).getCell(col).value);
	return out;
};

test('2 sheet nội / ngoại viện, chỉ người đã có số CME', () => {
	const wb = new ExcelJS.Workbook();
	const counts = addCmeSplitSheets(wb, rows, { subtitle: 'Hội nghị X' });
	assert.deepEqual(counts, { internal: 4, external: 3 });
	assert.deepEqual(
		wb.worksheets.map((w) => w.name),
		['CME nội viện', 'CME ngoại viện'],
	);
});

test('nội viện xếp theo khoa/phòng (tiếng Việt) rồi số CME; không có khoa xuống cuối', () => {
	const wb = new ExcelJS.Workbook();
	addCmeSplitSheets(wb, rows);
	const ws = wb.getWorksheet('CME nội viện');
	assert.deepEqual(names(ws), ['Nội B', 'Nội C', 'Nội A', 'Nội D']);
	const head = ws.getRow(ws.headRow).values;
	assert.ok(head.includes('Khoa/phòng') && head.includes('MNV'));
	assert.ok(!head.includes('Đơn vị công tác'));
	// SQĐ kèm năm
	assert.equal(ws.getRow(ws.headRow + 1).getCell(2).value, '0002/2026');
});

test('ngoại viện xếp theo đơn vị rồi số CME; có cột hội nghị khi xuất sổ cả năm', () => {
	const wb = new ExcelJS.Workbook();
	addCmeSplitSheets(
		wb,
		rows.map((r) => ({ ...r, seminar_title: 'HN' })),
		{ withSeminar: true },
	);
	const ws = wb.getWorksheet('CME ngoại viện');
	assert.deepEqual(names(ws), ['Ngoại B', 'Ngoại C', 'Ngoại A']);
	const head = ws.getRow(ws.headRow).values;
	assert.ok(head.includes('Đơn vị công tác') && head.includes('Hội nghị / tập huấn'));
});

test('không ai có số ⇒ vẫn đủ 2 sheet, không dòng dữ liệu', () => {
	const wb = new ExcelJS.Workbook();
	assert.deepEqual(addCmeSplitSheets(wb, [rows[7]]), { internal: 0, external: 0 });
	assert.equal(wb.worksheets.length, 2);
	assert.deepEqual(names(wb.worksheets[0]), []);
});
