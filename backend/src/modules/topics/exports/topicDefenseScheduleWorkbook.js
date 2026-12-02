// topicDefenseScheduleWorkbook.js — dựng workbook "Lịch bảo vệ đề cương" cho
// POST /api/v1/topics/export-excel (1 sheet, theo mẫu công văn).
const { lazyRequire } = require('../../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const { addLetterhead, applyPrintSetup } = require('../../../utils/excelLetterhead');
const { fnt, al, sf, bAll, bNoBot, bNoTop, bSides } = require('../../../utils/excelStyle');

const ROLE_LABELS = {
	leader: 'Chủ nhiệm',
	secretary: 'Thư ký',
	member: 'Thành viên',
};

function buildSheet(ws, data, { customTitle, customSubtitle, refNumber, refDate }) {
	ws.views = [{ state: 'frozen', xSplit: 0, ySplit: 8 }];
	ws.properties.defaultRowHeight = 20;

	// ── Dòng 1–5: đầu trang bệnh viện (số văn bản / ngày ở dòng 3) + tiêu đề + mô tả ──
	// Độ rộng cột khai trước để excelLetterhead tính vùng gộp ô.
	[4.5, 13, 34, 6.5, 8.5, 13, 22, 15, 10.5, 10.5].forEach((w, i) => {
		ws.getColumn(i + 1).width = w;
	});
	addLetterhead(ws, {
		colCount: 10,
		title: customTitle,
		subtitle: customSubtitle,
		refLeft: refNumber ? `Số: ${refNumber}/TB-BV` : undefined,
		refRight: refDate ? `Nghệ An, ngày ${refDate}` : undefined,
	});
	ws.getRow(6).height = 4;
	ws.getRow(7).height = 6;

	// ── Row 8: column headers ────────────────────────────────────────────────
	const COLS = [
		'STT',
		'Khoa/phòng/TT',
		'Tên Sáng kiến/Đề tài',
		'Thể loại',
		'Cấp độ',
		'Đợt NC',
		'Họ và tên',
		'Chức vụ',
		'MNV',
		'Vai trò nhóm NC',
	];
	COLS.forEach((h, i) => {
		Object.assign(ws.getCell(8, i + 1), {
			value: h,
			font: fnt({ bold: true, size: 10 }),
			fill: sf('FFD9E1F2'),
			alignment: al('center', true),
			border: bAll,
		});
	});
	ws.getRow(8).height = 30;

	// ── Data rows ────────────────────────────────────────────────────────────
	let curRow = 9;

	data.forEach((topic, idx) => {
		const members = topic.members ?? [];
		const rowCount = Math.max(members.length, 1);
		const startRow = curRow;
		const endRow = curRow + rowCount - 1;

		// Topic columns A–F (merge vertically across all member rows)
		const topicDefs = [
			{ col: 1, val: idx + 1, center: true },
			{ col: 2, val: topic.department_name ?? '', center: false },
			{ col: 3, val: topic.title, center: false },
			{ col: 4, val: topic.category_name ?? '', center: true },
			{ col: 5, val: topic.level_name ?? '', center: true },
			{ col: 6, val: topic.round_name ?? '', center: true },
		];
		topicDefs.forEach(({ col, val, center }) => {
			if (rowCount > 1) ws.mergeCells(startRow, col, endRow, col);
			Object.assign(ws.getCell(startRow, col), {
				value: val,
				font: fnt({ size: 10 }),
				alignment: al(center ? 'center' : 'left', true),
				border: bAll,
			});
		});

		// Member columns G–J (one row per member, grouped borders)
		for (let mi = 0; mi < rowCount; mi++) {
			const r = curRow + mi;
			const m = members[mi];
			const memBorder =
				rowCount === 1 ? bAll : mi === 0 ? bNoBot : mi === rowCount - 1 ? bNoTop : bSides;

			const staffNum = m?.staff_number != null ? m.staff_number : '';
			const roleLabel = m ? (ROLE_LABELS[m.role] ?? m.role ?? '') : '';

			[
				{ col: 7, val: m?.ho_ten ?? '', center: false },
				{ col: 8, val: m?.chuc_vu ?? '', center: false },
				{ col: 9, val: staffNum, center: true },
				{ col: 10, val: roleLabel, center: false },
			].forEach(({ col, val, center }) => {
				Object.assign(ws.getCell(r, col), {
					value: val,
					font: fnt({ size: 10 }),
					alignment: al(center ? 'center' : 'left', true),
					border: memBorder,
				});
			});

			ws.getRow(r).height = 20;
		}

		curRow += rowCount;
	});

	applyPrintSetup(ws, { headRow: 8, colCount: 10, orientation: 'landscape' });
}

// data: kết quả topicService.getForExport.
const buildDefenseScheduleWorkbook = (
	data,
	{ customTitle, customSubtitle, refNumber, refDate },
) => {
	const wb = new ExcelJS.Workbook();
	wb.creator = 'RMS Hospital';
	wb.created = new Date();
	buildSheet(wb.addWorksheet('Danh sách đề cương'), data, {
		customTitle,
		customSubtitle,
		refNumber,
		refDate,
	});
	return wb;
};

module.exports = { buildDefenseScheduleWorkbook };
