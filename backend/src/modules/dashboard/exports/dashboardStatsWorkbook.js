/**
 * dashboardStatsWorkbook.js — dựng workbook cho POST /api/v1/dashboard/export-stats
 *
 * Body: { year?: string }
 *
 * Sheets produced (in order):
 *   1. "Tổng quan"          — tổng số đề tài, theo phân hệ, theo trạng thái
 *   2. "Theo hệ"            — tổng hợp theo hệ chuyên môn (11 hệ)
 *   3. "Theo khoa-phòng-TT" — bảng đầy đủ từng khoa/phòng/trung tâm
 *   4+. Một sheet riêng cho từng khoa/phòng/trung tâm
 */
const { lazyRequire } = require('../../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const { headerRow, dataRow } = require('../../../utils/excelStyle');
const { addLetterhead, applyPrintSetup } = require('../../../utils/excelLetterhead');

const C = {
	hdrBlue: 'FF1F4E79',
	accent: 'FF4472C4',
	rowA: 'FFEBF3FB',
	rowB: 'FFF7FBFF',
	totalBg: 'FFD9E1F2',
	green: 'FFE2EFDA',
	red: 'FFFCE4D6',
	amber: 'FFFFF3CD',
	gray: 'FFF2F2F2',
};

const STATUS_LABELS = {
	submitted: 'Chờ duyệt',
	approved: 'Đã phê duyệt',
	rejected: 'Từ chối',
	supplement: 'Bổ sung',
	cancelled: 'Đã hủy',
};
const STATUS_ORDER = ['approved', 'submitted', 'rejected', 'supplement', 'cancelled'];
const STATUS_BG = {
	approved: C.green,
	submitted: C.amber,
	rejected: C.red,
	supplement: C.amber,
	cancelled: C.gray,
};

// Nội dung mỗi sheet bắt đầu từ dòng 6 (sau đầu trang bệnh viện dòng 1–3 + tiêu đề dòng 4).
const CONTENT_START = 6;

// Độ rộng cột khai trước để khối đầu trang (excelLetterhead) tính vùng gộp ô.
function sheetTitle(ws, title, widths) {
	widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
	addLetterhead(ws, { colCount: widths.length, title });
	applyPrintSetup(ws, { colCount: widths.length, orientation: 'portrait' });
}

// ── Sheet: Tổng quan ─────────────────────────────────────────────────────────
function buildOverviewSheet(ws, stats, year) {
	const { overview, by_article_type } = stats;
	const deTai = by_article_type.find((a) => a.type === 'de_tai')?.count ?? 0;
	const baiBao = by_article_type.find((a) => a.type === 'bai_bao')?.count ?? 0;

	sheetTitle(ws, `THỐNG KÊ TỔNG QUAN ĐỀ TÀI NGHIÊN CỨU KHOA HỌC NĂM ${year}`, [28, 14]);

	let cur = CONTENT_START;
	headerRow(ws, cur, ['Phân hệ', 'Số lượng']);
	cur++;
	[
		['Đề tài NCKH', deTai],
		['Bài báo & tập san', baiBao],
		['Tổng cộng', overview.total],
	].forEach((r) => {
		dataRow(ws, cur, r, { bg: C.totalBg, boldFirst: true });
		cur++;
	});
	cur++;

	headerRow(ws, cur, ['Trạng thái', 'Số lượng']);
	cur++;
	for (const st of STATUS_ORDER) {
		dataRow(ws, cur, [STATUS_LABELS[st], overview.by_status[st] ?? 0], {
			bg: STATUS_BG[st],
		});
		cur++;
	}
}

// ── Sheet: Theo hệ chuyên môn ────────────────────────────────────────────────
function buildByHeSheet(ws, stats) {
	sheetTitle(ws, 'THỐNG KÊ THEO HỆ CHUYÊN MÔN', [32, 14, 12, 10, 12, 14]);

	const byHe = new Map();
	for (const d of stats.by_department) {
		const cur = byHe.get(d.specialty_group) ?? {
			de_tai: 0,
			bai_bao: 0,
			total: 0,
			approved: 0,
		};
		cur.de_tai += d.de_tai;
		cur.bai_bao += d.bai_bao;
		cur.total += d.total;
		cur.approved += d.approved;
		byHe.set(d.specialty_group, cur);
	}

	let cur = CONTENT_START;
	headerRow(ws, cur, [
		'Hệ chuyên môn',
		'Đề tài NCKH',
		'Bài báo',
		'Tổng',
		'Đã duyệt',
		'Tỷ lệ duyệt (%)',
	]);
	cur++;
	[...byHe.entries()]
		.sort((a, b) => b[1].total - a[1].total)
		.forEach(([name, h]) => {
			dataRow(ws, cur, [
				name,
				h.de_tai,
				h.bai_bao,
				h.total,
				h.approved,
				h.total > 0 ? Math.round((h.approved / h.total) * 1000) / 10 : 0,
			]);
			cur++;
		});
}

// ── Sheet: Theo khoa-phòng-TT (bảng tổng hợp) ───────────────────────────────
function buildDeptTableSheet(ws, stats) {
	sheetTitle(
		ws,
		'THỐNG KÊ THEO KHOA / PHÒNG / TRUNG TÂM',
		[5, 32, 22, 12, 10, 8, 10, 10, 10, 10, 8, 14],
	);

	let cur = CONTENT_START;
	headerRow(ws, cur, [
		'STT',
		'Khoa / Phòng / Trung tâm',
		'Hệ',
		'Đề tài NCKH',
		'Bài báo',
		'Tổng',
		'Chờ duyệt',
		'Đã duyệt',
		'Từ chối',
		'Bổ sung',
		'Hủy',
		'Tỷ lệ duyệt (%)',
	]);
	cur++;
	stats.by_department.forEach((d, i) => {
		dataRow(ws, cur, [
			i + 1,
			d.name,
			d.specialty_group,
			d.de_tai,
			d.bai_bao,
			d.total,
			d.by_status.submitted,
			d.by_status.approved,
			d.by_status.rejected,
			d.by_status.supplement,
			d.by_status.cancelled,
			Math.round(d.approval_rate * 1000) / 10,
		]);
		cur++;
	});
}

// ── Sheet: chi tiết 1 khoa ───────────────────────────────────────────────────
function buildDeptDetailSheet(ws, d) {
	sheetTitle(ws, d.name, [30, 14]);

	let cur = CONTENT_START;
	dataRow(ws, cur, ['Hệ chuyên môn', d.specialty_group], { bg: C.totalBg, boldFirst: true });
	cur++;
	dataRow(ws, cur, ['Đề tài NCKH', d.de_tai], { boldFirst: true });
	cur++;
	dataRow(ws, cur, ['Bài báo & tập san', d.bai_bao], { boldFirst: true });
	cur++;
	dataRow(ws, cur, ['Tổng cộng', d.total], { bg: C.totalBg, boldFirst: true });
	cur++;
	dataRow(ws, cur, ['Tỷ lệ duyệt (%)', Math.round(d.approval_rate * 1000) / 10], {
		boldFirst: true,
	});
	cur++;
	if (d.council_progress.expected > 0) {
		dataRow(
			ws,
			cur,
			[
				'Tiến độ đánh giá hội đồng',
				`${d.council_progress.completed}/${d.council_progress.expected}`,
			],
			{ boldFirst: true },
		);
		cur++;
	}
	cur++;

	headerRow(ws, cur, ['Trạng thái', 'Số lượng']);
	cur++;
	for (const st of STATUS_ORDER) {
		dataRow(ws, cur, [STATUS_LABELS[st], d.by_status[st] ?? 0], { bg: STATUS_BG[st] });
		cur++;
	}
	cur++;

	if (d.categories.length > 0) {
		headerRow(ws, cur, ['Phân loại', 'Số lượng']);
		cur++;
		for (const c of d.categories) {
			dataRow(ws, cur, [c.name, c.count]);
			cur++;
		}
	}
}

function sheetNameFor(raw, used) {
	const cleaned =
		raw
			.replace(/[\\/*?[\]:]/g, ' ')
			.trim()
			.slice(0, 31) || 'Khoa';
	let name = cleaned;
	let i = 2;
	while (used.has(name)) {
		const suffix = ` (${i++})`;
		name = cleaned.slice(0, 31 - suffix.length) + suffix;
	}
	used.add(name);
	return name;
}

const ALL_SECTIONS = [
	'overview',
	'by_specialty_group',
	'by_department_table',
	'by_department_detail',
];

const buildDashboardStatsWorkbook = (stats, { year, sections }) => {
	const wb = new ExcelJS.Workbook();
	wb.creator = 'RMS Hospital';
	wb.created = new Date();

	if (sections.includes('overview')) {
		buildOverviewSheet(wb.addWorksheet('Tổng quan'), stats, year);
	}
	if (sections.includes('by_specialty_group')) {
		buildByHeSheet(wb.addWorksheet('Theo hệ'), stats);
	}
	if (sections.includes('by_department_table')) {
		buildDeptTableSheet(wb.addWorksheet('Theo khoa-phòng-TT'), stats);
	}
	if (sections.includes('by_department_detail')) {
		const used = new Set(wb.worksheets.map((ws) => ws.name));
		for (const d of stats.by_department) {
			buildDeptDetailSheet(wb.addWorksheet(sheetNameFor(d.name, used)), d);
		}
	}

	// Đảm bảo luôn có ít nhất 1 sheet nếu người dùng bỏ chọn hết
	if (wb.worksheets.length === 0) {
		buildOverviewSheet(wb.addWorksheet('Tổng quan'), stats, year);
	}
	return wb;
};

module.exports = { buildDashboardStatsWorkbook, ALL_SECTIONS };
