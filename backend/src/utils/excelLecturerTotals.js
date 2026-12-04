/**
 * excelLecturerTotals.js — Khối "Tổng số tiết theo giảng viên" ghi dưới bảng của các file
 * Excel phân công giảng viên (file mẫu giảng viên bài học của chương trình, kế hoạch giảng
 * dạy của khóa). Khối là CÔNG THỨC Excel: người dùng gõ / sửa tên giảng viên, số tiết trong
 * bảng thì tổng tự tính lại ngay trong file.
 *
 *  - CHỈ GIẢNG VIÊN CHÍNH được tính tiết (quyết định 2026-12-04): trợ giảng / GV phụ vẫn ghi
 *    trong bảng để biết ai cùng dạy nhưng không có tiết, không vào khối tổng, không có giờ
 *    tín chỉ CME — cùng quy tắc với courseCmeService.lecturerHours.
 *  - Sheet ẩn "TinhTiet" gom họ tên ở cột giảng viên chính của bảng, cột B đánh số người xuất
 *    hiện lần đầu. Khối tổng lấy người thứ 1, 2, … bằng INDEX/MATCH — chỉ dùng hàm có từ
 *    Excel 2010 (không cần Excel 365).
 *  - Tổng số tiết: SUMPRODUCT số tiết các dòng người đó là giảng viên chính.
 *  - Giờ tín chỉ CME dự kiến = tổng số tiết đó × hệ số DT_KHOAHOC.
 *  - Vùng tham chiếu kết thúc ở dòng trống ngay trên khối: chèn thêm dòng trong bảng (kể cả
 *    ở dòng trống đó) thì Excel tự nới vùng; sheet ẩn đọc dư 50 dòng cho các dòng chèn thêm.
 *  - Ô công thức kèm sẵn kết quả (tính bằng JS như công thức) để phần mềm không tự tính lại khi
 *    mở file vẫn hiện đúng; workbook đặt fullCalcOnLoad để Excel tính lại khi mở.
 * Khi nhập lại file, readSheet dừng ở dòng tiêu đề khối (isLecturerTotalsRow).
 */
const { cellText } = require('./excelImport');
const { norm } = require('./vietnameseText');

const TOTALS_TITLE = 'Tổng số tiết theo giảng viên';
const TOTALS_KEY = norm(TOTALS_TITLE);
const HELPER_SHEET = 'TinhTiet';
const EXTRA_ROWS = 50; // dòng chèn thêm vào bảng sau khi tải file vẫn được gom tên

/** 2,5 / 300 — tối đa 2 chữ số thập phân, dấu phẩy thập phân. */
const fmtHours = (h) => String(Math.round(h * 100) / 100).replace('.', ',');
const round2 = (n) => Math.round(n * 100) / 100;

const quoteSheet = (name) => `'${String(name).replace(/'/g, "''")}'`;
const colNum = (letter) => letter.split('').reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

/** Giá trị ô dạng chữ (kể cả ô công thức / rich text) — để tính sẵn kết quả. */
const textOf = (cell) => {
	const v = cell.value;
	if (v == null) return '';
	if (typeof v === 'object' && 'result' in v) return String(v.result ?? '');
	return cellText(cell);
};
const numberOf = (cell) => {
	const v = cell.value;
	const raw = v && typeof v === 'object' && 'result' in v ? v.result : v;
	return typeof raw === 'number' ? raw : 0;
};

// Mô phỏng TRIM của Excel: bỏ khoảng trắng đầu/cuối, gộp khoảng trắng giữa
const xlTrim = (s) => String(s).replace(/ +/g, ' ').trim();

/**
 * Số liệu tính sẵn cho các ô công thức (cùng quy tắc với công thức): mỗi giảng viên chính
 * được đủ số tiết các dòng mình đứng lớp; trợ giảng không được tính.
 * @param {{ main: string, hours: number }[]} rows
 * @returns {{ name: string, hours: number }[]}
 */
const computeTotals = (rows) => {
	const byKey = new Map();
	for (const r of rows) {
		const name = xlTrim(r.main);
		if (!name) continue;
		const key = name.toLowerCase();
		const acc = byKey.get(key) ?? { name, hours: 0 };
		acc.hours += r.hours;
		byKey.set(key, acc);
	}
	return [...byKey.values()].map((t) => ({ name: t.name, hours: round2(t.hours) }));
};

/**
 * Ghi khối tổng (công thức) dưới bảng + sheet ẩn gom tên.
 * @param {import('exceljs').Workbook} wb
 * @param {import('exceljs').Worksheet} ws sheet bảng; dữ liệu từ `firstRow` tới dòng cuối hiện có
 * @param {{
 *   firstRow: number,
 *   cols: { hours: string, main: string },
 *   lastCol: string,
 *   block: { name: [string, string], hours: [string, string?], credits: string },
 *   cme: null | { factor: number },
 *   note?: string,
 *   creditLabel?: string,
 * }} opts
 *   block: cột của khối — name gộp 2 cột, hours 1–2 cột, credits 1 cột (bỏ khi cme null);
 *   không được trùng cột main của bảng.
 */
const addLecturerTotals = (wb, ws, opts) => {
	const { firstRow, cols, lastCol, block, cme, note = '', creditLabel = 'Giờ tín chỉ CME' } = opts;
	const lastData = Math.max(ws.rowCount, firstRow - 1);
	const rows = [];
	for (let r = firstRow; r <= lastData; r++) {
		const row = ws.getRow(r);
		rows.push({
			main: textOf(row.getCell(colNum(cols.main))),
			hours: numberOf(row.getCell(colNum(cols.hours))),
		});
	}
	const totals = computeTotals(rows);

	// Dòng trống ngay trên khối = dòng cuối của vùng tham chiếu
	const spacer = ws.addRow([]).number;
	const ref = (c) => `${quoteSheet(ws.name)}!$${c}$${firstRow}:$${c}$${spacer}`;
	const mainR = ref(cols.main);
	const hoursR = ref(cols.hours);

	// ── Sheet ẩn gom tên giảng viên chính ──
	const helper = wb.addWorksheet(HELPER_SHEET, { state: 'hidden' });
	helper.columns = [{ width: 40 }, { width: 10 }];
	helper.addRow(['Giảng viên chính (tự gom từ bảng)', 'Thứ tự']);
	const capacity = spacer - firstRow + 1 + EXTRA_ROWS;
	const seen = new Set();
	let order = 0;
	for (let i = 1; i <= capacity; i++) {
		const r = helper.rowCount + 1;
		const value = rows[i - 1] ? xlTrim(rows[i - 1].main) : '';
		const key = value.toLowerCase();
		const first = value && !seen.has(key);
		if (first) seen.add(key);
		helper.getCell(`A${r}`).value = {
			formula: `IFERROR(TRIM(INDEX(${mainR},${i})),"")`,
			result: value,
		};
		helper.getCell(`B${r}`).value = {
			formula: `IF(A${r}="","",IF(COUNTIF(A$2:A${r},A${r})=1,MAX(B$1:B${r - 1})+1,""))`,
			result: first ? ++order : '',
		};
	}
	const helperRef = (c) => `${quoteSheet(HELPER_SHEET)}!$${c}:$${c}`;

	// ── Khối tổng ──
	const merge = (row, from, to) => to && ws.mergeCells(`${from}${row}:${to}${row}`);
	const title = ws.addRow([note ? `${TOTALS_TITLE} — ${note}` : TOTALS_TITLE]);
	merge(title.number, 'A', lastCol);
	title.font = { bold: true };
	title.alignment = { wrapText: true, vertical: 'top' };
	title.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8F3EC' } };
	title.height = note ? 48 : 20;

	const header = ws.addRow([]);
	const head = (c, v) => {
		const cell = header.getCell(c);
		cell.value = v;
		cell.font = { bold: true };
		cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
		cell.border = { bottom: { style: 'thin', color: { argb: 'FF9DB5A6' } } };
	};
	head('A', 'STT');
	head(block.name[0], 'Giảng viên chính');
	merge(header.number, block.name[0], block.name[1]);
	head(block.hours[0], 'Tổng số tiết');
	merge(header.number, block.hours[0], block.hours[1]);
	if (cme) head(block.credits, creditLabel);
	header.height = 30;

	const count = Math.max(20, totals.length + 15);
	for (let j = 1; j <= count; j++) {
		const row = ws.addRow([]);
		const r = row.number;
		const t = totals[j - 1];
		const name = `$${block.name[0]}${r}`;
		const sum = `SUMPRODUCT(--(TRIM(${mainR})=${name}),${hoursR})`;
		row.getCell('A').value = { formula: `IF(${name}="","",${j})`, result: t ? j : '' };
		row.getCell(block.name[0]).value = {
			formula: `IFERROR(INDEX(${helperRef('A')},MATCH(${j},${helperRef('B')},0)),"")`,
			result: t ? t.name : '',
		};
		merge(r, block.name[0], block.name[1]);
		const hoursCell = row.getCell(block.hours[0]);
		hoursCell.value = { formula: `IF(${name}="","",${sum})`, result: t ? t.hours : '' };
		hoursCell.numFmt = 'General';
		merge(r, block.hours[0], block.hours[1]);
		if (cme) {
			const credit = row.getCell(block.credits);
			credit.value = {
				formula: `IF(${name}="","",ROUND(${sum}*${cme.factor},2))`,
				result: t ? round2(t.hours * cme.factor) : '',
			};
			credit.numFmt = 'General';
		}
		row.alignment = { vertical: 'middle' };
	}
	// Excel tính lại toàn bộ công thức khi mở file
	wb.calcProperties = { ...(wb.calcProperties || {}), fullCalcOnLoad: true };
	return { totals, spacer, titleRow: title.number };
};

/** Dòng tiêu đề khối tổng (ô cột A) — readSheet dừng đọc tại đây. */
const isLecturerTotalsRow = (row) => norm(cellText(row.getCell(1))).startsWith(TOTALS_KEY);

module.exports = {
	fmtHours,
	addLecturerTotals,
	isLecturerTotalsRow,
	computeTotals,
};
