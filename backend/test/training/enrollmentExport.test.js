// Xuất danh sách học viên của khóa ra Excel:
//   - dựng workbook: chế độ toàn khóa (1 sheet, cột Chương trình) / theo chương trình (mỗi chương trình 1 sheet);
//   - cột CCCD chỉ có khi includeNationalId; ngày không lệch (DATE / timestamp đọc bằng getter UTC);
//   - sắp theo tên (từ cuối) kiểu tiếng Việt; tên sheet ≤ 31 ký tự, bỏ ký tự cấm, không trùng;
//   - chuẩn hóa tùy chọn + lọc trạng thái / chương trình (CSDL giả cho phần đọc dữ liệu).
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { install } = require('../auth/fakeDb');
const {
	buildCourseEnrollmentWorkbook,
	fileNameOf,
	safeSheetName,
	compareByName,
	fmtDate,
	UNASSIGNED_SHEET,
} = require('../../src/modules/training/courses/exports/courseEnrollmentWorkbook');

// CSDL giả phải cài TRƯỚC khi nạp service (service destructure getPool lúc nạp module)
const world = { programs: [], rows: [] };
install(async (text) => {
	// Câu đọc học viên có subquery course_programs (số lớp) ⇒ xét course_enrollments trước
	if (/FROM course_enrollments e/.test(text)) return world.rows;
	if (/FROM course_programs cp/.test(text)) return world.programs;
	return [];
});
const svc = require('../../src/modules/training/courses/enrollmentExportService');

// Mặc định mỗi họ tên là 1 học viên khác nhau (trainee_id theo họ tên)
const row = (over) => ({
	trainee_id: `HV-${over.full_name ?? 'Nguyễn Văn An'}`,
	full_name: 'Nguyễn Văn An',
	dob: new Date(Date.UTC(1990, 4, 7)),
	gender: 'male',
	national_id: '012345678901',
	phone: '0912345678',
	email: 'an@example.com',
	workplace: 'BV Đa khoa X',
	department_name: null,
	qualification: 'Bác sĩ',
	is_internal: false,
	program_id: 'P1',
	program_code: 'ĐTLT-1',
	program_name: 'Chương trình 1',
	status: 'approved',
	// timestamp lưu giờ VN, đọc ra như UTC: 23:30 vẫn phải là ngày 20
	registered_at: new Date(Date.UTC(2026, 10, 20, 23, 30)),
	study_start: new Date(Date.UTC(2026, 11, 1)),
	study_end: new Date(Date.UTC(2026, 11, 15)),
	...over,
});

const course = {
	name: 'Khóa Tim mạch 01',
	start_date: new Date(Date.UTC(2026, 11, 1)),
	end_date: new Date(Date.UTC(2026, 11, 31)),
};
const programs = [
	{ id: 'P1', code: 'ĐTLT-1', name: 'Chương trình 1' },
	{ id: 'P2', code: null, name: 'Chương trình hai không mã' },
];

const reload = async (wb) => {
	const out = new ExcelJS.Workbook();
	await out.xlsx.load(await wb.xlsx.writeBuffer());
	return out;
};
// Dòng 1–3 là đầu trang bệnh viện (logo, đơn vị, quốc hiệu) ⇒ dòng bảng trong test (1 tiêu đề,
// 2 mô tả, 3 header, 4… dữ liệu) nằm lùi xuống LETTERHEAD dòng trong file.
const LETTERHEAD = 3;
const headers = (ws) => ws.getRow(LETTERHEAD + 3).values.slice(1);
const cell = (ws, r, c) => ws.getRow(LETTERHEAD + r).getCell(c).value;
// Cột theo tên header (1-based) — không phụ thuộc vị trí khi thêm cột
const colOf = (ws, name) => {
	const i = headers(ws).indexOf(name);
	assert.ok(i >= 0, `thiếu cột "${name}"`);
	return i + 1;
};
const val = (ws, r, name) => cell(ws, r, colOf(ws, name));

test('fmtDate: đọc theo getter UTC, không lệch ngày', () => {
	assert.equal(fmtDate(new Date(Date.UTC(2026, 10, 20, 23, 30))), '20/11/2026');
	assert.equal(fmtDate(new Date(Date.UTC(1990, 4, 7))), '07/05/1990');
	assert.equal(fmtDate(null), '');
});

test('compareByName: theo tên (từ cuối) rồi họ tên, tiếng Việt', () => {
	const names = [
		{ full_name: 'Trần Văn Bình' },
		{ full_name: 'Lê Thị An' },
		{ full_name: 'Nguyễn Văn Ân' },
		{ full_name: 'Phạm Thị Ba' },
		{ full_name: 'Hoàng Văn An' },
	]
		.sort(compareByName)
		.map((x) => x.full_name);
	assert.deepEqual(names, [
		'Hoàng Văn An',
		'Lê Thị An',
		'Nguyễn Văn Ân',
		'Phạm Thị Ba',
		'Trần Văn Bình',
	]);
});

test('safeSheetName: bỏ ký tự cấm, cắt 31 ký tự, không trùng', () => {
	const used = new Set();
	assert.equal(safeSheetName('A/B:C*D?[E]\\F', used), 'A B C D E F');
	const long = 'x'.repeat(40);
	const a = safeSheetName(long, used);
	const b = safeSheetName(long, used);
	assert.equal(a.length, 31);
	assert.ok(b.length <= 31 && b !== a && b.endsWith('(2)'));
	// Trùng không phân biệt hoa-thường với 'A B C D E F' ở trên
	assert.equal(safeSheetName('a b c d e f', used), 'a b c d e f (2)');
	assert.equal(safeSheetName('', used), 'Sheet');
});

test('fileNameOf: slug không dấu', () => {
	assert.equal(
		fileNameOf('Khóa Đào tạo Tim mạch 01'),
		'danh-sach-hoc-vien-khoa-dao-tao-tim-mach-01.xlsx',
	);
	assert.equal(fileNameOf('???'), 'danh-sach-hoc-vien-khoa-hoc.xlsx');
});

test('chế độ toàn khóa: 1 sheet, cột Nội dung đăng ký, sắp theo chương trình rồi theo tên', async () => {
	const wb = buildCourseEnrollmentWorkbook({
		mode: 'course',
		course,
		programs,
		includeNationalId: true,
		rows: [
			row({
				full_name: 'Trần Văn Bình',
				program_id: 'P2',
				program_code: null,
				program_name: 'Chương trình hai không mã',
			}),
			row({ full_name: 'Lê Thị Cúc', program_id: 'P1', account_username: 'LTC_0001' }),
			row({ full_name: 'Nguyễn Văn An', program_id: 'P1' }),
			row({
				full_name: 'Phạm Văn Dũng',
				program_id: null,
				program_code: null,
				program_name: null,
				study_start: null,
				study_end: null,
			}),
		],
	});
	const out = await reload(wb);
	assert.deepEqual(
		out.worksheets.map((w) => w.name),
		['Danh sách học viên'],
	);
	const ws = out.worksheets[0];
	assert.equal(cell(ws, 1, 1), 'DANH SÁCH HỌC VIÊN');
	assert.equal(cell(ws, 2, 1), 'Khóa Tim mạch 01 · 01/12/2026 – 31/12/2026 · 4 học viên');
	assert.deepEqual(headers(ws), [
		'STT',
		'Mã học viên',
		'Họ và tên',
		'Ngày sinh',
		'Giới tính',
		'Số CCCD',
		'Điện thoại',
		'Email',
		'Địa chỉ',
		'Đơn vị công tác / Khoa',
		'Trình độ',
		'Đối tượng',
		'Nội dung đăng ký',
		'Trạng thái',
		'Ngày đăng ký',
		'Bắt đầu học',
		'Kết thúc học',
		'Tài khoản',
	]);
	const names = [4, 5, 6, 7].map((r) => val(ws, r, 'Họ và tên'));
	assert.deepEqual(names, ['Nguyễn Văn An', 'Lê Thị Cúc', 'Trần Văn Bình', 'Phạm Văn Dũng']);
	assert.deepEqual(
		[4, 5, 6, 7].map((r) => cell(ws, r, 1)),
		[1, 2, 3, 4],
	);
	assert.equal(val(ws, 4, 'Mã học viên'), 'HV-Nguyễn Văn An');
	assert.equal(val(ws, 4, 'Ngày sinh'), '07/05/1990');
	assert.equal(val(ws, 4, 'Giới tính'), 'Nam');
	assert.equal(val(ws, 4, 'Số CCCD'), '012345678901');
	assert.equal(val(ws, 4, 'Nội dung đăng ký'), 'Chương trình 1');
	assert.equal(val(ws, 6, 'Nội dung đăng ký'), 'Chương trình hai không mã');
	assert.equal(val(ws, 7, 'Nội dung đăng ký'), 'Chưa xếp chương trình');
	assert.equal(val(ws, 4, 'Trạng thái'), 'Đã duyệt');
	assert.equal(val(ws, 4, 'Ngày đăng ký'), '20/11/2026');
	// Thời gian học: ngày đã tính sẵn (DATE đọc bằng getter UTC), chưa có ⇒ ô trống
	assert.equal(val(ws, 4, 'Bắt đầu học'), '01/12/2026');
	assert.equal(val(ws, 4, 'Kết thúc học'), '15/12/2026');
	assert.equal(val(ws, 7, 'Bắt đầu học'), '');
	assert.equal(val(ws, 7, 'Kết thúc học'), '');
	// Tài khoản: tên đăng nhập; ngoại viện chưa cấp ⇒ số CCCD (tên đăng nhập khi được cấp)
	assert.equal(val(ws, 5, 'Tài khoản'), 'LTC_0001');
	assert.equal(val(ws, 4, 'Tài khoản'), '012345678901');
});

test('không có quyền nhạy cảm: bỏ hẳn cột Số CCCD', async () => {
	const wb = buildCourseEnrollmentWorkbook({
		mode: 'course',
		course,
		programs,
		includeNationalId: false,
		rows: [row({})],
	});
	const ws = (await reload(wb)).worksheets[0];
	assert.ok(!headers(ws).includes('Số CCCD'));
	const all = [];
	ws.eachRow((r) => r.eachCell((c) => all.push(String(c.value))));
	assert.ok(!all.includes('012345678901'));
});

test('đối tượng và đơn vị: nội viện lấy tên khoa, ngoại viện lấy workplace', async () => {
	const wb = buildCourseEnrollmentWorkbook({
		mode: 'course',
		course,
		programs,
		rows: [
			row({ full_name: 'A An', is_internal: true, department_name: 'Khoa Nội', workplace: null }),
			row({
				full_name: 'B Bình',
				is_internal: false,
				department_name: 'Khoa Lạ',
				workplace: 'BV Huyện',
			}),
		],
	});
	const ws = (await reload(wb)).worksheets[0];
	assert.equal(val(ws, 4, 'Đơn vị công tác / Khoa'), 'Khoa Nội');
	assert.equal(val(ws, 4, 'Đối tượng'), 'Nội viện');
	assert.equal(val(ws, 5, 'Đơn vị công tác / Khoa'), 'BV Huyện');
	assert.equal(val(ws, 5, 'Đối tượng'), 'Ngoại viện');
});

test('chế độ theo chương trình: mỗi chương trình 1 sheet, sheet rỗng vẫn có, chưa xếp riêng', async () => {
	const wb = buildCourseEnrollmentWorkbook({
		mode: 'program',
		course,
		programs,
		rows: [
			row({ full_name: 'Lê Thị Cúc', program_id: 'P1' }),
			row({ full_name: 'Nguyễn Văn An', program_id: 'P1' }),
			row({ full_name: 'Phạm Văn Dũng', program_id: null, program_code: null, program_name: null }),
		],
	});
	const out = await reload(wb);
	assert.deepEqual(
		out.worksheets.map((w) => w.name),
		['Chương trình 1', 'Chương trình hai không mã', UNASSIGNED_SHEET],
	);
	const p1 = out.getWorksheet('Chương trình 1');
	assert.equal(cell(p1, 2, 1), 'Khóa Tim mạch 01 · Chương trình 1 · 2 học viên');
	assert.ok(!headers(p1).includes('Chương trình'));
	assert.ok(headers(p1).includes('Nội dung đăng ký (cả khóa)'));
	assert.deepEqual(
		[4, 5].map((r) => val(p1, r, 'Họ và tên')),
		['Nguyễn Văn An', 'Lê Thị Cúc'],
	);
	const empty = out.getWorksheet('Chương trình hai không mã');
	assert.equal(empty.rowCount, LETTERHEAD + 3);
	assert.match(String(cell(empty, 2, 1)), /0 học viên$/);
	assert.equal(out.getWorksheet(UNASSIGNED_SHEET).rowCount, LETTERHEAD + 4);
});

test('chương trình mở thêm lớp: có cột Lớp, sắp theo lớp rồi theo tên; không ai có lớp ⇒ không có cột', async () => {
	const rows = [
		row({ full_name: 'Nguyễn Văn An', program_id: 'P1', class_no: 2 }),
		row({ full_name: 'Lê Thị Cúc', program_id: 'P1', class_no: 1 }),
		row({ full_name: 'Phạm Văn Dũng', program_id: 'P1', class_no: 1 }),
	];
	const out = await reload(
		buildCourseEnrollmentWorkbook({ mode: 'program', course, programs, rows }),
	);
	const p1 = out.getWorksheet('Chương trình 1');
	const col = headers(p1).indexOf('Lớp') + 1;
	assert.ok(col > 0);
	assert.deepEqual(
		[4, 5, 6].map((r) => [val(p1, r, 'Họ và tên'), cell(p1, r, col)]),
		[
			['Lê Thị Cúc', 'Lớp 1'],
			['Phạm Văn Dũng', 'Lớp 1'],
			['Nguyễn Văn An', 'Lớp 2'],
		],
	);
	const plain = await reload(
		buildCourseEnrollmentWorkbook({ course, programs, rows: [row({ program_id: 'P1' })] }),
	);
	assert.ok(!headers(plain.worksheets[0]).includes('Lớp'));
});

test('chế độ theo chương trình: không có chương trình lẫn học viên ⇒ 1 sheet trống có tiêu đề', async () => {
	const out = await reload(
		buildCourseEnrollmentWorkbook({ mode: 'program', course, programs: [], rows: [] }),
	);
	assert.equal(out.worksheets.length, 1);
	assert.equal(cell(out.worksheets[0], 1, 1), 'DANH SÁCH HỌC VIÊN');
});

test('chế độ theo chương trình: tên trùng / quá dài vẫn ra sheet khác nhau', async () => {
	const dup = [
		{ id: 'A', code: 'MA1', name: 'Siêu âm cơ bản' },
		{ id: 'B', code: 'MA2', name: 'siêu âm cơ bản' },
		{ id: 'C', code: null, name: 'Chương trình đào tạo rất dài hơn ba mươi mốt ký tự nhiều' },
	];
	const out = await reload(
		buildCourseEnrollmentWorkbook({ mode: 'program', course, programs: dup, rows: [] }),
	);
	const names = out.worksheets.map((w) => w.name);
	assert.equal(new Set(names.map((n) => n.toLowerCase())).size, 3);
	assert.ok(names.every((n) => n.length <= 31));
});

test('normalizeOptions: mặc định course + approved, bỏ trạng thái lạ', () => {
	assert.deepEqual(svc.normalizeOptions({}), {
		mode: 'course',
		statuses: ['approved'],
		programIds: [],
	});
	assert.deepEqual(
		svc.normalizeOptions({
			mode: 'program',
			statuses: ['pending', 'pending', 'bogus', 'waitlisted'],
			program_ids: ['P1', 'P1', ''],
		}),
		{ mode: 'program', statuses: ['pending', 'waitlisted'], programIds: ['P1'] },
	);
	assert.deepEqual(svc.normalizeOptions({ statuses: ['bogus'] }).statuses, ['approved']);
	assert.equal(svc.normalizeOptions({ mode: 'xxx' }).mode, 'course');
});

test('filterRows / filterPrograms', () => {
	const rows = [
		row({ status: 'approved', program_id: 'P1' }),
		row({ status: 'pending', program_id: 'P2' }),
		row({ status: 'approved', program_id: null }),
	];
	assert.equal(svc.filterRows(rows, { statuses: ['approved'], programIds: [] }).length, 2);
	assert.equal(svc.filterRows(rows, { statuses: ['approved'], programIds: ['P1'] }).length, 1);
	assert.equal(
		svc.filterRows(rows, { statuses: ['approved', 'pending'], programIds: ['P2'] }).length,
		1,
	);
	assert.deepEqual(
		svc.filterPrograms(programs, ['P2']).map((p) => p.id),
		['P2'],
	);
	assert.equal(svc.filterPrograms(programs, []).length, 2);
});

test('getExportData: đọc từ CSDL giả rồi lọc theo tùy chọn', async () => {
	world.programs = programs;
	world.rows = [
		row({ status: 'approved', program_id: 'P1', is_internal: 1 }),
		row({ status: 'pending', program_id: 'P1' }),
		row({ status: 'approved', program_id: 'P2' }),
	];
	const data = await svc.getExportData('C1', { mode: 'program', program_ids: ['P1'] });
	assert.equal(data.mode, 'program');
	assert.deepEqual(
		data.programs.map((p) => p.id),
		['P1'],
	);
	assert.equal(data.rows.length, 1);
	assert.equal(data.rows[0].is_internal, true);
});

test('toàn khóa: 1 học viên đăng ký nhiều nội dung ⇒ 1 dòng, đủ mọi nội dung, không mất dữ liệu', async () => {
	const an = { trainee_id: 'HV1', full_name: 'Nguyễn Văn An' };
	const registered = [
		{ program_id: 'P1', program_name: 'Chương trình 1', status: 'approved' },
		{ program_id: 'P2', program_name: 'Chương trình hai không mã', status: 'approved' },
	];
	const out = await reload(
		buildCourseEnrollmentWorkbook({
			mode: 'course',
			course,
			programs,
			rows: [
				row({ ...an, program_id: 'P1', registered, address: null, permanent_address: 'Hà Nội' }),
				row({
					...an,
					program_id: 'P2',
					program_name: 'Chương trình hai không mã',
					registered,
					study_start: new Date(Date.UTC(2026, 11, 20)),
					permanent_address: 'Hà Nội',
				}),
				row({ trainee_id: 'HV2', full_name: 'Lê Thị Cúc', address: '12 Lý Thường Kiệt' }),
			],
		}),
	);
	const ws = out.worksheets[0];
	assert.equal(
		cell(ws, 2, 1),
		'Khóa Tim mạch 01 · 01/12/2026 – 31/12/2026 · 2 học viên · 3 lượt đăng ký',
	);
	assert.equal(ws.rowCount, LETTERHEAD + 3 + 2);
	const byName = {};
	for (const r of [4, 5]) byName[val(ws, r, 'Họ và tên')] = r;
	const a = byName['Nguyễn Văn An'];
	assert.equal(val(ws, a, 'Mã học viên'), 'HV1');
	assert.equal(val(ws, a, 'Nội dung đăng ký'), 'Chương trình 1; Chương trình hai không mã');
	// Địa chỉ liên hệ trống ⇒ địa chỉ thường trú
	assert.equal(val(ws, a, 'Địa chỉ'), 'Hà Nội');
	// Giá trị khác nhau giữa các ghi danh được nối, không bỏ mất
	assert.equal(val(ws, a, 'Bắt đầu học'), '01/12/2026; 20/12/2026');
	assert.equal(val(ws, byName['Lê Thị Cúc'], 'Địa chỉ'), '12 Lý Thường Kiệt');
});

test('nhiều trạng thái trong file ⇒ ghi trạng thái cạnh từng nội dung', async () => {
	const registered = [
		{ program_id: 'P1', program_name: 'Chương trình 1', status: 'approved' },
		{ program_id: 'P2', program_name: 'Chương trình hai', status: 'pending' },
	];
	const out = await reload(
		buildCourseEnrollmentWorkbook({
			course,
			programs,
			rows: [
				row({ trainee_id: 'HV1', registered, status: 'approved' }),
				row({ trainee_id: 'HV1', registered, status: 'pending', program_id: 'P2' }),
			],
		}),
	);
	const ws = out.worksheets[0];
	assert.equal(
		val(ws, 4, 'Nội dung đăng ký'),
		'Chương trình 1 — Đã duyệt; Chương trình hai — Chờ duyệt',
	);
});

test('trường tùy chỉnh của form đăng ký có giá trị ⇒ thêm cột, chọn nhiều nối theo nhãn', async () => {
	const field = {
		key: 'shift',
		label: 'Ca học mong muốn',
		type: 'multiselect',
		options: [
			{ value: 'am', label: 'Sáng' },
			{ value: 'pm', label: 'Chiều' },
		],
	};
	const out = await reload(
		buildCourseEnrollmentWorkbook({
			course,
			programs,
			customFields: [field],
			rows: [row({ custom: { shift: ['am', 'pm'] } })],
		}),
	);
	const ws = out.worksheets[0];
	assert.equal(val(ws, 4, 'Ca học mong muốn'), 'Sáng; Chiều');
});

test('attachRegistered: mỗi ghi danh mang danh sách mọi nội dung của học viên, theo thứ tự chương trình', () => {
	const rows = [
		row({ trainee_id: 'HV1', program_id: 'P2', program_name: 'Hai' }),
		row({ trainee_id: 'HV2', program_id: 'P1' }),
		row({ trainee_id: 'HV1', program_id: 'P1', program_name: 'Một' }),
	];
	const out = svc.attachRegistered(rows, programs);
	assert.deepEqual(
		out[0].registered.map((x) => x.program_id),
		['P1', 'P2'],
	);
	assert.deepEqual(out[0].registered, out[2].registered);
	assert.equal(out[1].registered.length, 1);
});

test('attachRegFields: hồ sơ trước, thiếu thì bản khai; chỉ trường có giá trị; nhãn theo cấu hình form', () => {
	const rows = [
		row({
			graduated_school: 'ĐH Y Hà Nội',
			graduated_year: null,
			reg_snapshot: JSON.stringify({
				graduated_school: 'Trường cũ trong bản khai',
				graduated_year: 2015,
				graduated_major: 'Bác sĩ đa khoa',
				national_id_issued_date: '2021-03-04',
			}),
		}),
		row({ full_name: 'Trần Thị Bình', reg_snapshot: 'không phải JSON', invoice_tax_code: '0101' }),
	];
	const { rows: out, fields } = svc.attachRegFields(rows, {
		graduated_year: { label: 'Năm ra trường' },
	});
	assert.deepEqual(out[0].reg, {
		graduated_school: 'ĐH Y Hà Nội',
		graduated_year: '2015',
		graduated_major: 'Bác sĩ đa khoa',
		national_id_issued_date: '04/03/2021',
	});
	assert.deepEqual(out[1].reg, { invoice_tax_code: '0101' });
	assert.equal('reg_snapshot' in out[0], false);
	assert.deepEqual(
		fields.map((f) => [f.key, f.label, f.sensitive]),
		[
			['national_id_issued_date', 'Ngày cấp CCCD', true],
			['graduated_school', 'Trường tốt nghiệp', false],
			['graduated_year', 'Năm ra trường', false],
			['graduated_major', 'Chuyên ngành tốt nghiệp', false],
			['invoice_tax_code', 'Mã số thuế đơn vị', false],
		],
	);
});

test('trường của form đăng ký ⇒ thêm cột; trường nhạy cảm chỉ khi có quyền', async () => {
	const regFields = [
		{ key: 'national_id_issued_date', label: 'Ngày cấp', sensitive: true },
		{ key: 'graduated_school', label: 'Trường tốt nghiệp', sensitive: false },
		{ key: 'graduated_year', label: 'Năm tốt nghiệp', sensitive: false },
	];
	const data = {
		course,
		programs,
		regFields,
		rows: [
			row({
				reg: {
					national_id_issued_date: '04/03/2021',
					graduated_school: 'ĐH Y Hà Nội',
					graduated_year: '2015',
				},
			}),
		],
	};
	const ws = (await reload(buildCourseEnrollmentWorkbook({ ...data, includeNationalId: true })))
		.worksheets[0];
	assert.equal(val(ws, 4, 'Trường tốt nghiệp'), 'ĐH Y Hà Nội');
	assert.equal(val(ws, 4, 'Năm tốt nghiệp'), '2015');
	assert.equal(val(ws, 4, 'Ngày cấp'), '04/03/2021');
	const limited = (await reload(buildCourseEnrollmentWorkbook(data))).worksheets[0];
	assert.equal(headers(limited).includes('Ngày cấp'), false);
	assert.equal(val(limited, 4, 'Trường tốt nghiệp'), 'ĐH Y Hà Nội');
});

test('cột Tài khoản: nội viện = tài khoản nhân viên, ngoại viện = tài khoản đã cấp hoặc số CCCD', async () => {
	const rows = [
		row({ full_name: 'Nguyễn Văn An', is_internal: true, account_username: 'NV0123' }),
		row({ full_name: 'Trần Thị Bình', is_internal: true, account_username: null }),
		row({ full_name: 'Lê Văn Cường', account_username: '038090001234' }),
		row({ full_name: 'Phạm Thị Dung', account_username: null, national_id: '0380 9000 5678' }),
	];
	const data = { course, programs, rows };
	const ws = (await reload(buildCourseEnrollmentWorkbook({ ...data, includeNationalId: true })))
		.worksheets[0];
	const byName = (sheet) => {
		const out = {};
		for (let i = 4; i < 4 + rows.length; i++)
			out[val(sheet, i, 'Họ và tên')] = val(sheet, i, 'Tài khoản') ?? '';
		return out;
	};
	assert.deepEqual(byName(ws), {
		'Nguyễn Văn An': 'NV0123',
		'Trần Thị Bình': '',
		'Lê Văn Cường': '038090001234',
		'Phạm Thị Dung': '038090005678',
	});
	// Không được xem CCCD ⇒ không lấy CCCD điền vào cột Tài khoản
	const limited = (await reload(buildCourseEnrollmentWorkbook(data))).worksheets[0];
	assert.equal(byName(limited)['Phạm Thị Dung'], '');
});
