// Bảng màu, nhãn, quốc hiệu + tiêu đề dùng chung cho các sheet báo cáo đề tài (topicReportWorkbook.js).
const { addLetterhead } = require('../../../utils/excelLetterhead');

// ── Palette ──────────────────────────────────────────────────────────────────
const C = {
	hdrDark: 'FF1B2A4A',
	hdrBlue: 'FF1F4E79',
	accent: 'FF4472C4',
	subBlue: 'FF2E75B6',
	rowA: 'FFEBF3FB',
	rowB: 'FFF7FBFF',
	totalBg: 'FFD9E1F2',
	totalTxt: 'FF1F3864',
	colHdr: 'FFD9E1F2',
	statBg: 'FFEFF8FF',
	white: 'FFFFFFFF',
	green: 'FFE2EFDA',
	greenTxt: 'FF375623',
	red: 'FFFCE4D6',
	redTxt: 'FFC00000',
	amber: 'FFFFF3CD',
	amberTxt: 'FF856404',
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
const ROLE_LABELS = {
	leader: 'Chủ nhiệm',
	secretary: 'Thư ký',
	member: 'Thành viên',
};

// ── Style helpers ─────────────────────────────────────────────────────────────
function fmtDate(iso) {
	if (!iso) return '';
	const d = new Date(iso);
	if (isNaN(d.getTime())) return '';
	return d.toLocaleDateString('vi-VN', {
		timeZone: 'Asia/Ho_Chi_Minh',
		day: '2-digit',
		month: '2-digit',
		year: 'numeric',
	});
}

// ── Đầu trang (dòng 1–5) ──────────────────────────────────────────────────────
// Logo + đơn vị + quốc hiệu (dòng 1–3, có số văn bản / ngày ở dòng 3), tiêu đề dòng 4,
// mô tả dòng 5; dòng 6–7 để trống → bảng/section bắt đầu từ dòng 8 như trước.
// Độ rộng cột khai ở đây (trước khi vẽ) để excelLetterhead tính vùng gộp ô.
function writeLetterhead(ws, { refNumber, refDate, title, subtitle, widths }) {
	widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
	addLetterhead(ws, {
		colCount: widths.length,
		title,
		subtitle,
		refLeft: refNumber ? `Số: ${refNumber}/TB-BV` : undefined,
		refRight: refDate ? `Nghệ An, ngày ${refDate}` : undefined,
	});
	ws.getRow(6).height = 4;
	ws.getRow(7).height = 6;
}

module.exports = {
	C,
	STATUS_LABELS,
	STATUS_ORDER,
	ROLE_LABELS,
	fmtDate,
	writeLetterhead,
};
