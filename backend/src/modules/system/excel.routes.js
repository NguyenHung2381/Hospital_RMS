// Nhập/xuất Excel dùng chung cho các trang danh sách chưa có endpoint riêng.
// Không đụng DB: /build chỉ định dạng dữ liệu client đã có quyền xem, /parse chỉ
// đọc file thành bảng chữ — việc ghi dữ liệu vẫn đi qua API tạo mới của từng
// module nên quyền & validate giữ nguyên.
const router = require('express').Router();
const { lazyRequire } = require('../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const { authenticate } = require('../../middlewares/auth');
const uploadExcel = require('../../middlewares/uploadExcel');
const { success } = require('../../utils/response');
const {
	badRequest,
	cellText,
	charBudget,
	loadWorkbook,
	parseDateCell,
} = require('../../utils/excelImport');
const { asyncHandler } = require('../../utils/asyncHandler');

const MAX_COLS = 60;
const MAX_ROWS = 50000;
// Ngân sách tổng số ô cho /build: dựng bằng WorkbookWriter (stream) + style dùng chung
// nên bộ nhớ gần như không đổi theo số ô; 200k ô ≈ 2 MB JSON khớp giới hạn body ở app.js.
const MAX_CELLS = 200_000;

const { fnt, sf, al, bAll, TABLE } = require('../../utils/excelStyle');
// Style dựng sẵn ở module scope — không cấp phát object style mới cho từng ô
/** @typedef {Partial<import('exceljs').Style>} CellStyle */
const STYLE_HEADER = /** @type {CellStyle} */ ({
	font: fnt({ bold: true, size: 10, color: 'FFFFFF' }),
	fill: sf(TABLE.hdrBlue),
	alignment: al('center', true),
	border: bAll,
});
/** @returns {CellStyle} */
const dataStyle = (bg, h) =>
	/** @type {CellStyle} */ ({
		font: fnt({ size: 10 }),
		fill: sf(bg),
		alignment: al(h, true),
		border: bAll,
	});
const STYLES = {
	A: { left: dataStyle(TABLE.rowA, 'left'), center: dataStyle(TABLE.rowA, 'center') },
	B: { left: dataStyle(TABLE.rowB, 'left'), center: dataStyle(TABLE.rowB, 'center') },
};

router.use(authenticate);

router.post(
	'/build',
	asyncHandler(async (req, res) => {
		const { fileName, sheetName, headers, rows = [] } = req.body || {};
		if (!Array.isArray(headers) || !headers.length || headers.length > MAX_COLS)
			throw badRequest('Danh sách cột không hợp lệ');
		if (!Array.isArray(rows) || rows.length > MAX_ROWS) throw badRequest(`Tối đa ${MAX_ROWS} dòng`);
		if ((rows.length + 1) * headers.length > MAX_CELLS)
			throw badRequest(`Tối đa ${MAX_CELLS} ô mỗi lần xuất`);

		const safeName = String(fileName || 'du-lieu')
			.replace(/[^\p{L}\p{N}_.-]+/gu, '-')
			.slice(0, 80);
		res.setHeader(
			'Content-Type',
			'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		);
		res.setHeader(
			'Content-Disposition',
			`attachment; filename*=UTF-8''${encodeURIComponent(`${safeName}.xlsx`)}`,
		);

		const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true });
		// Tên sheet Excel: ≤31 ký tự, không chứa : \ / ? * [ ]
		const ws = wb.addWorksheet(
			String(sheetName || 'Dữ liệu')
				.replace(/[:\\/?*[\]]/g, ' ')
				.slice(0, 31),
			{ views: [{ state: 'frozen', ySplit: 1 }] },
		);
		// Độ rộng cột phải khai trước khi ghi dòng đầu (stream không sửa lại được)
		ws.columns = headers.map((h, i) => {
			const longest = Math.max(
				String(h).length,
				...rows.slice(0, 500).map((r) => String(r?.[i] ?? '').length),
			);
			return { width: Math.min(Math.max(longest + 2, 10), 60) };
		});
		const hdr = ws.addRow(headers.map(String));
		hdr.height = 22;
		hdr.eachCell((c) => {
			c.style = STYLE_HEADER;
		});
		hdr.commit();
		rows.forEach((r, i) => {
			const vals = (Array.isArray(r) ? r : [])
				.slice(0, headers.length)
				.map((v) => (typeof v === 'number' ? v : v == null ? '' : String(v)));
			const row = ws.addRow(vals);
			const set = i % 2 === 0 ? STYLES.A : STYLES.B; // dòng 2 (i=0) là rowA như dataRow cũ
			row.eachCell((c) => {
				c.style = typeof c.value === 'number' ? set.center : set.left;
			});
			row.commit();
		});
		ws.commit();
		await wb.commit();
	}),
);

// Sheet đầu tiên → mảng dòng chữ (ô ngày đổi về dd/mm/yyyy). Client tự dò dòng tiêu đề.
router.post(
	'/parse',
	uploadExcel.single('file'),
	asyncHandler(async (req, res) => {
		if (!req.file) throw badRequest('Chưa chọn file');
		const wb = await loadWorkbook(req.file.buffer);
		const ws = wb.worksheets[0];
		if (!ws) throw badRequest('File không có trang tính nào');
		const rows = [];
		// Chặn shared string bị nhân ra hàng nghìn ô (xem MAX_EXTRACTED_CHARS)
		const take = charBudget();
		const maxRow = Math.min(ws.rowCount || 0, MAX_ROWS + 30);
		const maxCol = Math.min(ws.columnCount || 0, MAX_COLS);
		for (let r = 1; r <= maxRow; r++) {
			const row = ws.getRow(r);
			const vals = [];
			for (let c = 1; c <= maxCol; c++) {
				const cell = row.getCell(c);
				const iso = cell.value instanceof Date ? parseDateCell(cell) : null;
				vals.push(take(iso ? iso.split('-').reverse().join('/') : cellText(cell)));
			}
			rows.push(vals);
		}
		success(res, { rows });
	}),
);

module.exports = router;
