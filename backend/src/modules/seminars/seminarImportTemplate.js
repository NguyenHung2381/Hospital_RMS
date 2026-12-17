/**
 * seminarImportTemplate.js — File mẫu nhập danh sách người tham dự hội thảo
 * (seminarImportService.importExcel). Tách riêng cho file nhập gọn dưới 500 dòng.
 */
const { lazyRequire } = require('../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const xl = require('../../utils/excelTemplate');

// ─── File mẫu ───────────────────────────────────────────────────────────────
// Tiêu đề cột khớp COLUMN_MATCHERS trong seminarImportService → tải mẫu, điền, nhập lại được ngay.
const TEMPLATE_COLUMNS = [
	{ key: 'stt', header: 'STT', width: 5 },
	{ key: 'staff_number', header: 'MNV', width: 8 },
	{ key: 'title_prefix', header: 'Ông/Bà', width: 8 },
	{ key: 'full_name', header: 'Họ và tên', width: 26 },
	{ key: 'dob', header: 'Ngày sinh', width: 12 },
	{ key: 'gender', header: 'Giới tính', width: 9 },
	{ key: 'organization', header: 'Đơn vị công tác', width: 26 },
	{ key: 'department_raw', header: 'Khoa/phòng', width: 18 },
	{ key: 'qualification_raw', header: 'TĐCM', width: 10 },
	{ key: 'participation_type', header: 'Vai trò', width: 14 },
	{ key: 'source', header: 'Nguồn', width: 11 },
	{ key: 'is_foreign', header: 'Quốc tịch', width: 11 },
	{ key: 'cme_credits', header: 'Số tín chỉ', width: 9 },
	{ key: 'notes', header: 'Ghi chú', width: 22 },
];

const templateWorkbook = () => {
	const wb = new ExcelJS.Workbook();
	const ws = xl.buildSheet(wb, {
		sheetName: 'Người tham dự',
		title: 'MẪU NHẬP DANH SÁCH NGƯỜI THAM DỰ HỘI THẢO / HỘI NGHỊ',
		subtitle:
			'Nội viện: CHỈ CẦN ghi MNV (họ tên, ngày sinh, giới tính, khoa tự lấy theo tài khoản cán bộ; nguồn tự là Nội viện). Ngoại viện: bắt buộc Họ và tên, Nguồn = Ngoại viện. Số tín chỉ để trống lấy mặc định theo vai trò khi nhập; nhập xong có thể cấp số CME luôn. Xóa 2 dòng ví dụ trước khi nhập.',
		columns: TEMPLATE_COLUMNS,
	});
	const note = 'Dòng ví dụ — xóa trước khi nhập';
	const examples = [
		// Nội viện: chỉ MNV (vai trò / tín chỉ tùy chọn)
		ws.addRow({
			stt: 1,
			staff_number: 1234,
			participation_type: 'Báo cáo viên',
			cme_credits: 6,
			notes: `${note} (nội viện chỉ cần MNV)`,
		}),
		ws.addRow({
			stt: 2,
			title_prefix: 'Bà',
			full_name: 'Trần Thị B',
			dob: '1990',
			gender: 'Nữ',
			organization: 'Bệnh viện Đa khoa tỉnh X',
			qualification_raw: 'ThS',
			participation_type: 'Đại biểu',
			source: 'Ngoại viện',
			notes: note,
		}),
	];
	xl.styleBody(ws);
	examples.forEach((row) =>
		row.eachCell(
			(cell) => (cell.font = { ...cell.font, italic: true, color: { argb: 'FF6B7280' } }),
		),
	);
	xl.addDropdowns(ws, TEMPLATE_COLUMNS, {
		title_prefix: ['Ông', 'Bà'],
		gender: ['Nam', 'Nữ'],
		participation_type: ['Đại biểu', 'Báo cáo viên', 'Chủ tọa', 'Ban tổ chức', 'Học viên'],
		source: ['Nội viện', 'Ngoại viện'],
	});
	return wb;
};

module.exports = { templateWorkbook };
