// courseTimesheetWorkbook.js — file Excel "Bảng chấm công" của 1 khóa (POST
// /api/v1/courses/:id/timesheet/export-excel). Hàm thuần trên dữ liệu courseTimesheetService:
//   sheet "Theo ca": học viên × ngày (C có mặt, M muộn, V vắng, P vắng có phép, T ca trực; ngày có
//   nhiều ca lấy mã nặng nhất).
// Cuối mỗi dòng là cột tổng.
const { lazyRequire } = require('../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const xl = require('../../utils/excelTemplate');

const MARK = {
	present: 'C',
	late: 'M',
	absent: 'V',
	excused: 'P',
	duty: 'T',
	upcoming: '',
};
const LEGEND = 'C: có mặt · M: đi muộn · V: vắng · P: vắng có phép · T: ca trực';

const dm = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
const dmy = (s) => `${dm(s)}/${s.slice(0, 4)}`;

const TOTALS = [
	{ key: 'present', header: 'Có mặt' },
	{ key: 'late', header: 'Muộn' },
	{ key: 'absent', header: 'Vắng' },
	{ key: 'excused', header: 'Có phép' },
	{ key: 'duty', header: 'Ca trực' },
];

const addGrid = (wb, { sheetName, title, subtitle, cols, cellOf, totalsOf, items }) => {
	const columns = [
		{ key: 'idx', header: 'STT', width: 6 },
		{ key: 'name', header: 'Họ và tên', width: 28 },
		{ key: 'tid', header: 'Mã học viên', width: 14 },
		{ key: 'program', header: 'Chương trình', width: 30 },
		...cols.map((c, i) => ({ key: `c${i}`, header: c.header, width: 7 })),
		...TOTALS.map((t) => ({ key: `t_${t.key}`, header: t.header, width: 9 })),
	];
	const ws = xl.buildSheet(wb, { sheetName, title, subtitle, columns });
	items.forEach((it, i) => {
		const row = {
			idx: i + 1,
			name: it.full_name,
			tid: it.trainee_id,
			program: it.program_name ?? '',
		};
		cols.forEach((c, j) => {
			row[`c${j}`] = cellOf(it, c);
		});
		const totals = totalsOf(it);
		for (const t of TOTALS) row[`t_${t.key}`] = totals[t.key];
		const added = ws.addRow(row);
		for (let c = 5; c <= columns.length; c++) added.getCell(c).alignment = { horizontal: 'center' };
	});
	xl.styleBody(ws);
	ws.views = [{ state: 'frozen', xSplit: 2, ySplit: ws.headRow }];
	return ws;
};

/** @param {Awaited<ReturnType<typeof import('./courseTimesheetService').getCourseTimesheet>> & { programName?: string|null }} data */
const buildCourseTimesheetWorkbook = (data) => {
	const wb = new ExcelJS.Workbook();
	const scope = [
		data.course.name,
		data.programName ? `Chương trình: ${data.programName}` : null,
		`Từ ${dmy(data.from)} đến ${dmy(data.to)}`,
		`${new Set(data.items.map((it) => it.trainee_id)).size} học viên`,
	]
		.filter(Boolean)
		.join(' · ');
	if (data.days)
		addGrid(wb, {
			sheetName: 'Theo ca',
			title: 'BẢNG CHẤM CÔNG THEO CA',
			subtitle: `${scope}\n${LEGEND}. Tổng tính theo số ca.`,
			cols: data.days.map((d) => ({ date: d, header: dm(d) })),
			cellOf: (it, c) => {
				const cell = it.days[c.date];
				return cell ? (MARK[cell.code] ?? '') : '';
			},
			totalsOf: (it) => it.shift_totals,
			items: data.items.filter((it) => it.in_shift_view),
		});
	if (!wb.worksheets.length) wb.addWorksheet('Bảng chấm công').addRow(['Khóa học không chấm công']);
	return wb;
};

const fileNameOf = (data) => `bang-cham-cong-${data.course.id}-${data.from}-den-${data.to}.xlsx`;

module.exports = { buildCourseTimesheetWorkbook, fileNameOf, MARK };
