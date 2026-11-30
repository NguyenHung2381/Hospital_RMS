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
