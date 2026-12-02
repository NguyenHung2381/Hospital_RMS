/**
 * councilScheduleWorkbook.js — dựng workbook cho POST /api/v1/councils/export-excel
 *
 * Xuất lịch bảo vệ đề cương của một đợt: mỗi dòng một đề tài kèm nhóm nghiên
 * cứu, hội đồng chấm (đã áp ghế thay thế theo đề tài), phiên và địa điểm —
 * layout theo file chuẩn "161_lich_bao_ve_chuan" của bệnh viện.
 *
 * Body: { round_id, fileName?, title?, subtitle? }
 */
const { lazyRequire } = require('../../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const { addLetterhead } = require('../../../utils/excelLetterhead');

const HD_ROLES = [
	['chairman', 'Chủ tịch'],
	['secretary', 'Thư ký'],
	['reviewer1', 'Phản biện 1'],
	['reviewer2', 'Phản biện 2'],
	['member', 'Thành viên'],
];
const NC_ROLES = {
	leader: 'Chủ nhiệm',
	secretary: 'Thư ký',
	member: 'Thành viên',
};
const SESSION_LABELS = {
	morning: 'Phiên 1\nTừ 8h00',
	afternoon: 'Phiên 2\nTừ 13h30',
};

const fnt = (o = {}) => ({ name: 'Times New Roman', size: 10, ...o });
const al = (h = 'center') => ({
	horizontal: h,
	vertical: 'middle',
	wrapText: true,
});
const thin = { style: 'thin', color: { argb: 'FF000000' } };
const bAll = { top: thin, bottom: thin, left: thin, right: thin };
const displayName = (r) =>
	r.qualification ? `${r.qualification}. ${r.full_name}` : (r.full_name ?? '');

const COLS = [
	{ h: 'STT', w: 4.5 },
	{ h: 'Khoa/phòng/TT', w: 12 },
	{ h: 'Tên Sáng kiến/Đề tài', w: 38, left: true },
	{ h: 'Thể loại', w: 7.5 },
	{ h: 'Nhóm nghiên cứu', w: 21, left: true },
	{ h: 'MNV', w: 6.5 },
	{ h: 'Vai trò nhóm NC', w: 11, left: true },
	{ h: 'Hội đồng', w: 26, left: true },
	{ h: 'Khoa, phòng, trung tâm', w: 24, left: true },
	{ h: 'Vai trò HĐ', w: 11, left: true },
	{ h: 'Phiên', w: 9 },
	{ h: 'Địa điểm', w: 11 },
];

// data: kết quả councilExportService.getDefenseSchedule.
const buildCouncilScheduleWorkbook = (
	{ round, topics, membersByTopic, seatsByCouncil, subsByTopic },
	{ title, subtitle },
) => {
	// ── Build sheet ──────────────────────────────────────────────────────────
	const wb = new ExcelJS.Workbook();
	wb.creator = 'RMS Hospital';
	wb.created = new Date();
	const ws = wb.addWorksheet('Lịch bảo vệ', {
		pageSetup: {
			orientation: 'landscape',
			paperSize: 9,
			fitToPage: true,
			fitToWidth: 1,
			printTitlesRow: '6:6',
			horizontalCentered: true,
			margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.3, footer: 0.3 },
		},
		views: [{ state: 'frozen', xSplit: 0, ySplit: 6 }],
	});
	COLS.forEach((c, i) => (ws.getColumn(i + 1).width = c.w));

	addLetterhead(ws, {
		colCount: COLS.length,
		title:
			title ||
			`LỊCH BẢO VỆ ĐỀ CƯƠNG SÁNG KIẾN, ĐỀ TÀI NGHIÊN CỨU KHOA HỌC CẤP CƠ SỞ NĂM ${round.year}`,
		subtitle,
	});

	// Column headers (row 6)
	COLS.forEach((c, i) => {
		Object.assign(ws.getCell(6, i + 1), {
			value: c.h,
			font: fnt({ bold: true }),
			fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2EFDA' } },
			alignment: al('center'),
			border: bAll,
		});
	});
	ws.getRow(6).height = 30;
	ws.headerFooter.oddFooter =
		'&L&"Times New Roman,Italic"&8BỆNH VIỆN HỮU NGHỊ ĐA KHOA NGHỆ AN&R&"Times New Roman,Regular"&8Trang &P/&N';

	// Data rows — one row per topic, multi-line cells
	topics.forEach((t, idx) => {
		const members = membersByTopic.get(t.id) ?? [];
		const subs = subsByTopic.get(t.id);
		const baseSeats = seatsByCouncil.get(t.council_id);
		const seats = HD_ROLES.map(([role]) => subs?.get(role) ?? baseSeats?.get(role) ?? null);

		const values = [
			idx + 1,
			t.department_name ?? '',
			t.title ?? '',
			t.category_name ?? '',
			members.map((m) => m.ho_ten ?? '').join('\n'),
			members.map((m) => m.staff_number ?? '').join('\n'),
			members.map((m) => NC_ROLES[m.role] ?? m.role ?? '').join('\n'),
			seats.map((s) => (s ? displayName(s) : '')).join('\n'),
			seats.map((s) => s?.department_name ?? '').join('\n'),
			HD_ROLES.map(([, label]) => label).join('\n'),
			SESSION_LABELS[t.session] ?? '',
			t.location ?? '',
		];

		const r = 7 + idx;
		values.forEach((v, i) => {
			Object.assign(ws.getCell(r, i + 1), {
				value: v,
				font: fnt(),
				alignment: al(COLS[i].left ? 'left' : 'center'),
				border: bAll,
			});
		});
		// Chiều cao ~ số dòng lớn nhất trong ô (hội đồng luôn 5 ghế, tên đề tài wrap ~45 ký tự/dòng)
		const lines = Math.max(5, members.length, Math.ceil((t.title ?? '').length / 45));
		ws.getRow(r).height = lines * 13 + 4;
	});
	return wb;
};

module.exports = { buildCouncilScheduleWorkbook };
