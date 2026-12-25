/**
 * excelLecturerTotals.js — Khối "Tổng số tiết theo giảng viên" ghi dưới bảng của các file
 * Excel phân công giảng viên (file mẫu giảng viên bài học của chương trình, kế hoạch giảng
 * dạy của khóa). Khối là CÔNG THỨC Excel: người dùng gõ / sửa tên giảng viên, số tiết trong
 * bảng thì tổng tự tính lại ngay trong file.
 *
 *  - CHỈ GIẢNG VIÊN CHÍNH được tính tiết (quyết định 2026-12-04): trợ giảng / GV phụ vẫn ghi
 *    trong bảng để biết ai cùng dạy nhưng không có tiết, không vào khối tổng, không có giờ
 *    tín chỉ CME — cùng quy tắc với courseCmeService.lecturerHours.
 *  - Sheet ẩn "TinhTiet" TÁCH TỪNG NGƯỜI ở ô giảng viên chính (ô "A; B" thành 2 dòng): cột A họ
 *    tên, cột B đánh số người xuất hiện lần đầu, cột C số tiết của người đó ở dòng bảng. Khối
 *    tổng lấy người thứ 1, 2, … bằng INDEX/MATCH — chỉ dùng hàm có từ Excel 2010 (không cần 365).
 *  - Dòng nhiều giảng viên chính tính theo `coMain` (courseCmeService.CO_MAIN_MODES): 'split' chia
 *    đều, 'full' mỗi người đủ số tiết, 'first' chỉ người ghi đầu.
 *  - Tổng số tiết: SUMIF cột C theo họ tên.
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
const MIN_SLOTS = 10; // số người tách được ở 1 ô khi người dùng gõ thêm tên
const PAD = 1000; // đệm khoảng trắng để cắt người thứ k bằng MID — phải dài hơn mọi ô họ tên
// Dấu tách người (như splitLecturerCell khi nhập lại file): [ký tự, cách viết trong công thức]
const SEPARATORS = [
	['\n', 'CHAR(10)'],
	[',', '","'],
	[' + ', '" + "'],
	[' và ', '" và "'],
];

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

/** Ô "A; B" → ['A', 'B'] — giữ vị trí ô trống giữa 2 dấu tách để khớp công thức. */
const splitPeople = (text) =>
	SEPARATORS.reduce((s, [sep]) => s.split(sep).join(';'), String(text))
		.split(';')
		.map(xlTrim);

/** Công thức lấy người thứ k của ô `cell` (cùng quy tắc với splitPeople). */
const personFormula = (cell, k) => {
	const list = SEPARATORS.reduce((f, [, sep]) => `SUBSTITUTE(${f},${sep},";")`, cell);
	return `IFERROR(TRIM(MID(SUBSTITUTE(${list},";",REPT(" ",${PAD})),${(k - 1) * PAD + 1},${PAD})),"")`;
};

/**
 * Số tiết từng người ở từng dòng bảng (cùng quy tắc với công thức); trợ giảng không được tính.
 * @param {{ main: string, hours: number }[]} rows
 * @param {'split' | 'full' | 'first'} coMain
 * @returns {{ name: string, hours: number }[][]}
 */
const sharesOf = (rows, coMain) =>
	rows.map((r) => {
		const slots = splitPeople(r.main).slice(0, coMain === 'first' ? 1 : undefined);
		const n = slots.filter(Boolean).length;
		return slots.map((name) => ({ name, hours: coMain === 'split' && n ? r.hours / n : r.hours }));
	});

const computeTotals = (shares) => {
	const byKey = new Map();
	for (const { name, hours } of shares.flat()) {
		if (!name) continue;
		const key = name.toLowerCase();
		const acc = byKey.get(key) ?? { name, hours: 0 };
		acc.hours += hours;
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
 *   coMain?: 'split' | 'full' | 'first',
 *   note?: string,
 *   creditLabel?: string,
 * }} opts
 *   block: cột của khối — name gộp 2 cột, hours 1–2 cột, credits 1 cột (bỏ khi cme null);
 *   không được trùng cột main của bảng.
 */
const addLecturerTotals = (wb, ws, opts) => {
	const { firstRow, cols, lastCol, block, cme, note = '', creditLabel = 'Giờ tín chỉ CME' } = opts;
	const { coMain = 'split' } = opts;
	const lastData = Math.max(ws.rowCount, firstRow - 1);
	const rows = [];
	for (let r = firstRow; r <= lastData; r++) {
		const row = ws.getRow(r);
		rows.push({
			main: textOf(row.getCell(colNum(cols.main))),
			hours: numberOf(row.getCell(colNum(cols.hours))),
		});
	}
	const shares = sharesOf(rows, coMain);
	const totals = computeTotals(shares);

	// Dòng trống ngay trên khối = dòng cuối của vùng tham chiếu
	const spacer = ws.addRow([]).number;
	const ref = (c) => `${quoteSheet(ws.name)}!$${c}$${firstRow}:$${c}$${spacer}`;
	const mainR = ref(cols.main);
	const hoursR = ref(cols.hours);

	// ── Sheet ẩn tách từng giảng viên chính: mỗi dòng bảng chiếm `slots` dòng ──
	const helper = wb.addWorksheet(HELPER_SHEET, { state: 'hidden' });
	helper.columns = [{ width: 40 }, { width: 10 }, { width: 10 }];
	helper.addRow(['Giảng viên chính (tự gom từ bảng)', 'Thứ tự', 'Số tiết']);
	const slots =
		coMain === 'first' ? 1 : Math.max(MIN_SLOTS, ...shares.map((people) => people.length + 5));
	const capacity = spacer - firstRow + 1 + EXTRA_ROWS;
	const seen = new Set();
	let order = 0;
	for (let i = 1; i <= capacity; i++) {
		const top = 2 + (i - 1) * slots;
		// Chia đều cho số người có tên trong ô ("?*" = ô có chữ)
		const divisor = coMain === 'split' ? `/COUNTIF(A$${top}:A$${top + slots - 1},"?*")` : '';
		for (let k = 1; k <= slots; k++) {
			const r = top + k - 1;
			const { name = '', hours = 0 } = shares[i - 1]?.[k - 1] ?? {};
			const key = name.toLowerCase();
			const first = name && !seen.has(key);
			if (first) seen.add(key);
			helper.getCell(`A${r}`).value = {
				formula: personFormula(`INDEX(${mainR},${i})`, k),
				result: name,
			};
			helper.getCell(`B${r}`).value = {
				formula: `IF(A${r}="","",IF(COUNTIF(A$2:A${r},A${r})=1,MAX(B$1:B${r - 1})+1,""))`,
				result: first ? ++order : '',
			};
			helper.getCell(`C${r}`).value = {
				formula: `IF(A${r}="","",N(INDEX(${hoursR},${i}))${divisor})`,
				result: name ? hours : '',
			};
		}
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
		const sum = `SUMIF(${helperRef('A')},${name},${helperRef('C')})`;
		row.getCell('A').value = { formula: `IF(${name}="","",${j})`, result: t ? j : '' };
		row.getCell(block.name[0]).value = {
			formula: `IFERROR(INDEX(${helperRef('A')},MATCH(${j},${helperRef('B')},0)),"")`,
			result: t ? t.name : '',
		};
		merge(r, block.name[0], block.name[1]);
		const hoursCell = row.getCell(block.hours[0]);
		hoursCell.value = { formula: `IF(${name}="","",ROUND(${sum},2))`, result: t ? t.hours : '' };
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
};
