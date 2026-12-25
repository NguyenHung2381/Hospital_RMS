// Nhập giảng viên theo bài của chương trình (programLessonLecturerImportService) — phần GHI và
// vòng xuất mẫu → nhập lại: giảng viên mới + giảng viên của bài cùng 1 transaction, file thiếu
// cột giữ nguyên phần đó, nhập lại nguyên file mẫu không đổi sang người trùng tên. Chạy trên CSDL
// giả có giao dịch (test/support/txFakeDb).
process.env.JWT_SECRET = 'test-secret';
// Không gắn hồ sơ người (persons) — ngoài phạm vi test
process.env.PERSON_DUAL_WRITE = 'false';
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { install } = require('../support/txFakeDb');

const PROGRAM = { id: 'CT1', code: 'ĐTLT_1', name: 'Chương trình 1', department_id: 'D1' };
const LESSONS = [
	{ lesson_id: 'B1', code: 'ĐTLT_1_01', title: 'Bài một', lesson_kind: 'theory', total_hours: 4 },
	{
		lesson_id: 'B2',
		code: 'ĐTLT_1_02',
		title: 'Bài hai',
		lesson_kind: 'theory',
		total_hours: 2,
		description: '1. Ý một\r\n2.  Ý hai ',
	},
	{ lesson_id: 'B3', code: 'ĐTLT_1_03', title: 'Bài ba', lesson_kind: 'theory', total_hours: 3 },
];
const LECTURERS = [
	{ id: 'GV1', user_id: null, full_name: 'Nguyễn Văn A', is_active: true, department_id: 'D1' },
	{ id: 'GV2', user_id: null, full_name: 'Trần Thị B', is_active: true, department_id: 'D1' },
	// Trùng tên: GV3 thuộc khoa của chương trình, GV4 khoa khác
	{ id: 'GV3', user_id: 'U3', full_name: 'Lê Văn C', is_active: true, department_id: 'D1' },
	{ id: 'GV4', user_id: 'U4', full_name: 'Lê Văn C', is_active: true, department_id: 'D2' },
];

/** Giảng viên đang gán (program_lesson_lecturers), đặt lại ở mỗi test */
const state = {
	/** @type {{ lesson_id: string, lecturer_id: string, role: string }[]} */ assigned: [],
	/** @type {string | null} họ tên mà câu INSERT INTO lecturers sẽ lỗi */ failLecturer: null,
};
const fake = install((text, inputs) => {
	if (/FROM training_programs WHERE id = @id/.test(text)) return [PROGRAM];
	if (/FROM roles/.test(text)) return [];
	if (/FROM lesson_programs lp\s+JOIN program_lessons/.test(text)) return LESSONS;
	if (/FROM program_lesson_lecturers pll/.test(text))
		return state.assigned.map((a) => ({
			...a,
			full_name: LECTURERS.find((l) => l.id === a.lecturer_id)?.full_name,
			is_active: true,
		}));
	if (/FROM lecturers l LEFT JOIN users u/.test(text)) return LECTURERS;
	if (/FROM users\s*$/.test(text)) return [];
	if (/cme_credit_categories/.test(text)) return [];
	if (/INSERT INTO lecturers/.test(text) && inputs.full_name === state.failLecturer)
		throw new Error('lỗi giả lập khi tạo giảng viên');
	return undefined;
});
require('../../src/modules/events/eventService').broadcast = () => {};
const {
	importExcel,
	buildTemplate,
} = require('../../src/modules/training/programs/programLessonLecturerImportService');

const reset = (assigned = []) => {
	fake.reset();
	state.assigned = assigned;
	state.failLecturer = null;
};

/** @param {string[]} header @param {(string | null)[][]} rows */
const workbook = async (header, rows) => {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('Giảng viên');
	ws.addRow(header);
	for (const r of rows) ws.addRow(r);
	return Buffer.from(await wb.xlsx.writeBuffer());
};
const FULL = ['Mã bài học', 'Giảng viên', 'Giảng viên phụ'];

const run = (buffer, dry_run = false) =>
	importExcel({ programId: 'CT1', buffer, dry_run, canCreateLecturer: true }, 'U1');

/** Các dòng giảng viên của bài đã commit (theo câu INSERT INTO program_lesson_lecturers) */
const savedRows = (lessonId) =>
	fake
		.written(/INSERT INTO program_lesson_lecturers/)
		.filter((w) => w.inputs.lesson_id === lessonId)
		.flatMap((w) => JSON.parse(w.inputs.rows));

test('giảng viên mới thứ 2 lỗi: cả bài không lưu, không để lại hồ sơ giảng viên mới thứ nhất', async () => {
	reset();
	state.failLecturer = 'Đinh Văn N';
	const out = await run(await workbook(FULL, [['ĐTLT_1_01', 'Ngô Thị M', 'Đinh Văn N']]));
	assert.equal(fake.written(/INSERT INTO lecturers/).length, 0);
	assert.equal(fake.written(/program_lesson_lecturers/).length, 0);
	assert.equal(out.lecturers_created, 0);
	assert.equal(out.summary.lessons_set, 0);
	assert.deepEqual(
		out.failed.map((f) => [f.lesson_id, f.reason]),
		[['B1', 'chưa tạo được giảng viên "Đinh Văn N"']],
	);
});

test('lưu giảng viên của bài lỗi: hoàn tác giảng viên mới; bài sau dùng cùng người thì tạo lại', async () => {
	reset();
	fake.failOnce(/INSERT INTO program_lesson_lecturers/);
	const out = await run(
		await workbook(FULL, [
			['ĐTLT_1_01', 'Ngô Thị M', null],
			['ĐTLT_1_03', 'Ngô Thị M', 'Nguyễn Văn A'],
		]),
	);
	assert.deepEqual(
		out.failed.map((f) => [f.lesson_id, f.reason]),
		[['B1', 'lỗi hệ thống khi lưu']],
	);
	// Chỉ còn 1 hồ sơ — của bài B3 đã lưu
	const created = fake.written(/INSERT INTO lecturers/);
	assert.equal(created.length, 1);
	assert.equal(created[0].inputs.full_name, 'Ngô Thị M');
	assert.equal(out.lecturers_created, 1);
	assert.deepEqual(savedRows('B3'), [
		{ lecturer_id: created[0].inputs.new_id, role: 'main' },
		{ lecturer_id: 'GV1', role: 'assistant' },
	]);
	assert.equal(savedRows('B1').length, 0);
});

test('1 giảng viên mới ở nhiều bài chỉ tạo 1 lần', async () => {
	reset();
	const out = await run(
		await workbook(FULL, [
			['ĐTLT_1_01', 'Ngô Thị M', null],
			['ĐTLT_1_02', 'Trần Thị B', 'ThS. Ngô Thị M'],
		]),
	);
	const created = fake.written(/INSERT INTO lecturers/);
	assert.equal(created.length, 1);
	assert.equal(out.lecturers_created, 1);
	assert.deepEqual(out.failed, []);
	const id = created[0].inputs.new_id;
	assert.deepEqual(savedRows('B1'), [{ lecturer_id: id, role: 'main' }]);
	assert.deepEqual(savedRows('B2'), [
		{ lecturer_id: 'GV2', role: 'main' },
		{ lecturer_id: id, role: 'assistant' },
	]);
});

test('file chỉ có cột "Giảng viên": lưu kèm giảng viên phụ đang gán', async () => {
	reset([
		{ lesson_id: 'B2', lecturer_id: 'GV1', role: 'main' },
		{ lesson_id: 'B2', lecturer_id: 'GV2', role: 'assistant' },
	]);
	const out = await run(await workbook(['Mã bài học', 'Giảng viên'], [['ĐTLT_1_02', 'Lê Văn C']]));
	assert.equal(out.summary.lessons_set, 1);
	assert.deepEqual(savedRows('B2'), [
		{ lecturer_id: 'GV3', role: 'main' },
		{ lecturer_id: 'GV2', role: 'assistant' },
	]);
});

test('xuất mẫu rồi nhập lại nguyên file: giữ giảng viên trùng tên khác khoa đang gán', async () => {
	reset([
		{ lesson_id: 'B1', lecturer_id: 'GV4', role: 'main' },
		{ lesson_id: 'B2', lecturer_id: 'GV2', role: 'main' },
		{ lesson_id: 'B2', lecturer_id: 'GV4', role: 'assistant' },
	]);
	const { workbook: wb } = await buildTemplate('CT1');
	const ws = wb.getWorksheet('Giảng viên');
	assert.equal(ws.getCell('H4').value, 'Mã giảng viên (phân biệt người trùng tên)');
	assert.equal(ws.getCell('D4').value, 'Mục tiêu bài học');
	assert.equal(ws.getCell('F5').value, 'Lê Văn C');
	assert.equal(ws.getCell('H5').value, 'GV4');
	assert.equal(ws.getCell('H6').value, 'GV2; GV4');
	const buffer = Buffer.from(await wb.xlsx.writeBuffer());
	const out = await run(buffer, true);
	assert.deepEqual(
		out.lessons.map((l) => [l.lesson_id, l.status]),
		[
			['B1', 'unchanged'],
			['B2', 'unchanged'],
			['B3', 'unchanged'],
		],
	);
	assert.equal(out.summary.lessons_set, 0);
	assert.equal(out.summary.lessons_objectives, 0);
	assert.equal(out.summary.lessons_unchanged, 3);
});

/** Các bài đã lưu mục tiêu: [lesson_id, description] */
const savedObjectives = () =>
	fake.written(/UPDATE program_lessons SET/).map((w) => [w.inputs.id, w.inputs.description]);

test('mục tiêu bài học: ô có nội dung mới thì lưu (giữ xuống dòng), ô trống / giống cũ giữ nguyên', async () => {
	reset([{ lesson_id: 'B1', lecturer_id: 'GV1', role: 'main' }]);
	const out = await run(
		await workbook(
			['Mã bài học', 'Mục tiêu bài học', 'Giảng viên', 'Giảng viên phụ'],
			[
				['ĐTLT_1_01', '1. Hiểu  được A\n\n2. Làm được B', 'Nguyễn Văn A', null],
				['ĐTLT_1_02', '1. Ý một\n2. Ý hai', null, null],
				['ĐTLT_1_03', null, 'Trần Thị B', null],
			],
		),
	);
	assert.deepEqual(savedObjectives(), [['B1', '1. Hiểu được A\n2. Làm được B']]);
	// B1 không đổi giảng viên ⇒ không ghi lại giảng viên
	assert.equal(savedRows('B1').length, 0);
	assert.equal(savedRows('B3').length, 1);
	assert.deepEqual(
		[out.summary.lessons_objectives, out.summary.lessons_set, out.summary.lessons_unchanged],
		[1, 1, 1],
	);
});

test('file chỉ có mã bài + mục tiêu: chỉ đổi mục tiêu, giữ giảng viên; quá dài thì báo và bỏ', async () => {
	reset([{ lesson_id: 'B1', lecturer_id: 'GV1', role: 'main' }]);
	const out = await run(
		await workbook(
			['Mã bài học', 'Mục tiêu'],
			[
				['ĐTLT_1_01', 'Mục tiêu mới'],
				['ĐTLT_1_03', 'x'.repeat(4001)],
			],
		),
	);
	assert.deepEqual(savedObjectives(), [['B1', 'Mục tiêu mới']]);
	assert.equal(fake.written(/program_lesson_lecturers/).length, 0);
	assert.ok(out.warnings.some((w) => /Dòng 3: mục tiêu .* dài quá 4000 ký tự/.test(w)));
});

test('lưu mục tiêu lỗi: giảng viên của bài cũng quay lui, số liệu trừ bài lỗi', async () => {
	reset();
	fake.failOnce(/UPDATE program_lessons SET/);
	const out = await run(
		await workbook(
			['Mã bài học', 'Mục tiêu bài học', 'Giảng viên'],
			[['ĐTLT_1_01', 'Mới', 'Nguyễn Văn A']],
		),
	);
	assert.equal(savedRows('B1').length, 0);
	assert.equal(out.failed.length, 1);
	assert.deepEqual([out.summary.lessons_set, out.summary.lessons_objectives], [0, 0]);
});
