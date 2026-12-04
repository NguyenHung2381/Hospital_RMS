const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const {
	parseWorkbook,
	buildPreview,
	matchProgram,
} = require('../../src/modules/training/courses/enrollmentImportService');

const HEADER = ['STT', 'Họ và tên', 'Ngày sinh', 'CCCD', 'Mã NV', 'Số điện thoại', 'Chương trình'];

async function buffer(rows) {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('Danh sách');
	ws.addRow(['DANH SÁCH HỌC VIÊN']);
	ws.addRow(HEADER);
	rows.forEach((r) => ws.addRow(r));
	return wb.xlsx.writeBuffer();
}

const PROGRAMS = [
	{ id: 'CT1', code: 'DTLT_01', name: 'Đào tạo liên tục 1' },
	{ id: 'CT2', code: 'DTLT_02', name: 'Đào tạo liên tục 2' },
];

const lookups = ({ programs = PROGRAMS, trainees = [], users = [], enrolled = [] } = {}) => {
	const byName = new Map();
	const byStaffUser = new Map();
	const { norm } = require('../../src/utils/vietnameseText');
	for (const t of trainees) {
		byName.set(norm(t.full_name), [...(byName.get(norm(t.full_name)) ?? []), t]);
		if (t.staff_user_id) byStaffUser.set(t.staff_user_id, t);
	}
	return {
		course: { id: 'KH1', name: 'Khóa 1', status: 'active' },
		programs,
		// enrolled: 'HV|CT' (đã ghi danh, đã duyệt) hoặc { key, id, status }
		enrollmentByKey: new Map(
			enrolled.map((k) => (typeof k === 'string' ? [k, { status: 'approved' }] : [k.key, k])),
		),
		traineesByName: byName,
		traineeByStaffUser: byStaffUser,
		userByStaffNo: new Map(users.map((u) => [u.staff_number, u])),
		usersByName: users.reduce((m, u) => {
			const k = norm(u.full_name);
			return u.is_active === false ? m : m.set(k, [...(m.get(k) ?? []), u]);
		}, new Map()),
		traineeLookups: {
			typeByName: new Map(),
			deptByName: new Map(),
			traineeByNationalId: new Map(
				trainees.filter((t) => t.national_id).map((t) => [t.national_id, t]),
			),
		},
	};
};

const R = (row, full_name, extra = {}) => ({
	row,
	full_name,
	dob: null,
	national_id: null,
	phone: null,
	staff_number: null,
	program_raw: null,
	...extra,
});

test('đọc được cột Mã NV, Chương trình bên cạnh cột học viên; CCCD mất số 0 được bù', async () => {
	const { rows } = await parseWorkbook(
		await buffer([
			[1, 'Nguyễn Văn A', '15/08/1999', 40099000001, 'NV-123', '0900000001', 'DTLT_02'],
		]),
	);
	assert.equal(rows.length, 1);
	assert.equal(rows[0].full_name, 'Nguyễn Văn A');
	assert.equal(rows[0].dob, '1999-08-15');
	assert.equal(rows[0].national_id, '040099000001');
	assert.equal(rows[0].staff_number, 'NV-123');
	assert.equal(rows[0].program_raw, 'DTLT_02');
});

test('matchProgram: theo mã, theo tên, "mã — tên"', () => {
	assert.equal(matchProgram('dtlt_01', PROGRAMS).id, 'CT1');
	assert.equal(matchProgram('Đào tạo liên tục 2', PROGRAMS).id, 'CT2');
	assert.equal(matchProgram('DTLT_02 — Đào tạo liên tục 2', PROGRAMS).id, 'CT2');
	assert.equal(matchProgram('XYZ', PROGRAMS), null);
});

test('chương trình: cột trong file > chương trình chọn khi nhập; khóa nhiều chương trình thiếu thì bỏ qua', () => {
	const items = buildPreview(
		[R(3, 'A', { program_raw: 'DTLT_02' }), R(4, 'B'), R(5, 'C', { program_raw: 'Khác' })],
		lookups(),
	);
	assert.equal(items[0].program_id, 'CT2');
	assert.equal(items[0].status, 'new');
	assert.equal(items[1].status, 'skipped');
	assert.match(items[1].note, /Chưa rõ chương trình/);
	assert.equal(items[2].status, 'skipped');

	const withDefault = buildPreview([R(4, 'B')], lookups(), { programId: 'CT1' });
	assert.equal(withDefault[0].program_id, 'CT1');
	assert.throws(
		() => buildPreview([R(4, 'B')], lookups(), { programId: 'CTX' }),
		/không thuộc khóa/,
	);
	// Khóa 1 chương trình: tự chọn
	assert.equal(
		buildPreview([R(4, 'B')], lookups({ programs: [PROGRAMS[0]] }))[0].program_id,
		'CT1',
	);
	// Khóa chưa gán chương trình: ghi danh trơn
	const plain = buildPreview([R(4, 'B')], lookups({ programs: [] }))[0];
	assert.equal(plain.status, 'new');
	assert.equal(plain.program_id, null);
});

test('khớp học viên: Mã NV → CCCD → họ tên + ngày sinh → họ tên + SĐT', () => {
	const L = lookups({
		programs: [PROGRAMS[0]],
		trainees: [
			{ id: 'HV1', full_name: 'Trần Thị B', national_id: '001', dob: null, phone: null },
			{
				id: 'HV2',
				full_name: 'Lê Văn C',
				national_id: null,
				dob: new Date('1990-01-02T00:00:00Z'),
				phone: null,
			},
			{ id: 'HV3', full_name: 'Phạm D', national_id: null, dob: null, phone: '+84 912 345 678' },
			{ id: 'HV4', full_name: 'Ngô E', staff_user_id: 'U1', national_id: null },
		],
		users: [
			{ id: 'U1', staff_number: 55, full_name: 'Ngô E' },
			{ id: 'U2', staff_number: 66, full_name: 'Đỗ F' },
		],
	});
	const items = buildPreview(
		[
			R(2, 'tran thi b', { national_id: '001' }),
			R(3, 'Lê Văn C', { dob: '1990-01-02' }),
			R(4, 'Phạm D', { phone: '0912345678' }),
			R(5, 'Ngô E', { staff_number: 'NV55' }),
			R(6, 'Đỗ F', { staff_number: '66' }),
			R(7, 'Người Mới'),
			R(8, 'Lê Văn C', { dob: '1990-01-02', national_id: '009' }),
		],
		L,
	);
	const by = Object.fromEntries(items.map((i) => [i.row, i]));
	assert.deepEqual([by[2].trainee_id, by[2].match, by[2].status], ['HV1', 'cccd', 'enroll']);
	assert.deepEqual([by[3].trainee_id, by[3].match], ['HV2', 'name_dob']);
	assert.deepEqual([by[4].trainee_id, by[4].match], ['HV3', 'name_phone']);
	assert.deepEqual([by[5].trainee_id, by[5].match], ['HV4', 'staff']);
	// Nhân viên chưa có hồ sơ học viên: ghi danh theo tài khoản (tạo hồ sơ khi ghi)
	assert.deepEqual([by[6].trainee_id, by[6].user_id, by[6].status], [null, 'U2', 'enroll']);
	assert.equal(by[7].status, 'new');
	// CCCD mới, hồ sơ cùng tên + ngày sinh chưa có CCCD ⇒ cùng người
	assert.equal(by[8].trainee_id, 'HV2');
	// Không có dữ liệu nhạy cảm trong kết quả trả về giao diện… (source chỉ dùng nội bộ)
	assert.ok(by[2].source);
});

test('mã NV không khớp tên ⇒ cảnh báo, tìm theo thông tin khác', () => {
	const items = buildPreview(
		[R(2, 'Người Khác', { staff_number: '55' })],
		lookups({ programs: [], users: [{ id: 'U1', staff_number: 55, full_name: 'Ngô E' }] }),
	);
	assert.equal(items[0].user_id, null);
	assert.equal(items[0].status, 'new');
	assert.match(items[0].warnings[0], /không khớp tên/);
});

test('đã ghi danh ⇒ exists; trùng dòng trong file ⇒ bỏ qua; nhiều hồ sơ trùng tên ⇒ không đoán', () => {
	const L = lookups({
		programs: [PROGRAMS[0]],
		trainees: [
			{ id: 'HV1', full_name: 'A', national_id: '001' },
			{ id: 'HV2', full_name: 'Trùng', dob: '1990-01-01' },
			{ id: 'HV3', full_name: 'Trùng', dob: '1990-01-01' },
		],
		enrolled: ['HV1|CT1'],
	});
	const items = buildPreview(
		[
			R(2, 'A', { national_id: '001' }),
			R(3, 'Mới', { national_id: '777' }),
			R(4, 'Mới', { national_id: '777' }),
			R(5, 'Trùng', { dob: '1990-01-01' }),
		],
		L,
	);
	assert.equal(items[0].status, 'exists');
	assert.equal(items[1].status, 'new');
	assert.equal(items[2].status, 'skipped');
	assert.match(items[2].note, /Trùng dòng 3/);
	assert.equal(items[3].status, 'skipped');
	assert.match(items[3].note, /nhiều hồ sơ/);
});

test('ngày sinh khớp hồ sơ A, SĐT khớp hồ sơ B (cùng tên) ⇒ bỏ qua, không chọn A', () => {
	const trainees = [
		{ id: 'HVA', full_name: 'Trần Thị B', dob: '1990-01-01', phone: '0911111111' },
		{ id: 'HVB', full_name: 'Trần Thị B', dob: '1991-02-02', phone: '0922222222' },
	];
	const [conflict, agree] = buildPreview(
		[
			R(2, 'Trần Thị B', { dob: '1990-01-01', phone: '0922222222', program_raw: 'DTLT_01' }),
			R(3, 'Trần Thị B', { dob: '1990-01-01', phone: '0911111111', program_raw: 'DTLT_02' }),
		],
		lookups({ trainees }),
	);
	assert.equal(conflict.status, 'skipped');
	assert.equal(conflict.trainee_id, null);
	assert.match(conflict.note, /HVA.*HVB/);
	// Cả hai cùng chỉ 1 người ⇒ khớp bình thường
	assert.equal(agree.status, 'enroll');
	assert.equal(agree.trainee_id, 'HVA');
	assert.equal(agree.match, 'name_dob');
});

test('dòng chỉ có họ tên: chưa có ai cùng tên ⇒ tạo mới; đã có (vd. tạo ở lần nhập trước) ⇒ bỏ qua', () => {
	const [fresh] = buildPreview([R(2, 'Lê Văn C', { program_raw: 'DTLT_01' })], lookups());
	assert.equal(fresh.status, 'new');
	// Nhập lại cùng file: hồ sơ lần trước đã có ⇒ không tạo thêm hồ sơ + lượt ghi danh
	const [again] = buildPreview(
		[R(2, 'Lê Văn C', { program_raw: 'DTLT_01' })],
		lookups({ trainees: [{ id: 'HVC', full_name: 'Lê Văn C' }], enrolled: ['HVC|CT1'] }),
	);
	assert.equal(again.status, 'skipped');
	assert.match(again.note, /HVC/);
});

test('đã ghi danh còn chờ duyệt: người nhập có quyền duyệt ⇒ approve (duyệt nốt); không ⇒ exists', () => {
	const opts = {
		trainees: [{ id: 'HV1', full_name: 'Phạm D', national_id: '001200000001' }],
		enrolled: [{ key: 'HV1|CT1', id: 'E1', status: 'pending' }],
	};
	const row = R(2, 'Phạm D', { national_id: '001200000001', program_raw: 'DTLT_01' });
	const [withApprove] = buildPreview([row], lookups(opts), { approve: true });
	assert.equal(withApprove.status, 'approve');
	assert.equal(withApprove.enrollment_id, 'E1');
	const [noApprove] = buildPreview([row], lookups(opts));
	assert.equal(noApprove.status, 'exists');
	// Đã duyệt rồi ⇒ exists dù có quyền duyệt
	const [done] = buildPreview(
		[row],
		lookups({ ...opts, enrolled: [{ key: 'HV1|CT1', id: 'E1', status: 'approved' }] }),
		{ approve: true },
	);
	assert.equal(done.status, 'exists');
});

// File câu trả lời Google Form (đăng ký học) — tiêu đề như form thực tế, dữ liệu giả
const FORM_HEADER = [
	'Dấu thời gian',
	'Email',
	'Họ và tên',
	'Ngày sinh (dd/mm/yyyy)',
	'Giới tính',
	'Số CCCD',
	'Địa chỉ thường thú',
	'Đơn vị công tác',
	'Số điện thoại',
	'Khóa đào tạo đăng ký học',
	'Chọn đối tượng phù hợp',
	'Địa chỉ liên hệ',
	'Khoa/Phòng/TT đang công tác',
];
const formBuffer = async (rows) => {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('Câu trả lời biểu mẫu 1');
	ws.addRow(FORM_HEADER);
	rows.forEach((r) => ws.addRow(r));
	return wb.xlsx.writeBuffer();
};
const NOI = 'Học viên nội viện (Cán bộ đang làm việc tại BV)';
const NGOAI = 'Học viên ngoại viện(Cán bộ không làm việc tại BV)';

test('file Google Form: nhận cột đối tượng, địa chỉ, đơn vị, khóa đăng ký', async () => {
	const { rows } = await parseWorkbook(
		await formBuffer([
			[
				'',
				'[TEST]a@x.vn',
				'[TEST] Nội Viện',
				'01/02/1990',
				'Nữ',
				'040201010001',
				'Xã A, Nghệ An',
				'Bệnh viện X',
				'0900000001',
				'Siêu âm cơ bản',
				NOI,
				'',
				'Khoa Hồi sức',
			],
			[
				'',
				'[TEST]b@x.vn',
				'[TEST] Ngoại Viện',
				'01/02/1991',
				'Nam',
				'040201010002',
				'Xã B',
				'TTYT Huyện Y',
				'0900000002',
				'Siêu âm cơ bản, Chăm sóc bệnh nhân thở máy',
				NGOAI,
				'Số 1 đường C',
				'',
			],
		]),
	);
	assert.equal(rows.length, 2);
	assert.equal(rows[0].is_employee, true, '"Học viên nội viện (…)" ⇒ nội viện');
	assert.equal(
		rows[1].is_employee,
		false,
		'"Học viên ngoại viện(… không làm việc tại …)" ⇒ ngoại viện',
	);
	assert.equal(rows[0].permanent_address, 'Xã A, Nghệ An');
	assert.equal(rows[0].address, null);
	assert.equal(rows[1].address, 'Số 1 đường C');
	assert.equal(rows[0].department_raw, 'Khoa Hồi sức');
	assert.equal(rows[0].workplace_raw, 'Bệnh viện X');
	assert.equal(rows[1].program_raw, 'Siêu âm cơ bản, Chăm sóc bệnh nhân thở máy');
});

test('cột đối tượng trống ⇒ không đổi cờ nội viện (null); chữ lạ phủ định ⇒ false', async () => {
	const { rows } = await parseWorkbook(
		await formBuffer([
			['', '', '[TEST] Một', '', '', '', '', '', '', '', '', '', ''],
			['', '', '[TEST] Hai', '', '', '', '', '', '', '', 'Không', '', ''],
		]),
	);
	assert.equal(rows[0].is_employee, null);
	assert.equal(rows[1].is_employee, false);
});

test('matchPrograms: 1 ô nhiều khóa (form chọn nhiều) ⇒ đủ từng chương trình, báo phần không khớp', () => {
	const P = [
		{ id: 'A', code: 'SA', name: 'Siêu âm cơ bản' },
		{ id: 'B', code: null, name: 'Chăm sóc bệnh nhân thở máy' },
		{ id: 'C', code: null, name: 'Nội soi, chẩn đoán' },
	];
	const { matchPrograms } = require('../../src/modules/training/courses/enrollmentImportService');
	assert.deepEqual(
		matchPrograms('Siêu âm cơ bản, Chăm sóc bệnh nhân thở máy', P).programs.map((p) => p.id),
		['A', 'B'],
	);
	// Tên có dấu phẩy: khớp cả ô trước khi tách
	assert.deepEqual(
		matchPrograms('Nội soi, chẩn đoán', P).programs.map((p) => p.id),
		['C'],
	);
	const r = matchPrograms('Siêu âm cơ bản; Khóa lạ', P);
	assert.deepEqual(
		r.programs.map((p) => p.id),
		['A'],
	);
	assert.deepEqual(r.unknown, ['Khóa lạ']);
});

test('buildPreview: 1 dòng đăng ký 2 khóa ⇒ 2 dòng ghi danh, học viên mới chỉ tạo 1 lần', () => {
	const P = [
		{ id: 'A', code: 'SA', name: 'Siêu âm cơ bản' },
		{ id: 'B', code: null, name: 'Chăm sóc bệnh nhân thở máy' },
	];
	const items = buildPreview(
		[
			R(2, '[TEST] Ngoại Viện', {
				program_raw: 'Siêu âm cơ bản, Chăm sóc bệnh nhân thở máy',
				is_employee: false,
			}),
		],
		lookups({ programs: P }),
	);
	assert.deepEqual(
		items.map((i) => [i.row, i.program_id, i.status]),
		[
			[2, 'A', 'new'],
			[2, 'B', 'new'],
		],
	);
	// Cùng 1 người ⇒ cùng person_key (summarize đếm hồ sơ mới theo khóa này)
	assert.equal(new Set(items.map((i) => i.person_key)).size, 1);
});

test('buildPreview: học viên có sẵn bị lưu ngoại viện, file ghi nội viện ⇒ sửa cờ + cảnh báo', () => {
	const t = {
		id: 'HV1',
		full_name: '[TEST] Nội Viện',
		national_id: '040201010001',
		is_employee: false,
	};
	const items = buildPreview(
		[
			R(2, '[TEST] Nội Viện', {
				national_id: '040201010001',
				program_raw: 'DTLT_01',
				is_employee: true,
			}),
		],
		lookups({ trainees: [t] }),
	);
	assert.equal(items[0].trainee_id, 'HV1');
	assert.equal(items[0].set_employee, true);
	assert.ok(items[0].warnings.some((w) => /nội viện/i.test(w)));
});

// ─── Nhân viên nội viện: gắn hồ sơ học viên có sẵn thay vì tạo hồ sơ trùng ──────────────
const STAFF = {
	id: 'U9',
	staff_number: 1234,
	full_name: '[TEST] Nhân Viên',
	date_of_birth: '1995-03-04',
};

test('buildPreview: khớp Mã NV, nhân viên chưa có hồ sơ gắn mà có hồ sơ cùng CCCD ⇒ gắn hồ sơ đó', () => {
	const t = {
		id: 'HV7',
		full_name: '[TEST] Nhân Viên',
		national_id: '040201010007',
		staff_user_id: null,
	};
	const [it] = buildPreview(
		[
			R(2, '[TEST] Nhân Viên', {
				staff_number: '1234',
				national_id: '040201010007',
				program_raw: 'DTLT_01',
				is_employee: true,
			}),
		],
		lookups({ trainees: [t], users: [STAFF] }),
	);
	assert.equal(it.status, 'enroll');
	assert.equal(it.trainee_id, 'HV7');
	assert.equal(it.user_id, 'U9');
	assert.equal(it.link_staff_user_id, 'U9');
	assert.equal(it.match, 'staff');
	assert.ok(it.warnings.some((w) => /Gắn hồ sơ học viên có sẵn HV7 \(khớp CCCD\)/.test(w)));
	assert.ok(!it.skip_national_id);
});

test('buildPreview: nhân viên chưa có hồ sơ gắn, khớp hồ sơ theo họ tên + ngày sinh ⇒ gắn', () => {
	const t = { id: 'HV8', full_name: '[TEST] Nhân Viên', dob: '1995-03-04', national_id: null };
	const [it] = buildPreview(
		[
			R(2, '[TEST] Nhân Viên', {
				staff_number: '1234',
				dob: '1995-03-04',
				national_id: '040201010008',
				program_raw: 'DTLT_01',
			}),
		],
		lookups({ trainees: [t], users: [STAFF] }),
	);
	assert.deepEqual([it.trainee_id, it.link_staff_user_id, it.status], ['HV8', 'U9', 'enroll']);
	assert.ok(it.warnings.some((w) => /khớp họ tên \+ ngày sinh/.test(w)));
});

test('buildPreview: CCCD trong file thuộc hồ sơ đã gắn NHÂN VIÊN KHÁC ⇒ bỏ qua dòng', () => {
	const t = {
		id: 'HV9',
		full_name: '[TEST] Nhân Viên',
		national_id: '040201010009',
		staff_user_id: 'U_KHAC',
	};
	const [it] = buildPreview(
		[
			R(2, '[TEST] Nhân Viên', {
				staff_number: '1234',
				national_id: '040201010009',
				program_raw: 'DTLT_01',
			}),
		],
		lookups({ trainees: [t], users: [STAFF] }),
	);
	assert.equal(it.status, 'skipped');
	assert.match(it.note, /đã gắn với nhân viên khác/);
});

test('buildPreview: nhân viên chỉ có họ tên + Mã NV, đã có hồ sơ cùng tên ⇒ không bỏ qua, không gắn', () => {
	const t = { id: 'HV10', full_name: '[TEST] Nhân Viên', national_id: null };
	const [it] = buildPreview(
		[R(2, '[TEST] Nhân Viên', { staff_number: '1234', program_raw: 'DTLT_01' })],
		lookups({ trainees: [t], users: [STAFF] }),
	);
	assert.equal(it.status, 'enroll');
	assert.equal(it.trainee_id, null);
	assert.equal(it.user_id, 'U9');
	assert.equal(it.link_staff_user_id, undefined);
});

test('buildPreview: nhân viên nhiều hồ sơ cùng tên + ngày sinh ⇒ cảnh báo, vẫn ghi danh bằng tài khoản nhân viên', () => {
	const a = { id: 'HV11', full_name: '[TEST] Nhân Viên', dob: '1995-03-04' };
	const b = { id: 'HV12', full_name: '[TEST] Nhân Viên', dob: '1995-03-04' };
	const [it] = buildPreview(
		[R(2, '[TEST] Nhân Viên', { staff_number: '1234', dob: '1995-03-04', program_raw: 'DTLT_01' })],
		lookups({ trainees: [a, b], users: [STAFF] }),
	);
	assert.equal(it.status, 'enroll');
	assert.equal(it.trainee_id, null);
	assert.ok(it.warnings.some((w) => /Chưa gắn hồ sơ nào/.test(w)));
});

test('buildPreview: dòng nội viện không có Mã NV ⇒ khớp nhân viên theo họ tên + ngày sinh', () => {
	const [it] = buildPreview(
		[R(2, '[TEST] Nhân Viên', { dob: '1995-03-04', program_raw: 'DTLT_01', is_employee: true })],
		lookups({ users: [STAFF] }),
	);
	assert.deepEqual([it.user_id, it.match, it.status], ['U9', 'staff', 'enroll']);
	assert.ok(
		it.warnings.some((w) => /Khớp nhân viên theo họ tên \+ ngày sinh \(mã NV 1234\)/.test(w)),
	);
});

test('buildPreview: dòng ghi ngoại viện / nhân viên đã nghỉ / khác ngày sinh ⇒ không dò nhân viên', () => {
	const run = (row, users = [STAFF]) => buildPreview([row], lookups({ users }))[0];
	const base = { dob: '1995-03-04', program_raw: 'DTLT_01' };
	assert.equal(run(R(2, '[TEST] Nhân Viên', { ...base, is_employee: false })).user_id, null);
	assert.equal(run(R(2, '[TEST] Nhân Viên', { ...base, dob: '1990-01-01' })).user_id, null);
	assert.equal(run(R(2, '[TEST] Nhân Viên', base), [{ ...STAFF, is_active: false }]).user_id, null);
	// 2 nhân viên cùng tên + ngày sinh ⇒ không đoán
	assert.equal(
		run(R(2, '[TEST] Nhân Viên', base), [STAFF, { ...STAFF, id: 'U10', staff_number: 99 }]).user_id,
		null,
	);
});

test('buildPreview: hồ sơ gắn nhân viên đã có, CCCD trong file thuộc hồ sơ khác ⇒ không bổ sung CCCD', () => {
	const linked = {
		id: 'HV13',
		full_name: '[TEST] Nhân Viên',
		staff_user_id: 'U9',
		national_id: null,
	};
	const other = { id: 'HV14', full_name: '[TEST] Nhân Viên', national_id: '040201010014' };
	const [it] = buildPreview(
		[
			R(2, '[TEST] Nhân Viên', {
				staff_number: '1234',
				national_id: '040201010014',
				program_raw: 'DTLT_01',
			}),
		],
		lookups({ trainees: [linked, other], users: [STAFF] }),
	);
	assert.equal(it.trainee_id, 'HV13');
	assert.equal(it.skip_national_id, true);
	assert.ok(it.warnings.some((w) => /CCCD trong file đã thuộc hồ sơ học viên HV14/.test(w)));
});
