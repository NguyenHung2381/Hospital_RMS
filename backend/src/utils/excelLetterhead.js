/**
 * excelLetterhead.js — Khối đầu trang chuẩn cho mọi file Excel xuất của bệnh viện:
 *
 *   [logo]      SỞ Y TẾ NGHỆ AN              CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM
 *     BỆNH VIỆN HỮU NGHỊ ĐA KHOA NGHỆ AN           Độc lập - Tự do - Hạnh phúc
 *              Số: …/TB-BV (tuỳ chọn)              Nghệ An, ngày … (tuỳ chọn)
 *                              TÊN BÁO CÁO / DANH SÁCH
 *                                 dòng mô tả (nghiêng)
 *
 * Vùng gộp ô của khối trái/phải được tính theo độ rộng thật của các cột (không cố định
 * A1:D1 như trước) để chữ không tràn và không đè lên logo. Vì vậy phải khai độ rộng cột
 * TRƯỚC khi gọi, hoặc truyền `widths`. Bảng quá hẹp không đủ chỗ thì bỏ quốc hiệu.
 */
const fs = require('fs');
const path = require('path');

const FONT = 'Times New Roman';
const AGENCY = 'SỞ Y TẾ NGHỆ AN';
const HOSPITAL = 'BỆNH VIỆN HỮU NGHỊ ĐA KHOA NGHỆ AN';
const MOTTO = 'CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM';
const SLOGAN = 'Độc lập - Tự do - Hạnh phúc';
const INK = 'FF1B2A4A';
const MUTED = 'FF4B5563';

// Bản riêng cho Excel: nền trắng đặc (PNG trong suốt thì đường lưới của Excel lộ xuyên qua
// logo), 160px ≈ 3 lần cỡ hiển thị để vẫn nét khi phóng to / in.
const LOGO_PATH = path.join(__dirname, '../assets/excel-logo.png');
const LOGO_PX = 52;
/** @type {Buffer | null | undefined} */
let logoBuffer;
/** @type {WeakMap<object, number>} workbook → id ảnh logo (mỗi file chỉ nhúng 1 lần) */
const logoIds = new WeakMap();

/** @param {{ bold?: boolean, italic?: boolean, size?: number, underline?: boolean, color?: string }} [o] */
const font = ({
	bold = false,
	italic = false,
	size = 11,
	underline = false,
	color = INK,
} = {}) => ({
	name: FONT,
	size,
	bold,
	italic,
	underline,
	color: { argb: color },
});
/** @typedef {Partial<import('exceljs').Alignment>} Align */
/** @type {Align} */
const center = { horizontal: 'center', vertical: 'middle', wrapText: true };
// Dòng đầu trang cao cố định: chữ dài hơn vùng gộp thì Excel tự thu nhỏ thay vì bị cắt.
/** @type {Align} */
const fit = { horizontal: 'center', vertical: 'middle', shrinkToFit: true };

// Độ rộng cột Excel (đơn vị ký tự) → px, theo font mặc định Calibri 11 (7px/ký tự + lề).
const colPx = (/** @type {number | undefined} */ w) => Math.round((w || 9) * 7 + 5);

/**
 * Ước độ rộng chuỗi (px) ở cỡ chữ `pt` của Times New Roman — đủ để chọn số cột cần gộp
 * và chiều cao dòng tiêu đề, không cần đo chính xác.
 */
const textPx = (/** @type {string} */ s, /** @type {number} */ pt, bold = false) => {
	const em = (pt * 96) / 72;
	let units = 0;
	for (const ch of String(s ?? '')) {
		if (ch === ' ') units += 0.25;
		else if (ch !== ch.toLowerCase()) units += 0.7;
		else if (/[0-9]/.test(ch)) units += 0.5;
		else units += 0.46;
	}
	return units * em * (bold ? 1.07 : 1);
};

/** Số dòng chữ khi xuống dòng trong vùng rộng `px`. */
const lineCount = (
	/** @type {string} */ s,
	/** @type {number} */ pt,
	/** @type {number} */ px,
	bold = false,
) =>
	Math.max(
		1,
		...String(s ?? '')
			.split('\n')
			.map((line) => Math.ceil(textPx(line, pt, bold) / Math.max(px - 16, 40))),
	);

const readLogo = () => {
	if (logoBuffer === undefined) {
		try {
			logoBuffer = fs.readFileSync(LOGO_PATH);
		} catch {
			logoBuffer = null; // thiếu file logo thì vẫn xuất được, chỉ không có ảnh
		}
	}
	return logoBuffer;
};

/** @param {import('exceljs').Worksheet} ws */
const placeLogo = (ws, row0) => {
	const wb = ws.workbook;
	if (!wb || typeof ws.addImage !== 'function') return false; // WorkbookWriter (stream) không nhúng ảnh được
	const buf = readLogo();
	if (!buf) return false;
	let id = logoIds.get(wb);
	if (id == null) {
		id = wb.addImage({ buffer: /** @type {any} */ (buf), extension: 'png' });
		logoIds.set(wb, id);
	}
	ws.addImage(id, {
		tl: /** @type {any} */ ({ col: 0.12, row: row0 + 0.12 }),
		ext: { width: LOGO_PX, height: LOGO_PX },
		editAs: 'oneCell',
	});
	return true;
};

// Bề rộng khối trái cần để tên bệnh viện căn giữa vẫn không đè lên logo.
const leftNeedPx = (logo = true) => textPx(HOSPITAL, 11, true) + 2 * (logo ? LOGO_PX + 16 : 12);

/**
 * Chọn vùng cột cho khối trái (đơn vị) và khối phải (quốc hiệu).
 * Trái: số cột ít nhất từ cột 1 để tên bệnh viện căn giữa vẫn không đè logo.
 * Phải: số cột ít nhất tính từ cột cuối đủ chứa quốc hiệu; chạm khối trái thì bỏ.
 * @param {number[]} widths
 */
const layoutBlocks = (widths, { logo = true, motto = true } = {}) => {
	const px = widths.map(colPx);
	const n = px.length;
	const leftNeed = leftNeedPx(logo);
	let lEnd = n;
	for (let i = 0, acc = 0; i < n; i++) {
		acc += px[i];
		if (acc >= leftNeed) {
			lEnd = i + 1;
			break;
		}
	}
	let rStart = null;
	if (motto && n >= 2) {
		const rightNeed = textPx(MOTTO, 11, true) + 24;
		for (let i = n - 1, acc = 0; i >= 0; i--) {
			acc += px[i];
			if (acc >= rightNeed) {
				rStart = i + 1;
				break;
			}
		}
		if (rStart == null || rStart <= lEnd) rStart = null;
	}
	return { lEnd, rStart, totalPx: px.reduce((a, b) => a + b, 0) };
};

/**
 * @param {import('exceljs').Worksheet} ws
 * @param {number} row @param {number} c1 @param {number} c2 @param {string} value
 * @param {Partial<import('exceljs').Font>} style @param {Align} [alignment]
 */
const putMerged = (ws, row, c1, c2, value, style, alignment = fit) => {
	if (c2 > c1) ws.mergeCells(row, c1, row, c2);
	const cell = ws.getCell(row, c1);
	cell.value = value;
	cell.font = style;
	cell.alignment = alignment;
	return cell;
};

/**
 * @typedef {object} LetterheadOptions
 * @property {number} colCount     Số cột của bảng (vùng gộp tiêu đề trải hết các cột này)
 * @property {number[]} [widths]   Độ rộng từng cột; bỏ trống thì đọc từ ws.getColumn(i).width
 * @property {number} [startRow=1]
 * @property {string} [title]
 * @property {string} [subtitle]
 * @property {string} [refLeft]    Dòng 3 bên trái, vd "Số: 12/TB-BV"
 * @property {string} [refRight]   Dòng 3 bên phải, vd "Nghệ An, ngày 02 tháng 12 năm 2026"
 * @property {boolean} [motto=true] Có in quốc hiệu - tiêu ngữ (khi đủ chỗ)
 * @property {boolean} [logo=true]
 */

/**
 * Vẽ khối đầu trang (3 dòng) + tiêu đề + mô tả. Chiếm 5 dòng từ `startRow`.
 * Bảng hẹp (vd 2 cột) chưa đủ chỗ cho tên bệnh viện thì khối đầu trang + tiêu đề lấn
 * sang vài cột trống bên phải (`span` > colCount).
 * @param {import('exceljs').Worksheet} ws
 * @param {LetterheadOptions} opts
 * @returns {{ titleRow: number, subtitleRow: number, nextRow: number, span: number }}
 */
const addLetterhead = (ws, opts) => {
	const { colCount, startRow = 1, title, subtitle, refLeft, refRight } = opts;
	const hasLogo = opts.logo !== false && placeLogo(ws, startRow - 1);
	const base = Math.max(1, colCount);
	// Cột ngoài bảng chỉ đọc qua ws.columns (không gọi getColumn): getColumn tạo cột rỗng mới,
	// làm ws.columns.length dài ra và các hàm tô cả dòng theo số cột (vd tổng CME) tô tràn.
	const widthAt = (/** @type {number} */ i) =>
		opts.widths?.[i] ?? (i < base ? ws.getColumn(i + 1).width : ws.columns?.[i]?.width);
	const widths = [];
	let px = 0;
	for (let i = 0; i < base; i++) {
		widths.push(widthAt(i));
		px += colPx(widths[i]);
	}
	const need = leftNeedPx(hasLogo);
	while (widths.length < base + 8 && px < need) {
		const w = widthAt(widths.length);
		widths.push(w);
		px += colPx(w);
	}
	const n = widths.length;
	const { lEnd, rStart, totalPx } = layoutBlocks(widths, {
		logo: hasLogo,
		motto: opts.motto !== false,
	});
	const [r1, r2, r3] = [startRow, startRow + 1, startRow + 2];

	putMerged(ws, r1, 1, lEnd, AGENCY, font({ size: 11 }));
	putMerged(ws, r2, 1, lEnd, HOSPITAL, font({ bold: true, size: 11 }));
	if (refLeft) putMerged(ws, r3, 1, lEnd, refLeft, font({ size: 10 }));
	if (rStart != null) {
		putMerged(ws, r1, rStart, n, MOTTO, font({ bold: true, size: 11 }));
		putMerged(ws, r2, rStart, n, SLOGAN, font({ bold: true, size: 11, underline: true }));
		if (refRight) putMerged(ws, r3, rStart, n, refRight, font({ italic: true, size: 10 }));
	} else if (refRight) {
		// Không có chỗ cho quốc hiệu: ngày tháng nằm phải ở dòng 3, phần còn lại sau khối trái.
		if (lEnd < n) putMerged(ws, r3, lEnd + 1, n, refRight, font({ italic: true, size: 10 }));
	}
	ws.getRow(r1).height = 18;
	ws.getRow(r2).height = 18;
	ws.getRow(r3).height = refLeft || refRight ? 18 : 12;

	const titleRow = startRow + 3;
	const subtitleRow = startRow + 4;
	const titleText = title ?? '';
	putMerged(ws, titleRow, 1, n, titleText, font({ bold: true, size: 14 }), center);
	ws.getRow(titleRow).height = Math.max(28, lineCount(titleText, 14, totalPx, true) * 20 + 8);
	if (subtitle) {
		putMerged(
			ws,
			subtitleRow,
			1,
			n,
			subtitle,
			font({ italic: true, size: 11, color: MUTED }),
			center,
		);
		ws.getRow(subtitleRow).height = lineCount(subtitle, 11, totalPx) * 16 + 6;
	} else {
		ws.getRow(subtitleRow).height = 8;
	}
	return { titleRow, subtitleRow, nextRow: startRow + 5, span: n };
};

/**
 * Thiết lập in: A4 (bảng rất rộng: A3), vừa 1 trang ngang, lặp dòng tiêu đề bảng, chân trang có tên
 * bệnh viện + số trang. Bảng rộng (> ~ 1 trang dọc) tự chuyển khổ ngang.
 * @param {import('exceljs').Worksheet} ws
 * @param {{ headRow?: number, colCount?: number, orientation?: 'portrait' | 'landscape' }} [o]
 */
const applyPrintSetup = (ws, { headRow, colCount, orientation } = {}) => {
	const n = colCount || ws.columnCount || 1;
	let widthUnits = 0;
	for (let i = 1; i <= n; i++) widthUnits += ws.getColumn(i).width || 9;
	// A4 ngang chứa ~ 150 đơn vị độ rộng ở cỡ chữ đọc được; rộng hơn nhiều (vd danh sách hội
	// thảo 22 cột) thì ép vừa A4 chữ sẽ quá nhỏ → in A3 ngang.
	const a3 = widthUnits > 220;
	Object.assign(ws.pageSetup, {
		paperSize: a3 ? 8 : 9,
		orientation: a3 ? 'landscape' : orientation || (widthUnits > 100 ? 'landscape' : 'portrait'),
		fitToPage: true,
		fitToWidth: 1,
		fitToHeight: 0,
		horizontalCentered: true,
		margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.3, footer: 0.3 },
		...(headRow ? { printTitlesRow: `${headRow}:${headRow}` } : {}),
	});
	ws.headerFooter.oddFooter = `&L&"${FONT},Italic"&8${HOSPITAL}&R&"${FONT},Regular"&8Trang &P/&N`;
};

module.exports = {
	addLetterhead,
	applyPrintSetup,
	layoutBlocks,
	textPx,
	FONT,
	AGENCY,
	HOSPITAL,
	MOTTO,
	SLOGAN,
};
