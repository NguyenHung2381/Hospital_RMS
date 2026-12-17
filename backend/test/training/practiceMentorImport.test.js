// Nhập Phụ lục 1 "Danh sách người hướng dẫn thực hành" vào practice_mentors
// (training/mentors/practiceMentorImportService) với CSDL giả. Tiêu đề 2 dòng như file thật.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { install } = require('../auth/fakeDb');

const DEPTS = [
	{ id: 'D_HH', name: 'Khoa Huyết Học' },
	{ id: 'D_HHLS', name: 'Khoa Nội Huyết Học Lâm Sàng' },
	{ id: 'D_HSTC', name: 'Khoa Hồi Sức Tích Cực' },
	{ id: 'D_HSTCNK', name: 'Khoa Hồi Sức Tích Cực - Ngoại Khoa' },
	{ id: 'D_XQ', name: 'Khoa X-Quang' },
	{ id: 'D_MAT', name: 'Khoa Mắt' },
	{ id: 'D_RHM', name: 'Khoa Răng Hàm Mặt' },
	{ id: 'D_NT', name: 'Khoa Nội Tiết - ĐTĐ' },
	{ id: 'D_NTTN', name: 'Khoa Nội Thận - Tiết Niệu - Lọc Máu' },
];
const USERS = [
	{
		id: 'U1',
		staff_number: 1001,
		full_name: 'Nguyễn Văn An',
		department_id: 'D_HH',
		department_name: 'Khoa Huyết Học',
	},
	{
		id: 'U2',
		staff_number: 1002,
		full_name: 'Trần Thị Bình',
		department_id: 'D_HSTC',
		department_name: 'Khoa Hồi Sức Tích Cực',
	},
	{
		id: 'U3',
		staff_number: 1003,
		full_name: 'Lê Văn Cường',
		department_id: 'D_XQ',
		department_name: 'Khoa X-Quang',
	},
	{
		id: 'U4',
		staff_number: 1004,
		full_name: 'Phạm Thị Dung',
		department_id: 'D_MAT',
		department_name: 'Khoa Mắt',
	},
	{
		id: 'U5',
		staff_number: 1005,
		full_name: 'Hoàng Văn Em',
		department_id: 'D_NT',
		department_name: 'Khoa Nội Tiết - ĐTĐ',
	},
	{
		id: 'U9',
		staff_number: 1009,
		full_name: 'Đỗ Văn Cũ',
		department_id: 'D_MAT',
		department_name: 'Khoa Mắt',
	},
];
// U3 đã là NHD (khoa nhân sự, 5 năm); U9 là NHD không có trong file
let MENTORS = [];
const resetMentors = () => {
	MENTORS = [
		{
			user_id: 'U3',
			department_id: null,
			experience_years: 5,
			staff_number: 1003,
			full_name: 'Lê Văn Cường',
			staff_department_id: 'D_XQ',
			department_name: 'Khoa X-Quang',
		},
		{
			user_id: 'U9',
			department_id: null,
			experience_years: 2,
			staff_number: 1009,
			full_name: 'Đỗ Văn Cũ',
			staff_department_id: 'D_MAT',
			department_name: 'Khoa Mắt',
		},
	];
};
resetMentors();

const log = install(async (text) => {
	if (text.includes('FROM practice_mentors pm JOIN users u')) return MENTORS;
	if (text.includes('FROM users u LEFT JOIN departments d')) return USERS;
	if (text.includes('SELECT id, name FROM departments')) return DEPTS;
	return [];
});
const {
	importExcel,
	makeDeptResolver,
} = require('../../src/modules/training/mentors/practiceMentorImportService');

async function buildMentorList(rows) {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('PL1');
	ws.addRow(['PHỤ LỤC 1']);
	ws.addRow([
		'STT',
		'MNV',
		'Khoa/phòng/TT',
		'Họ và tên',
		'Phạm vi hoạt động chuyên môn',
		'',
		'',
		'',
		'',
		'',
		'',
		'Số năm kinh nghiệm',
	]);
	ws.addRow([
		'',
		'',
		'',
		'',
		'Văn bằng chuyên môn',
		'Phạm vi hành nghề',
		'Số CCHN ',
		'Nơi cấp',
		'Ngày cấp chứng chỉ hành nghề',
		'Điều chỉnh phạm vi HĐCM trong CCHN',
		'Ngày điều chỉnh phạm vi',
		'',
	]);
	for (const c of [1, 2, 3, 4, 12]) ws.mergeCells(2, c, 3, c);
	ws.mergeCells(2, 5, 2, 11);
	rows.forEach(([mnv, khoa, ten, nam], i) =>
		ws.addRow([
			i + 1,
			mnv,
			khoa,
			ten,
			'Bác sĩ',
			'Khám bệnh',
			`00${i}/NA-CCHN`,
			'SYT Nghệ An',
			'15/03/2015',
			'',
			'',
			nam,
		]),
	);
	return wb.xlsx.writeBuffer();
}

const ROWS = [
	[1001, 'Huyết học lâm sàng', 'Nguyễn Văn An', 31], // khoa hướng dẫn khác khoa nhân sự
	[1002, 'Hồi sức tích cực ngoại khoa', 'Trần Thị Bình', 'năm'], // số năm sai
	[1003, 'Xquang', 'Lê Văn Cường', 5], // "Xquang" = "X-Quang", không đổi gì
	[1004, '#N/A', 'Phạm Thị Dung', 4], // ô khoa lỗi ⇒ giữ khoa nhân sự
	[1005, 'Nội tiết', 'Hoàng Văn Em', 6], // khớp ĐTĐ (gần hơn Thận - Tiết niệu)
	[1006, 'Mắt', 'Người Lạ', 1], // MNV chưa có
	[1004, 'Mắt', 'Phạm Thị Dung', 9], // trùng MNV, khác số năm ⇒ bỏ dòng sau
];

test('tên khoa ghi tắt / khác cách viết → đúng khoa; nhiều khoa cùng điểm thì ưu tiên khoa nhân sự', () => {
	const resolve = makeDeptResolver(DEPTS);
	assert.equal(resolve('Xquang')?.id, 'D_XQ');
	assert.equal(resolve('Mắt')?.id, 'D_MAT', '"Mắt" không lẫn "Răng Hàm Mặt"');
	assert.equal(resolve('Hồi sức tích cực')?.id, 'D_HSTC');
	assert.equal(resolve('Hồi sức tích cực ngoại khoa')?.id, 'D_HSTCNK');
	assert.equal(resolve('Huyết học lâm sàng')?.id, 'D_HHLS');
	assert.equal(resolve('Nội tiết')?.id, 'D_NT');
	assert.equal(resolve('Cơ sở hạ tầng'), null);
	const amb = makeDeptResolver([
		{ id: 'A', name: 'Khoa Ngoại 1' },
		{ id: 'B', name: 'Khoa Ngoại 2' },
	]);
	assert.deepEqual(amb('Ngoại', null), { id: null, candidates: ['Khoa Ngoại 1', 'Khoa Ngoại 2'] });
	assert.equal(amb('Ngoại', 'B')?.id, 'B');
});

test('xem trước: thêm mới với khoa hướng dẫn, giữ nguyên người không đổi, cảnh báo ô lỗi, bỏ dòng trùng', async () => {
	resetMentors();
	const res = await importExcel({ buffer: await buildMentorList(ROWS), dry_run: true }, 'ADMIN');
	assert.equal(res.dry_run, true);
	const by = Object.fromEntries(res.rows.map((r) => [r.user_id, r]));
	assert.equal(by.U1.status, 'new');
	assert.equal(by.U1.department_id, 'D_HHLS', 'khoa hướng dẫn khác khoa nhân sự ⇒ lưu khoa đó');
	assert.equal(by.U1.experience_years, 31);
	assert.equal(by.U2.department_id, 'D_HSTCNK');
	assert.equal(by.U2.experience_years, null);
	assert.ok(by.U2.warnings.some((w) => /Số năm kinh nghiệm "năm" không hợp lệ/.test(w)));
	assert.equal(by.U3, undefined, 'đã là NHD, cùng khoa + số năm ⇒ không đổi');
	assert.equal(res.summary.unchanged, 1);
	assert.equal(by.U4.department_id, null, 'ô #N/A ⇒ theo khoa nhân sự (lưu NULL)');
	assert.ok(res.warnings.some((w) => /MNV 1004.*Ô khoa trống/.test(w)));
	assert.equal(by.U5.department_id, null, 'Nội tiết khớp khoa nhân sự ĐTĐ ⇒ NULL');
	assert.ok(res.skipped.some((s) => s.staff_no === '1006' && /Chưa có nhân viên/.test(s.reason)));
	assert.ok(res.skipped.some((s) => s.staff_no === '1004' && /Trùng MNV/.test(s.reason)));
	assert.ok(
		!res.skipped.some((s) => s.staff_no === 'MNV'),
		'dòng tiêu đề thứ 2 không bị coi là dữ liệu',
	);
	assert.deepEqual(res.removed, [], 'không bật remove_missing thì không bỏ ai');
	assert.ok(
		!log.some((l) => /INSERT INTO practice_mentors|DELETE FROM practice_mentors/.test(l.text)),
	);
});

test('ghi: upsert 1 lần cho cả file, remove_missing bỏ NHD không có trong file', async () => {
	resetMentors();
	log.length = 0;
	const res = await importExcel(
		{ buffer: await buildMentorList(ROWS), dry_run: false, remove_missing: true },
		'ADMIN',
	);
	assert.equal(res.written, 4);
	assert.equal(res.removed, 1);
	const ins = log.filter((l) => l.text.includes('INSERT INTO practice_mentors'));
	assert.equal(ins.length, 1);
	const rows = JSON.parse(ins[0].inputs.rows);
	assert.deepEqual(rows.map((r) => r.user_id).sort(), ['U1', 'U2', 'U4', 'U5']);
	const del = log.find((l) => l.text.includes('DELETE FROM practice_mentors'));
	assert.deepEqual(JSON.parse(del.inputs.ids), [{ id: 'U9' }]);
});

test('remove_missing không xoá gì khi file không có dòng hợp lệ nào', async () => {
	resetMentors();
	const res = await importExcel(
		{
			buffer: await buildMentorList([[1006, 'Mắt', 'Người Lạ', 1]]),
			dry_run: true,
			remove_missing: true,
		},
		'ADMIN',
	);
	assert.deepEqual(res.removed, []);
});
