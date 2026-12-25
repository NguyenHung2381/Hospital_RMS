/**
 * teachingPlanTemplate.js — File "Kế hoạch giảng dạy" của 1 lớp (tab Bài học & lịch học):
 * mỗi bài 1 khối dòng (STT, mã bài, nội dung, mục tiêu gộp ô), mỗi dòng 1 phần LT / TH với số tiết,
 * giảng viên chính, trợ giảng (kèm mã nhân viên) và thời gian giảng. Một phần có nhiều
 * đợt / nhiều người thì nhiều dòng cùng LT (hoặc TH). Đọc lại bằng sessionLecturerImportService.
 */
const { lazyRequire } = require('../../../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const { addLecturerTotals } = require('../../../../utils/excelLecturerTotals');
const { addLetterhead, applyPrintSetup, FONT } = require('../../../../utils/excelLetterhead');

// Cột người đứng lớp ghi "Giảng viên"; file cũ ghi "Giảng viên chính" vẫn đọc được
const HEADERS = [
	'STT',
	'Mã bài',
	'Nội dung bài giảng',
	'Mục tiêu bài học',
	'Số tiết',
	'',
	'Mã NV giảng viên',
	'Giảng viên',
	'Mã NV trợ giảng',
	'Trợ giảng',
	'Thời gian giảng (ngày/tháng/năm)',
];
const WIDTHS = [6, 14, 40, 44, 6, 7, 12, 26, 14, 30, 34];
const KIND_LABEL = { theory: 'LT', practice: 'TH' };

const GUIDE = [
	'Mỗi bài học là 1 khối dòng; mỗi dòng 1 phần LT (lý thuyết) hoặc TH (thực hành). Không đổi Mã bài.',
	'Cột Mục tiêu bài học chỉ để xem, nhập lại file không đổi mục tiêu. Muốn sửa: màn Bài học, hoặc file giảng viên bài học của chương trình.',
	'Giảng viên trong viện: ghi Mã NV và Họ tên — hệ thống tìm theo mã rồi đối chiếu họ tên (khác tên ⇒ dòng bị bỏ qua). Chuyên gia ngoài viện không có mã: để trống Mã NV, chỉ ghi họ tên (có thể kèm học vị "ThS.BS ...").',
	'Nhiều giảng viên cùng đứng lớp (đồng giảng chính) hoặc nhiều trợ giảng: ghi họ tên cách nhau dấu ; — Mã NV ghi cùng thứ tự với họ tên, người không có mã ghi dấu - (vd. "1329; -" ứng với "Bành Thị Hồng Vinh; ThS. Nguyễn Văn A").',
	'Thời gian giảng: "Từ ngày 27/11/2026 đến ngày 05/12/2026" hoặc 1 ngày "27/11/2026". Hệ thống gán giảng viên cho các buổi LT / TH ĐÃ XẾP của bài trong khoảng đó (tab Bài học & lịch học) — không tự tạo buổi. Để trống = mọi buổi của phần đó. Cùng ngày có 2 buổi do 2 người dạy thì ghi kèm giờ bắt đầu: "25/11/2026 (07:30)".',
	'Một phần do nhiều người dạy ở các đợt khác nhau: thêm dòng LT (hoặc TH) trong cùng khối bài, mỗi dòng 1 khoảng ngày. Dòng để trống cả giảng viên lẫn trợ giảng thì giữ nguyên.',
	'Giảng viên đứng lớp; trợ giảng cùng dạy buổi đó (đồng giảng) — điểm danh vẫn 1 lần mỗi buổi.',
	'Cột Số tiết là số tiết của dòng đó: một phần chia nhiều dòng (nhiều đợt) thì số tiết đã chia theo số buổi của từng đợt. Tự thêm dòng / đổi đợt thì sửa lại số tiết các dòng cho đúng.',
	'Dưới bảng là "Tổng số tiết theo giảng viên" — TỰ TÍNH bằng công thức: gõ / sửa họ tên ở cột Giảng viên hoặc số tiết thì tổng cập nhật ngay (danh sách tự lấy từ cột Giảng viên). CHỈ GIẢNG VIÊN CHÍNH được tính tiết: trợ giảng ghi để biết người cùng dạy, KHÔNG được tính tiết. Dòng có nhiều giảng viên chính (cách nhau dấu ;) thì khối tổng tách từng người; số tiết của dòng tính cho mỗi người theo Cấu hình hệ thống (chia đều / mỗi người đủ tiết / chỉ người đầu) — cách đang áp dụng ghi ở tiêu đề khối.',
	'Giờ tín chỉ CME dự kiến = số tiết × hệ số quy đổi, tính như khi khóa điểm nếu dạy đủ các buổi trong bảng: theo số tiết của từng giảng viên chính ở khối tổng, trợ giảng không có giờ tín chỉ. Số ghi thật tính lúc khóa điểm theo các buổi đã dạy (và số tiết nhập ở phân công nếu có); chỉ giảng viên có tài khoản mới được ghi CME.',
	'Khi nhập lại file, hệ thống bỏ qua khối tổng và sheet ẩn TinhTiet (dùng để gom tên).',
];

const LINE_HEIGHT = 15;
/** Số dòng chữ ước tính khi ô rộng `width` tự xuống dòng. */
const estLines = (text, width) =>
	String(text ?? '')
		.split('\n')
		.reduce((n, l) => n + Math.max(1, Math.ceil(l.length / (width - 2))), 0);

/** @type {Partial<import('exceljs').Border>} */
const thin = { style: 'thin', color: { argb: 'FF000000' } };
/** @type {Partial<import('exceljs').Borders>} */
const box = { top: thin, left: thin, bottom: thin, right: thin };
const HEAD_FILL = /** @type {import('exceljs').Fill} */ ({
	type: 'pattern',
	pattern: 'solid',
	fgColor: { argb: 'FF0B7A3E' },
});
const HEAD_ROW = 6;
// Cách tính dòng nhiều giảng viên chính (courseCmeService.CO_MAIN_MODES) — ghi ở tiêu đề khối tổng
const CO_MAIN_NOTE = {
	split: 'dòng nhiều giảng viên thì chia đều số tiết cho từng người',
	full: 'dòng nhiều giảng viên thì mỗi người được đủ số tiết',
	first: 'dòng nhiều giảng viên thì chỉ người ghi đầu được tính tiết',
};

/**
 * @param {{ title: string, period: string,
 *   lessons: { code?: string|null, title: string, objectives?: string|null,
 *     rows: { kind: 'theory'|'practice', hours?: number|null, main_code?: string, main?: string,
 *       asst_codes?: string, assts?: string, time?: string }[] }[],
 *   cme?: { factor: number } | null, coMain?: 'split'|'full'|'first' }} input
 *   rows[].hours: số tiết CỦA DÒNG (phần chia nhiều đợt thì đã chia); cme: khóa thuộc loại tự
 *   cộng CME ⇒ khối tổng có cột giờ tín chỉ CME dự kiến × factor (hệ số DT_KHOAHOC)
 */
const buildTeachingPlanTemplate = ({ title, period, lessons, cme = null, coMain = 'split' }) => {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('Kế hoạch giảng dạy');
	ws.columns = WIDTHS.map((width) => ({ width }));
	const last = String.fromCharCode(64 + HEADERS.length);

	// Dòng 1–5: đầu trang bệnh viện + tên lớp (tiêu đề) + thời gian (mô tả); header ở HEAD_ROW
	addLetterhead(ws, { colCount: HEADERS.length, title, subtitle: period });
	const header = ws.getRow(HEAD_ROW);
	header.values = HEADERS;
	ws.mergeCells(`E${HEAD_ROW}:F${HEAD_ROW}`);
	header.height = 32;
	header.eachCell({ includeEmpty: true }, (cell) => {
		cell.font = { name: FONT, bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
		cell.fill = HEAD_FILL;
		cell.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
		cell.border = box;
	});
	// Mã NV để dạng chữ (giữ số 0 đầu); mã NV tô xám nhạt cho dễ phân biệt cột
	for (const col of [7, 9]) ws.getColumn(col).numFmt = '@';

	let r = HEAD_ROW + 1;
	lessons.forEach((lesson, i) => {
		const first = r;
		for (const x of lesson.rows) {
			const row = ws.getRow(r);
			row.values = [
				i + 1,
				lesson.code || '',
				lesson.title,
				lesson.objectives || '',
				KIND_LABEL[x.kind],
				// Ô trống thật (không phải chuỗi rỗng) để công thức cộng số tiết không lỗi
				x.hours ?? null,
				x.main_code || '',
				x.main || '',
				x.asst_codes || '',
				x.assts || '',
				x.time || '',
			];
			row.eachCell({ includeEmpty: true }, (cell, col) => {
				if (col > HEADERS.length) return;
				cell.border = box;
				cell.font = { name: FONT, size: 11 };
				cell.alignment = { vertical: 'middle', wrapText: true };
			});
			r++;
		}
		const lastRow = r - 1;
		for (const col of ['A', 'B', 'C', 'D']) {
			if (lastRow > first) ws.mergeCells(`${col}${first}:${col}${lastRow}`);
			ws.getCell(`${col}${first}`).alignment = {
				vertical: 'middle',
				horizontal: col === 'C' || col === 'D' ? 'left' : 'center',
				wrapText: true,
			};
		}
		// Excel không tự giãn dòng theo ô gộp: mục tiêu dài thì chia chiều cao cho các dòng của khối
		const need = estLines(lesson.objectives, WIDTHS[3]) / lesson.rows.length;
		if (lastRow > first && need > 1)
			for (let n = first; n <= lastRow; n++) {
				const own = WIDTHS.slice(6).map((w, i) => estLines(ws.getRow(n).getCell(i + 7).value, w));
				ws.getRow(n).height = Math.min(409, Math.max(need, ...own) * LINE_HEIGHT);
			}
		ws.getCell(`B${first}`).font = { name: FONT, size: 11, color: { argb: 'FF6B7B88' } };
	});
	ws.views = [{ state: 'frozen', ySplit: HEAD_ROW }];
	applyPrintSetup(ws, { headRow: HEAD_ROW, colCount: HEADERS.length, orientation: 'landscape' });

	const guide = wb.addWorksheet('Hướng dẫn');
	guide.getColumn(1).width = 120;
	guide.addRow(['Cách điền kế hoạch giảng dạy']).font = { bold: true, size: 13 };
	for (const line of GUIDE) {
		const row = guide.addRow([`• ${line}`]);
		row.alignment = { wrapText: true, vertical: 'top' };
	}

	addLecturerTotals(wb, ws, {
		firstRow: HEAD_ROW + 1,
		cols: { hours: 'F', main: 'H' },
		lastCol: last,
		block: { name: ['B', 'D'], hours: ['E', 'F'], credits: 'G' },
		cme: cme ? { factor: cme.factor } : null,
		coMain,
		creditLabel: 'Giờ tín chỉ CME dự kiến',
		note: cme
			? `chỉ tính giảng viên chính (trợ giảng không tính tiết), ${CO_MAIN_NOTE[coMain]} — tự tính theo bảng trên: gõ / sửa tên ở cột Giảng viên hoặc số tiết thì tổng cập nhật ngay. Giờ tín chỉ CME dự kiến = tổng số tiết × ${String(cme.factor).replace('.', ',')} (Thông tư 32/2023/TT-BYT) — xem sheet "Hướng dẫn".`
			: `chỉ tính giảng viên chính (trợ giảng không tính tiết), ${CO_MAIN_NOTE[coMain]} — tự tính theo bảng trên: gõ / sửa tên ở cột Giảng viên hoặc số tiết thì tổng cập nhật ngay. Khóa này không thuộc loại tự cộng CME cho giảng viên nên không có giờ tín chỉ.`,
	});
	return wb;
};

module.exports = { buildTeachingPlanTemplate };
