// Nhập THÔNG TIN học viên thực hành GPHN (không chỉ sổ đầy đủ): file mẫu mang đủ cột như form đăng
// ký, đợt không bật "Mở liên tục" vẫn nhập được, bổ sung thông tin không tạo hồ sơ thứ hai.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { install } = require('../auth/fakeDb');

const CCCD_OLD = '001099000001';
const CCCD_NEW = '001099000002';
let course;
let own; // hồ sơ của T_OLD trong đợt
const log = install(async (text) => {
	if (/SELECT id, name, is_rolling, training_type_id, closed_at FROM courses/.test(text))
		return [course];
	if (/FROM training_programs WHERE LEFT\(code, 5\)/.test(text))
		return [
			{ id: 'CT1', code: 'GPHN_BS_1', name: 'Bác sĩ y khoa' },
			{ id: 'CT3', code: 'GPHN_BS_3', name: 'Bác sĩ chuyên khoa' },
		];
	if (/AS has_rotations\s+FROM course_enrollments/.test(text)) return own;
	if (/FROM trainees WHERE national_id IS NOT NULL/.test(text))
		return [{ id: 'T_OLD', national_id: CCCD_OLD, hidden_at: null }];
	if (/SELECT id, national_id, staff_user_id FROM trainees/.test(text))
		return [{ id: 'T_STAFF', national_id: null, staff_user_id: 'U2' }];
	if (/FROM users WHERE staff_number IS NOT NULL/.test(text))
		return [
			{ id: 'U1', staff_number: 11, full_name: 'Nhân Viên Một' },
			{ id: 'U2', staff_number: 22, full_name: 'Nhân Viên Hai' },
		];
	if (/UPDATE course_enrollments/.test(text)) return [{ id: 'E1' }];
	return [];
});

const traineeService = require('../../src/modules/training/trainees/traineeService');
const writes = [];
traineeService.update = async (id, data) => void writes.push([id, data]);
traineeService.create = async (data) => {
	writes.push(['NEW', data]);
	return { id: 'T_NEW' };
};
const practiceAuto = require('../../src/modules/training/courses/practiceAutoService');
practiceAuto.buildTemplates = async () => [];
const arranged = [];
practiceAuto.arrangeOne = async (id) => void arranged.push(id);

const {
	importBook,
	parseBook,
	templateWorkbook,
} = require('../../src/modules/training/courses/practiceBookImportService');
const traineeImport = require('../../src/modules/training/trainees/traineeImportService');

const xlsx = async (...sheets) => {
	const wb = new ExcelJS.Workbook();
	sheets.forEach((rows, i) => wb.addWorksheet(`S${i}`).addRows(rows));
	return Buffer.from(await wb.xlsx.writeBuffer());
};
const run = (buffer, dry_run) => importBook('C1', { buffer, dry_run }, 'U_ACTOR');

test.beforeEach(() => {
	// Đợt GPHN thường: loại hình GPHN, KHÔNG bật "Mở liên tục"
	course = { id: 'C1', name: 'Đợt', is_rolling: false, training_type_id: 'TRNTP-GPHN' };
	own = [{ id: 'E1', trainee_id: 'T_OLD', program_id: 'CT3', practice_code: '100.BS' }];
	log.length = 0;
	writes.length = 0;
	arranged.length = 0;
});

test('file mẫu: mọi cột thông tin của form đăng ký đọc lại được', async () => {
	const wb = await templateWorkbook();
	const ws = wb.worksheets[0];
	const values = {
		full_name: 'Người Mới', gender: 'Nữ', dob: '01/02/1999', birth_province: 'Nghệ An', national_id: CCCD_NEW,
		id_date: '03/04/2021', id_place: 'Bộ Công an', permanent_address: 'Xóm 1', address: 'Vinh', phone: '0900000001',
		email: 'a@b.vn', qualification: 'Bác sĩ y khoa', school: 'ĐH Y', graduated_year: 2023, graduated_date: '05/06/2023',
		degree_date: '07/08/2023', source: 'Nội viện', staff_number: '11', sending_unit: 'BV HNĐK NA',
		vehicle_plate: '37A-1', program: 'GPHN_BS_3 — Bác sĩ chuyên khoa', total_duration: '12 tháng',
		start_date: '05/01/2027', notes: 'ghi chú riêng',
	}; // prettier-ignore
	const row = ws.getRow(ws.headRow + 1);
	for (const [k, v] of Object.entries(values)) row.getCell(ws.getColumn(k).number).value = v;
	const buffer = Buffer.from(await wb.xlsx.writeBuffer());

	const [t] = (await traineeImport.parseWorkbook(buffer)).rows;
	const pick = (o, keys) => keys.map((k) => o[k]);
	assert.deepEqual(
		pick(t, ['gender', 'dob', 'birth_province', 'national_id', 'national_id_issued_date']),
		['female', '1999-02-01', 'Nghệ An', CCCD_NEW, '2021-04-03'],
	);
	assert.deepEqual(
		pick(t, ['national_id_issued_place', 'permanent_address', 'address', 'phone', 'email']),
		['Bộ Công an', 'Xóm 1', 'Vinh', '0900000001', 'a@b.vn'],
	);
	assert.deepEqual(
		pick(t, ['graduated_school', 'graduated_year', 'graduated_date', 'degree_issued_date']),
		['ĐH Y', 2023, '2023-06-05', '2023-08-07'],
	);
	assert.deepEqual(pick(t, ['is_employee', 'notes']), [true, 'ghi chú riêng']);

	const [r] = await parseBook(buffer);
	assert.deepEqual(pick(r, ['sending_unit', 'vehicle_plate', 'staff_number', 'start_date']), [
		'Bệnh viện Hữu nghị Đa khoa Nghệ An', // cột riêng, không lấy từ "Ghi chú"
		'37A-1',
		'11',
		'2027-01-05',
	]);
	assert.equal(r.program_raw, 'GPHN_BS_3 — Bác sĩ chuyên khoa');
});

test('đợt không mở liên tục vẫn nhập được; khóa ĐTLT và đợt đã chốt sổ thì từ chối', async () => {
	const file = await xlsx([
		['Họ và tên', 'CCCD', 'Trình độ chuyên môn'],
		['Người Mới', CCCD_NEW, 'Bác sĩ y khoa'],
	]);
	const r = await run(file, true);
	assert.equal(r.summary.records_new, 1);
	assert.deepEqual(r.rows[0].missing, [
		'ngày sinh',
		'giới tính',
		'điện thoại',
		'hộ khẩu',
		'trường đào tạo',
	]);
	course.closed_at = new Date();
	await assert.rejects(run(file, false), /chốt sổ/);
	course = { id: 'C1', is_rolling: false, training_type_id: 'TRNTP-DTLT' };
	await assert.rejects(run(file, false), /đợt thực hành cấp GPHN/);
	assert.equal(writes.length, 0);
});

test('chỉ có thông tin cá nhân ⇒ bổ sung cho hồ sơ sẵn có: không ghi danh thêm, không đổi chương trình, không xếp lịch', async () => {
	// Suy theo trình độ ra GPHN_BS_1, nhưng hồ sơ đang là GPHN_BS_3
	const file = await xlsx([
		['Họ và tên', 'CCCD', 'Trình độ chuyên môn', 'Email', 'Biển số xe'],
		['Học Viên Cũ', CCCD_OLD, 'Bác sĩ y khoa', 'cu@b.vn', '37A-9'],
	]);
	const preview = await run(file, true);
	assert.equal(preview.rows[0].action, 'update');
	assert.equal(preview.rows[0].program_code, 'GPHN_BS_3');
	assert.equal(preview.rows[0].practice_code, '100.BS');

	log.length = 0;
	const r = await run(file, false);
	assert.equal(r.written, 1);
	assert.equal(writes[0][0], 'T_OLD');
	assert.equal(writes[0][1].email, 'cu@b.vn');
	assert.ok(!log.some((e) => /INSERT INTO course_enrollments/.test(e.text)));
	const upd = log.find((e) => /UPDATE course_enrollments/.test(e.text));
	assert.deepEqual(
		[upd.inputs.id, upd.inputs.program_id, upd.inputs.vehicle_plate],
		['E1', 'CT3', '37A-9'],
	);
	assert.deepEqual(arranged, []);
});

test('nhập lại file có ngày bắt đầu: hồ sơ đã có lịch thì không báo / không chạy tự xếp nữa', async () => {
	const file = await xlsx([
		['Họ và tên', 'CCCD', 'Trình độ chuyên môn', 'Chương trình', 'Ngày bắt đầu'],
		['Học Viên Cũ', CCCD_OLD, 'Bác sĩ y khoa', 'GPHN_BS_3', '05/01/2027'],
	]);
	assert.equal((await run(file, true)).summary.auto_arrange, 1); // chưa có lịch
	own[0].has_rotations = true;
	assert.equal((await run(file, true)).summary.auto_arrange, 0);
	await run(file, false);
	assert.deepEqual(arranged, []);
});

test('nhiều hồ sơ trong đợt mà không ghi mã ⇒ bỏ qua cả dòng, không đoán', async () => {
	own.push({ id: 'E2', trainee_id: 'T_OLD', program_id: null, practice_code: '101.BS' });
	const file = await xlsx([
		['Họ và tên', 'CCCD', 'Trình độ chuyên môn'],
		['Học Viên Cũ', CCCD_OLD, 'Bác sĩ y khoa'],
	]);
	const r = await run(file, false);
	assert.equal(r.written, 0);
	assert.equal(writes.length, 0);
	assert.ok(r.warnings.some((w) => /nhiều hồ sơ trong đợt/.test(w)));
});

test('Mã NV: gắn khi trùng họ tên, dùng lại hồ sơ đã gắn, sai tên thì không gắn và không lộ tên', async () => {
	const file = await xlsx([
		['Họ và tên', 'Mã NV', 'CCCD', 'Trình độ chuyên môn'],
		['Nhân Viên Một', '11', CCCD_NEW, 'Bác sĩ y khoa'],
		['Nhân Viên Hai', '22', '', 'Bác sĩ y khoa'],
		['Người Khác', '11', '001099000003', 'Bác sĩ y khoa'],
	]);
	const r = await run(file, true);
	assert.equal(r.summary.staff_linked, 1);
	assert.deepEqual(
		r.rows.map((x) => x.trainee_action),
		['new', 'update', 'new'],
	);
	const w = r.warnings.filter((x) => /Mã NV/.test(x));
	assert.equal(w.length, 1);
	assert.match(w[0], /Mã NV 11 không khớp họ tên.*dòng 4/);
	assert.ok(!w[0].includes('Nhân Viên Một'));
});

test('thông tin cá nhân sai dạng được báo ở bản xem trước', async () => {
	const file = await xlsx([
		['Họ và tên', 'Ngày sinh', 'Email', 'Trình độ chuyên môn'],
		['Người Mới', '1999', 'sai-email', 'Bác sĩ y khoa'],
	]);
	const { warnings } = await run(file, true);
	for (const re of [/Ngày sinh "1999"/, /Email "sai-email"/, /Thiếu CCCD/])
		assert.ok(
			warnings.some((w) => re.test(w)),
			String(re),
		);
});

test('2 trang tính lệch bảng ⇒ từ chối, không gắn hồ sơ nhầm người', async () => {
	const file = await xlsx(
		[
			['Họ và tên', 'Ghi chú'],
			['Người A', ''],
		],
		[
			['Họ và tên', 'Mã thực hành'],
			['Người B', '100.BS'],
		],
	);
	await assert.rejects(run(file, false), /nhiều bảng học viên/);
	assert.equal(writes.length, 0);
});
