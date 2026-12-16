/**
 * seminarCmeExcel.js — danh sách người đã có số CME, tách 2 sheet:
 *   "CME nội viện"   : xếp theo khoa/phòng (rồi theo số CME);
 *   "CME ngoại viện" : xếp theo đơn vị công tác — bệnh viện / viện (rồi theo số CME).
 * Dùng cho file xuất của 1 hội nghị (seminarDetailExcelService, part 'cme') và sổ cấp CME
 * theo năm (seminarStatsService.cmeRegisterWorkbook, có thêm cột "Hội nghị").
 */
const { lazyRequire } = require('../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const xl = require('../../utils/excelTemplate');
const { cmeRegister } = require('./seminarStatsService');
const { fmtDateUTC: fmtDate } = require('../../utils/vnDate');

const PARTICIPATION_LABELS = {
	attendee: 'Đại biểu',
	speaker: 'Báo cáo viên',
	chair: 'Chủ tọa',
	organizer: 'Ban tổ chức',
	trainee: 'Học viên',
};
const GENDER_LABELS = { male: 'Nam', female: 'Nữ', other: 'Khác' };
const CME_STATUS_LABELS = {
	none: 'Chưa cấp',
	pending: 'Chờ cấp',
	issued: 'Đã cấp',
	signed: 'Đã ký nhận',
};

const collator = new Intl.Collator('vi', { sensitivity: 'base', numeric: true });
const text = (v) => String(v ?? '').trim();
/** Nhóm trống xuống cuối, rồi theo tên nhóm (tiếng Việt), rồi theo số CME. */
const byGroupThenSeq = (groupOf) => (a, b) => {
	const ga = groupOf(a);
	const gb = groupOf(b);
	if (!ga !== !gb) return ga ? -1 : 1;
	return (
		collator.compare(ga, gb) ||
		(a.cme_year ?? 0) - (b.cme_year ?? 0) ||
		(a.cme_seq ?? 0) - (b.cme_seq ?? 0)
	);
};

/**
 * Dòng người tham dự (seminar_participants + tài khoản) cần các trường: source, cme_year,
 * cme_seq, cme_certificate_no, title_prefix, full_name, dob, dob_text, gender, organization,
 * department_raw, user_department_name, staff_number, user_dob, user_staff_number, participation_type,
 * cme_credits, cme_issued_date, cme_status, notes; seminar_title khi withSeminar.
 */
const departmentOf = (p) => text(p.user_department_name) || text(p.department_raw);
const organizationOf = (p) => text(p.organization);

/**
 * Thêm 2 sheet CME nội viện / ngoại viện vào wb. Chỉ lấy người đã có số CME.
 * @param {any} wb ExcelJS.Workbook
 * @param {any[]} rows
 * @param {{ subtitle?: string, withSeminar?: boolean, titleSuffix?: string }} [opts]
 */
const addCmeSplitSheets = (
	wb,
	rows,
	{ subtitle = '', withSeminar = false, titleSuffix = '' } = {},
) => {
	const numbered = (rows || []).filter((p) => p.cme_seq != null);
	const internal = numbered
		.filter((p) => p.source === 'internal')
		.sort(byGroupThenSeq(departmentOf));
	const external = numbered
		.filter((p) => p.source !== 'internal')
		.sort(byGroupThenSeq(organizationOf));

	const sheet = (list, internalSheet) => {
		const columns = [
			{ key: 'stt', header: 'STT', width: 5 },
			{ key: 'cme_no', header: 'SQĐ CME', width: 11 },
			{ key: 'title_prefix', header: 'Ông/Bà', width: 8 },
			{ key: 'full_name', header: 'Họ và tên', width: 26 },
			{ key: 'dob', header: 'Ngày sinh', width: 12 },
			{ key: 'gender', header: 'Giới tính', width: 9 },
			...(internalSheet
				? [
						{ key: 'staff_number', header: 'MNV', width: 8 },
						{ key: 'department', header: 'Khoa/phòng', width: 26 },
					]
				: [
						{ key: 'organization', header: 'Đơn vị công tác', width: 30 },
						{ key: 'department', header: 'Khoa/phòng', width: 18 },
					]),
			{ key: 'participation_type', header: 'Vai trò', width: 14 },
			...(withSeminar ? [{ key: 'seminar_title', header: 'Hội nghị / tập huấn', width: 36 }] : []),
			{ key: 'cme_credits', header: 'Số tín chỉ', width: 9 },
			{ key: 'cme_issued_date', header: 'Ngày cấp', width: 12 },
			{ key: 'cme_status', header: 'Trạng thái', width: 12 },
			{ key: 'notes', header: 'Ghi chú', width: 22 },
		];
		const label = internalSheet ? 'nội viện' : 'ngoại viện';
		const ws = xl.buildSheet(wb, {
			sheetName: internalSheet ? 'CME nội viện' : 'CME ngoại viện',
			title: `DANH SÁCH CẤP CME ${label.toUpperCase()}${titleSuffix}`,
			subtitle: [subtitle, `${list.length} người`].filter(Boolean).join(' · '),
			columns,
		});
		list.forEach((p, i) => {
			ws.addRow({
				stt: i + 1,
				cme_no: p.cme_certificate_no
					? `${p.cme_certificate_no}${p.cme_year ? `/${p.cme_year}` : ''}`
					: '',
				title_prefix: p.title_prefix ?? '',
				full_name: p.full_name ?? '',
				// Nội viện thường không tự khai ngày sinh ⇒ lấy từ tài khoản (như sổ cấp CME)
				dob: (p.dob ?? p.user_dob) ? fmtDate(p.dob ?? p.user_dob) : (p.dob_text ?? ''),
				gender: GENDER_LABELS[p.gender] ?? p.gender ?? '',
				staff_number: p.staff_number ?? p.user_staff_number ?? '',
				organization: organizationOf(p),
				department: departmentOf(p),
				participation_type: PARTICIPATION_LABELS[p.participation_type] ?? '',
				seminar_title: p.seminar_title ?? '',
				cme_credits: p.cme_credits == null ? '' : Number(p.cme_credits),
				cme_issued_date: p.cme_issued_date ? fmtDate(p.cme_issued_date) : '',
				cme_status: CME_STATUS_LABELS[p.cme_status] ?? '',
				notes: p.notes ?? '',
			});
		});
		xl.styleBody(ws);
		ws.autoFilter = {
			from: { row: ws.headRow, column: 1 },
			to: { row: ws.headRow, column: columns.length },
		};
		return ws;
	};

	sheet(internal, true);
	sheet(external, false);
	return { internal: internal.length, external: external.length };
};

/** File Excel sổ cấp CME một năm (cùng ô tìm kiếm với trang Sổ cấp CME). */
const registerWorkbook = async ({ year = undefined, search = undefined } = {}) => {
	const reg = await cmeRegister({ year, search, limit: 0 });
	const wb = new ExcelJS.Workbook();
	wb.creator = 'RMS Hospital';
	wb.created = new Date();
	const counts = addCmeSplitSheets(wb, reg.entries, {
		withSeminar: true,
		titleSuffix: ` NĂM ${reg.year}`,
		subtitle: [`Số cuối đã cấp: ${reg.last_seq}`, search && `Lọc: "${search}"`]
			.filter(Boolean)
			.join(' · '),
	});
	return { wb, year: reg.year, ...counts };
};

module.exports = {
	addCmeSplitSheets,
	registerWorkbook,
	PARTICIPATION_LABELS,
	GENDER_LABELS,
	CME_STATUS_LABELS,
	_test: { byGroupThenSeq, departmentOf },
};
