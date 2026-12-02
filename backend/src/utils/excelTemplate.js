/**
 * excelTemplate.js — Tiện ích dựng file Excel mẫu / file xuất dạng bảng:
 * đầu trang bệnh viện + tiêu đề + dòng mô tả + hàng header màu, viền ô, và danh sách chọn (dropdown).
 * Dùng chung cho các mẫu nhập của module Hội thảo & CME.
 */

const { addLetterhead, applyPrintSetup, FONT } = require('./excelLetterhead');

const thin = { style: 'thin', color: { argb: 'FF9CA3AF' } };
const border = { top: thin, bottom: thin, left: thin, right: thin };
const headLine = { style: 'thin', color: { argb: 'FF0B5E33' } };
const headBorder = { top: headLine, bottom: headLine, left: headLine, right: headLine };
// Xanh lá đậm theo màu logo bệnh viện — chữ trắng đủ tương phản khi in/chiếu.
const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B7A3E' } };

// Số dòng trống bên dưới dữ liệu vẫn có dropdown — để người dùng thêm dòng mới
const DROPDOWN_EXTRA_ROWS = 1000;

const colLetter = (n) => {
	let s = '';
	for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
	return s;
};

/**
 * Tạo sheet có khối đầu trang chuẩn (logo, tên bệnh viện, quốc hiệu — xem excelLetterhead):
 * dòng 1–3 đầu trang, dòng 4 tiêu đề, dòng 5 mô tả, dòng 6 header; dữ liệu từ dòng 7.
 * `letterhead: false` → bảng trơn: dòng 1 tiêu đề, dòng 2 mô tả, dòng 3 header.
 * columns: [{ key, header, width }]
 */
const buildSheet = (wb, { sheetName, title, subtitle, columns, letterhead = true }) => {
	const top = letterhead ? 3 : 0;
	const headRow = top + 3;
	const ws = wb.addWorksheet(sheetName, { views: [{ state: 'frozen', ySplit: headRow }] });
	ws.headRow = headRow;
	ws.columns = columns.map((c) => ({ key: c.key, width: c.width }));

	if (letterhead) {
		addLetterhead(ws, { colCount: columns.length, title, subtitle });
	} else {
		ws.mergeCells(1, 1, 1, columns.length);
		Object.assign(ws.getCell(1, 1), { value: title, font: { name: FONT, bold: true, size: 14 } });
		ws.mergeCells(2, 1, 2, columns.length);
		Object.assign(ws.getCell(2, 1), {
			value: subtitle,
			font: { name: FONT, italic: true, size: 10, color: { argb: 'FF6B7280' } },
			alignment: { wrapText: true, vertical: 'top' },
		});
	}

	const head = ws.getRow(headRow);
	columns.forEach((c, i) => {
		const cell = head.getCell(i + 1);
		cell.value = c.header;
		cell.font = { name: FONT, bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
		cell.fill = HEADER_FILL;
		cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
		cell.border = headBorder;
	});
	head.height = 32;
	applyPrintSetup(ws, { headRow, colCount: columns.length });
	return ws;
};

const styleBody = (ws, fromRow = (ws.headRow || 3) + 1) => {
	for (let r = fromRow; r <= ws.rowCount; r++) {
		ws.getRow(r).eachCell({ includeEmpty: true }, (cell) => {
			cell.border = border;
			// Ô số (STT, mã NV, số lượng) căn giữa nếu nơi gọi chưa chỉ định căn ngang
			const num = typeof cell.value === 'number' ? { horizontal: 'center' } : {};
			cell.alignment = { vertical: 'top', wrapText: true, ...num, ...cell.alignment };
			cell.font = { name: FONT, size: 11, ...cell.font };
		});
	}
};

/**
 * Gắn dropdown cho các cột: dropdowns = { [columnKey]: string[] | { range, freeText } }.
 * - string[]: danh sách cố định ngắn; errorStyle 'warning' → gõ giá trị khác thì
 *   Excel hỏi lại nhưng vẫn cho giữ (service nhập tự quy đổi gần đúng).
 * - { range }: danh sách dài lấy từ sheet khác (xem addLookupSheet). freeText=true
 *   → tắt hẳn cảnh báo: vừa chọn được từ danh sách, vừa gõ tự do (VD người ngoài viện).
 */
const addDropdowns = (ws, columns, dropdowns, fromRow = (ws.headRow || 3) + 1) => {
	const toRow = Math.max(ws.rowCount, fromRow) + DROPDOWN_EXTRA_ROWS;
	for (const [key, spec] of Object.entries(dropdowns)) {
		const idx = columns.findIndex((c) => c.key === key);
		if (idx < 0 || !spec) continue;
		const col = colLetter(idx + 1);
		const isList = Array.isArray(spec);
		if (isList && spec.length === 0) continue;
		ws.dataValidations.add(`${col}${fromRow}:${col}${toRow}`, {
			type: 'list',
			allowBlank: true,
			formulae: [isList ? `"${spec.join(',')}"` : spec.range],
			...(isList || !spec.freeText
				? {
						showErrorMessage: true,
						errorStyle: 'warning',
						errorTitle: 'Giá trị không có trong danh sách',
						error: isList ? `Nên chọn một trong: ${spec.join(', ')}` : 'Nên chọn từ danh sách',
					}
				: { showErrorMessage: false }),
		});
	}
};

/**
 * Tạo sheet ẩn chứa danh sách tra cứu (VD cán bộ trong viện) để làm nguồn dropdown
 * dài — danh sách dạng "a,b,c" trong ô bị Excel giới hạn 255 ký tự nên không dùng được.
 * Trả về chuỗi vùng tham chiếu dùng cho addDropdowns ({ range }), hoặc null nếu rỗng.
 */
const addLookupSheet = (wb, sheetName, header, values) => {
	if (!values.length) return null;
	const ws = wb.addWorksheet(sheetName, { state: 'hidden' });
	ws.getColumn(1).width = 40;
	ws.getCell(1, 1).value = header;
	ws.getCell(1, 1).font = { bold: true };
	values.forEach((v, i) => {
		ws.getCell(i + 2, 1).value = v;
	});
	return `'${sheetName}'!$A$2:$A$${values.length + 1}`;
};

module.exports = { buildSheet, styleBody, addDropdowns, addLookupSheet, colLetter, border };
