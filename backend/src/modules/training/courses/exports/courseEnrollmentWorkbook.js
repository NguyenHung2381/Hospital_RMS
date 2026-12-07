// courseEnrollmentWorkbook.js — dựng workbook cho POST /api/v1/courses/:id/enrollments/export-excel.
// Hàm thuần (không đụng CSDL): nhận dữ liệu đã đọc sẵn, trả về workbook exceljs.
const { lazyRequire } = require('../../../../utils/lazyRequire');
/** @type {typeof import('exceljs')} */
const ExcelJS = lazyRequire('exceljs');
const xl = require('../../../../utils/excelTemplate');

const UNASSIGNED_SHEET = 'Chưa xếp chương trình';

const STATUS_LABEL = {
	pending: 'Chờ duyệt',
	approved: 'Đã duyệt',
	rejected: 'Từ chối',
	waitlisted: 'Danh sách chờ',
};
const STATUSES = Object.keys(STATUS_LABEL);

// Ngày DATE / timestamp đọc ra từ PG là Date mà phần UTC chính là ngày giờ VN (xem backend/README.md
// mục "Giờ") ⇒ đọc bằng getter UTC, KHÔNG cộng thêm múi giờ nữa kẻo lệch ngày.
const pad2 = (n) => String(n).padStart(2, '0');
const fmtDate = (d) => {
	if (!d) return '';
	const dt = d instanceof Date ? d : new Date(d);
	if (isNaN(dt.getTime())) return '';
	return `${pad2(dt.getUTCDate())}/${pad2(dt.getUTCMonth() + 1)}/${dt.getUTCFullYear()}`;
};

const GENDER_LABEL = { male: 'Nam', female: 'Nữ', other: 'Khác' };

// Slug không dấu, chữ thường, dùng cho tên file.
const slugify = (s) =>
	String(s ?? '')
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/đ/g, 'd')
		.replace(/Đ/g, 'D')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '');

const fileNameOf = (courseName) => `danh-sach-hoc-vien-${slugify(courseName) || 'khoa-hoc'}.xlsx`;

// Tên Việt: "tên" là từ cuối của họ tên.
const givenName = (fullName) => {
	const parts = String(fullName ?? '')
		.trim()
		.split(/\s+/);
	return parts[parts.length - 1] || '';
};
const cmpVi = (a, b) => String(a ?? '').localeCompare(String(b ?? ''), 'vi');
const compareByName = (a, b) =>
	cmpVi(givenName(a.full_name), givenName(b.full_name)) || cmpVi(a.full_name, b.full_name);
// Không đổi mảng gốc.
const sortByName = (rows) => [...rows].sort(compareByName);

// Tên sheet Excel: ≤ 31 ký tự, bỏ ký tự cấm [ ] : * ? / \, không trùng (không phân biệt hoa-thường).
const safeSheetName = (raw, used) => {
	let base =
		String(raw ?? '')
			.replace(/[[\]:*?/\\]/g, ' ')
			.replace(/\s+/g, ' ')
			.trim()
			.replace(/^'+|'+$/g, '') || 'Sheet';
	base = base.slice(0, 31).trim();
	let name = base;
	for (let n = 2; used.has(name.toLowerCase()); n++) {
		const suffix = ` (${n})`;
		name = base.slice(0, 31 - suffix.length).trim() + suffix;
	}
	used.add(name.toLowerCase());
	return name;
};

// Hiển thị chương trình bằng TÊN (cột, phụ đề, tên sheet); chỉ rơi về mã khi thiếu tên.
const programLabel = (p) => p.name || p.code || '';

// Trường tùy chỉnh của form đăng ký → chữ trong ô (chọn nhiều ⇒ nối "; ", theo nhãn lựa chọn)
const customText = (field, raw) => {
	if (raw === null || raw === undefined || raw === '') return '';
	const label = (v) =>
		field.options?.find((o) => String(o.value) === String(v))?.label ?? String(v);
	if (Array.isArray(raw)) return raw.map(label).join('; ');
	if (field.type === 'checkbox') return raw === true || raw === 'true' ? 'Có' : '';
	if (field.type === 'select') return label(raw);
	if (field.type === 'date' && /^\d{4}-\d{2}-\d{2}/.test(String(raw)))
		return String(raw).slice(0, 10).split('-').reverse().join('/');
	return String(raw);
};
const customKey = (field) => `cf:${field.key}`;
const regKey = (field) => `rf:${field.key}`;

const buildColumns = ({
	includeProgram,
	includeNationalId,
	includeClass,
	contentHeader = 'Nội dung đăng ký',
	customFields = [],
	regFields = [],
}) => {
	const cols = [
		{ key: 'stt', header: 'STT', width: 6 },
		{ key: 'trainee_id', header: 'Mã học viên', width: 14 },
		{ key: 'full_name', header: 'Họ và tên', width: 28 },
		{ key: 'dob', header: 'Ngày sinh', width: 13 },
		{ key: 'gender', header: 'Giới tính', width: 10 },
	];
	if (includeNationalId) cols.push({ key: 'national_id', header: 'Số CCCD', width: 16 });
	cols.push(
		{ key: 'phone', header: 'Điện thoại', width: 15 },
		{ key: 'email', header: 'Email', width: 28 },
		{ key: 'address', header: 'Địa chỉ', width: 36 },
		{ key: 'workplace', header: 'Đơn vị công tác / Khoa', width: 32 },
		{ key: 'qualification', header: 'Trình độ', width: 20 },
	);
	// Trường có sẵn của form đăng ký mà người đăng ký đã khai (trường TN, năm TN, văn bằng…)
	for (const f of regFields)
		cols.push({ key: regKey(f), header: String(f.label ?? f.key).slice(0, 80), width: 22 });
	cols.push({ key: 'audience', header: 'Đối tượng', width: 12 });
	// Mọi nội dung (chương trình) học viên đã đăng ký trong khóa — 1 dòng / học viên, không lặp dòng
	cols.push({ key: 'contents', header: contentHeader, width: 44 });
	if (includeProgram) cols.push({ key: 'program', header: 'Chương trình', width: 34 });
	// Chương trình mở thêm lớp (class_no 1, 2…) — khóa chỉ 1 lớp / chương trình thì không có cột
	if (includeClass) cols.push({ key: 'class_no', header: 'Lớp', width: 8 });
	for (const f of customFields)
		cols.push({ key: customKey(f), header: String(f.label ?? f.key).slice(0, 80), width: 26 });
	cols.push(
		{ key: 'status', header: 'Trạng thái', width: 14 },
		{ key: 'registered_at', header: 'Ngày đăng ký', width: 14 },
		{ key: 'study_start', header: 'Bắt đầu học', width: 14 },
		{ key: 'study_end', header: 'Kết thúc học', width: 14 },
		// Tên đăng nhập (accountOf): nội viện = tài khoản nhân viên, ngoại viện = số CCCD. Mật khẩu
		// chỉ lưu dạng băm nên không xuất được — mật khẩu tạm chỉ hiện 1 lần lúc cấp / đặt lại.
		{ key: 'account_username', header: 'Tài khoản', width: 16 },
	);
	return cols;
};

// Lớp trước (chưa xếp lớp đứng cuối), rồi theo tên.
const classRank = (r) => (r.class_no != null ? Number(r.class_no) : Number.MAX_SAFE_INTEGER);
const sortByClassThenName = (rows) =>
	[...rows].sort((a, b) => classRank(a) - classRank(b) || compareByName(a, b));

// Nội viện: tên khoa (rơi về workplace nếu thiếu); ngoại viện: workplace.
const workplaceOf = (r) =>
	r.is_internal ? r.department_name || r.workplace || '' : r.workplace || '';

// Tên đăng nhập: nội viện = tài khoản nhân viên trong hệ thống (account_username đọc sẵn).
// Ngoại viện = tài khoản học viên đã cấp; chưa cấp thì số CCCD — tên đăng nhập khi được cấp
// (traineeAccountService). Số CCCD chỉ ghi khi người xuất được xem CCCD (như cột Số CCCD).
const accountOf = (r, includeNationalId) => {
	if (r.account_username) return String(r.account_username);
	if (r.is_internal || !includeNationalId) return '';
	return String(r.national_id ?? '').replace(/\s+/g, '');
};

// Địa chỉ liên hệ; không có thì địa chỉ thường trú
const addressOf = (r) => r.address || r.permanent_address || '';

/** "Siêu âm cơ bản (Lớp 2)" [+ " — Chờ duyệt" khi file có nhiều trạng thái]. */
const contentLabel = (x, { includeClass, withStatus }) => {
	const name = x.program_id
		? programLabel({ code: x.program_code, name: x.program_name })
		: 'Chưa xếp chương trình';
	const cls = includeClass && x.class_no != null ? ` (Lớp ${x.class_no})` : '';
	const st = withStatus ? ` — ${STATUS_LABEL[x.status] ?? x.status}` : '';
	return `${name}${cls}${st}`;
};
const contentsOf = (r, opts) =>
	(r.registered?.length ? r.registered : [r]).map((x) => contentLabel(x, opts)).join('; ');

// Giá trị khác nhau của các ghi danh gộp vào 1 dòng ⇒ nối "; " (bỏ trùng, bỏ trống)
const joinUnique = (values) => [...new Set(values.filter((v) => v !== '' && v != null))].join('; ');

/**
 * Chế độ toàn khóa: gộp các ghi danh của CÙNG 1 học viên (đăng ký nhiều chương trình) thành 1 dòng
 * — trước đây mỗi ghi danh 1 dòng nên học viên bị lặp. Giữ thứ tự dòng đầu tiên của người đó.
 */
const groupByTrainee = (rows) => {
	const groups = new Map();
	for (const r of rows) {
		// Không có mã học viên (dữ liệu lạ) ⇒ không gộp với ai
		const k = r.trainee_id ?? r.id ?? Symbol('row');
		if (!groups.has(k)) groups.set(k, []);
		groups.get(k).push(r);
	}
	return [...groups.values()];
};

// presorted: rows đã được sắp (chế độ toàn khóa sắp theo chương trình trước) ⇒ không sắp lại theo tên.
// Mỗi phần tử của rows là 1 ghi danh, hoặc mảng ghi danh của cùng 1 học viên (chế độ toàn khóa).
const addTraineeRows = (
	ws,
	rows,
	{
		includeProgram,
		includeNationalId,
		includeClass,
		withStatus = false,
		customFields = [],
		regFields = [],
	},
	presorted = false,
) => {
	const items = presorted ? rows : sortByClassThenName(rows);
	items.forEach((item, i) => {
		const group = Array.isArray(item) ? item : [item];
		const r = group[0];
		const many = (fn) => joinUnique(group.map(fn));
		const row = {
			stt: i + 1,
			trainee_id: r.trainee_id ?? '',
			address: addressOf(r),
			contents: contentsOf(r, { includeClass, withStatus }),
			full_name: r.full_name ?? '',
			dob: fmtDate(r.dob),
			gender: GENDER_LABEL[r.gender] ?? '',
			phone: r.phone ?? '',
			email: r.email ?? '',
			workplace: workplaceOf(r),
			qualification: r.qualification ?? '',
			audience: r.is_internal ? 'Nội viện' : 'Ngoại viện',
			status: many((x) => STATUS_LABEL[x.status] ?? x.status ?? ''),
			registered_at: many((x) => fmtDate(x.registered_at)),
			study_start: many((x) => fmtDate(x.study_start)),
			study_end: many((x) => fmtDate(x.study_end)),
			account_username: accountOf(r, includeNationalId),
		};
		if (includeClass) row.class_no = many((x) => (x.class_no != null ? `Lớp ${x.class_no}` : ''));
		// Chuỗi để Excel không cắt số 0 đầu của CCCD / điện thoại
		if (includeNationalId) row.national_id = r.national_id ? String(r.national_id) : '';
		if (includeProgram)
			row.program = many((x) =>
				x.program_id ? programLabel({ code: x.program_code, name: x.program_name }) : '',
			);
		for (const f of regFields) row[regKey(f)] = many((x) => x.reg?.[f.key] ?? '');
		for (const f of customFields) row[customKey(f)] = many((x) => customText(f, x.custom?.[f.key]));
		ws.addRow(row);
	});
	xl.styleBody(ws);
};

const timeRange = (course) => {
	const from = fmtDate(course.start_date);
	const to = fmtDate(course.end_date);
	if (from && to) return `${from} – ${to}`;
	return from || to || '';
};

/**
 * data: {
 *   mode: 'course' | 'program',
 *   course: { name, start_date, end_date },
 *   programs: [{ id, code, name }]  — thứ tự chương trình cần có sheet (chế độ 'program'),
 *   rows: [{ trainee_id, full_name, dob, gender, national_id, phone, email, address, permanent_address,
 *            workplace, department_name, qualification, is_internal, program_id, program_code,
 *            program_name, status, registered_at, study_start, study_end, account_username,
 *            registered: [{ program_id, program_code, program_name, class_no, status }],
 *            reg: { [key]: string }, custom: { [key]: value } }],  — thời gian học, nội dung đăng ký tính sẵn ở enrollmentExportService
 *   regFields: [{ key, label, sensitive }] — trường có sẵn của form đăng ký có giá trị (row.reg[key] = chữ),
 *   customFields: [{ key, label, type, options }] — trường tùy chỉnh của form đăng ký có giá trị,
 *   includeNationalId: boolean,
 * }
 */
const buildCourseEnrollmentWorkbook = (data) => {
	const {
		mode = 'course',
		course = {},
		rows = [],
		includeNationalId = false,
		customFields = [],
	} = data;
	// Ngày cấp / nơi cấp CCCD, dân tộc: cùng quyền với cột CCCD
	const regFields = (data.regFields ?? []).filter((f) => includeNationalId || !f.sensitive);
	const wb = new ExcelJS.Workbook();
	const includeClass = rows.some((r) => r.class_no != null);
	// File gồm nhiều trạng thái (chờ duyệt + đã duyệt…) ⇒ ghi trạng thái cạnh từng nội dung
	const withStatus = new Set(rows.map((r) => r.status)).size > 1;

	if (mode !== 'program') {
		// Cột "Chương trình" thay bằng "Nội dung đăng ký" (1 dòng / học viên, đủ mọi nội dung)
		const opts = {
			includeProgram: false,
			includeNationalId,
			includeClass,
			withStatus,
			customFields,
			regFields,
		};
		const columns = buildColumns(opts);
		// Thứ tự chương trình: theo danh sách programs của khóa, chương trình lạ + chưa xếp đứng cuối
		const order = new Map((data.programs ?? []).map((p, i) => [p.id, i]));
		const rank = (r) => (r.program_id ? (order.get(r.program_id) ?? order.size) : order.size + 1);
		const ordered = [...rows].sort(
			(a, b) =>
				rank(a) - rank(b) ||
				cmpVi(a.program_name, b.program_name) ||
				classRank(a) - classRank(b) ||
				compareByName(a, b),
		);
		const groups = groupByTrainee(ordered);
		const ws = xl.buildSheet(wb, {
			sheetName: 'Danh sách học viên',
			title: 'DANH SÁCH HỌC VIÊN',
			subtitle: [
				course.name,
				timeRange(course),
				`${groups.length} học viên`,
				groups.length !== rows.length ? `${rows.length} lượt đăng ký` : '',
			]
				.filter(Boolean)
				.join(' · '),
			columns,
		});
		addTraineeRows(ws, groups, opts, true);
		return wb;
	}

	const opts = {
		includeProgram: false,
		includeNationalId,
		includeClass,
		withStatus,
		customFields,
		regFields,
		contentHeader: 'Nội dung đăng ký (cả khóa)',
	};
	const columns = buildColumns(opts);
	const used = new Set();
	const byProgram = new Map();
	const unassigned = [];
	for (const r of rows) {
		if (!r.program_id) {
			unassigned.push(r);
			continue;
		}
		if (!byProgram.has(r.program_id)) byProgram.set(r.program_id, []);
		byProgram.get(r.program_id).push(r);
	}
	const sheets = [];
	const seen = new Set();
	const addProgram = (p) => {
		if (seen.has(p.id)) return;
		seen.add(p.id);
		sheets.push({
			name: programLabel(p),
			full: programLabel(p),
			rows: byProgram.get(p.id) ?? [],
		});
	};
	(data.programs ?? []).forEach(addProgram);
	// Học viên thuộc chương trình không nằm trong danh sách (đã gỡ khỏi khóa) vẫn có sheet
	for (const [pid, list] of byProgram)
		addProgram({ id: pid, code: list[0].program_code, name: list[0].program_name });
	if (unassigned.length)
		sheets.push({
			name: UNASSIGNED_SHEET,
			full: 'Học viên chưa xếp chương trình',
			rows: unassigned,
		});

	if (!sheets.length) sheets.push({ name: 'Danh sách học viên', full: '', rows: [] });
	for (const s of sheets) {
		const ws = xl.buildSheet(wb, {
			sheetName: safeSheetName(s.name, used),
			title: 'DANH SÁCH HỌC VIÊN',
			subtitle: [course.name, s.full, `${s.rows.length} học viên`].filter(Boolean).join(' · '),
			columns,
		});
		addTraineeRows(ws, s.rows, opts);
	}
	return wb;
};

module.exports = {
	buildCourseEnrollmentWorkbook,
	customText,
	STATUSES,
	UNASSIGNED_SHEET,
	fmtDate,
	fileNameOf,
	sortByName,
	safeSheetName,
};
