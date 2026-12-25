// Nhập danh mục chương trình + vòng (programCatalogImportService) — phần GHI: trùng mã vòng
// trong file, khoa gõ sai, chương trình mới + vòng chung 1 transaction, allow_split đặt tay và
// thứ tự vòng đã sắp. Chạy trên CSDL giả có giao dịch (test/support/txFakeDb).
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { install } = require('../support/txFakeDb');

/** Dữ liệu đang có trong "CSDL" (đặt lại ở mỗi test) */
const state = {
	/** @type {{ id: string, code: string }[]} */ programs: [],
	/** @type {{ id: string, code: string, title: string, lesson_kind: string }[]} */ lessons: [],
	/** @type {{ id: string, lesson_id: string, program_id: string, display_order: number }[]} */
	links: [],
};
const DEPTS = [
	{ id: 'D1', name: 'Khoa Cấp Cứu' },
	{ id: 'D4', name: 'Khoa Chống Độc' },
];
const fake = install((text, inputs) => {
	if (/FROM departments$/.test(text.trim())) return DEPTS;
	if (/SELECT id FROM training_types/.test(text)) return [{ id: 'TRNTP-GPHN' }];
	if (/SELECT id FROM trainee_types/.test(text)) return [];
	if (/SELECT id, code FROM training_programs/.test(text)) return state.programs;
	if (/FROM program_lessons WHERE code <> ''/.test(text)) return state.lessons;
	if (/SELECT id, lesson_id, program_id, display_order FROM lesson_programs/.test(text))
		return state.links;
	// getById sau khi tạo / sửa chương trình
	if (/WHERE p\.id = @id/.test(text)) return [{ id: inputs.id }];
	return undefined;
});
require('../../src/modules/events/eventService').broadcast = () => {};
const { importExcel } = require('../../src/modules/training/programs/programCatalogImportService');

const reset = () => {
	fake.reset();
	state.programs = [];
	state.lessons = [];
	state.links = [];
};

/**
 * @param {string[]} programCodes  dòng sheet "Mã CT"
 * @param {(string | null)[][]} lessonRows  [mã, nội dung, thời gian, mục tiêu?] của sheet "Bài học"
 */
async function workbook(programCodes, lessonRows) {
	const wb = new ExcelJS.Workbook();
	const a = wb.addWorksheet('Mã CT');
	a.addRow(['Mã Chương trình đào tạo', 'Tên Chương trình đào tạo', 'Thời lượng']);
	for (const code of programCodes) a.addRow([code, `Chương trình ${code}`, null]);
	const b = wb.addWorksheet('Bài học');
	b.addRow(['Mã', 'Nội dung', 'Thời gian', 'Mục tiêu bài học']);
	for (const r of lessonRows) b.addRow(r);
	return wb.xlsx.writeBuffer();
}

const run = async (buffer, { dry_run = false, canUpdate = true } = {}) =>
	importExcel({ buffer, dry_run, canUpdate }, 'U1');

const inserts = (table) => fake.written(new RegExp(`INSERT INTO ${table}\\b`));

test('2 chương trình mới cùng mã vòng, dữ liệu giống hệt ⇒ 1 vòng dùng chung, gắn vào cả 2', async () => {
	reset();
	const buffer = await workbook(
		['GPHN_BS_1', 'GPHN_BS_2'],
		[
			['GPHN_BS_1', 'Thực hành GPHN 1', '03 tháng'],
			['TH_HSCC', 'Thực hành vòng Hồi sức cấp cứu', '03 tháng'],
			[null, 'Cấp cứu', null],
			['GPHN_BS_2', 'Thực hành GPHN 2', '03 tháng'],
			['TH_HSCC', 'Thực hành vòng Hồi sức cấp cứu', '03 tháng'],
			[null, 'Cấp cứu', null],
		],
	);
	const preview = await run(buffer, { dry_run: true });
	assert.equal(preview.summary.lessons_total, 2);
	assert.equal(preview.summary.lessons_new, 1);
	assert.ok(preview.warnings.some((w) => /TH_HSCC.*dùng chung.*GPHN_BS_1, GPHN_BS_2/.test(w)));

	const res = await run(buffer);
	assert.equal(res.lessons_created, 1);
	assert.equal(res.lessons_updated, 0);
	assert.equal(res.links_created, 2);
	assert.equal(inserts('program_lessons').length, 1);
	assert.equal(fake.written(/UPDATE program_lessons SET/).length, 0);
	const lessonId = inserts('program_lessons')[0].inputs.lesson_id;
	assert.deepEqual(
		inserts('lesson_programs').map((w) => w.inputs.lesson_id),
		[lessonId, lessonId],
	);
});

test('cùng mã vòng nhưng khác thời lượng / khoa ⇒ bỏ qua mọi dòng của mã đó, báo rõ', async () => {
	reset();
	const buffer = await workbook(
		['GPHN_BS_1', 'GPHN_BS_2'],
		[
			['GPHN_BS_1', 'Thực hành GPHN 1', '03 tháng'],
			['TH_HSCC', 'Thực hành vòng Hồi sức cấp cứu', '03 tháng'],
			[null, 'Cấp cứu', null],
			['GPHN_BS_2', 'Thực hành GPHN 2', '03 tháng'],
			['TH_HSCC', 'Thực hành vòng Hồi sức cấp cứu', '02 tháng'],
			[null, 'Chống độc', null],
		],
	);
	const preview = await run(buffer, { dry_run: true });
	assert.deepEqual(
		preview.lessons.map((l) => l.status),
		['skipped', 'skipped'],
	);
	assert.equal(preview.summary.lessons_new, 0);
	const warn = preview.warnings.find((w) => w.includes('"TH_HSCC" lặp lại'));
	assert.match(warn, /dòng 3, 6/);
	assert.match(warn, /thời lượng \/ khoa/);
	assert.match(warn, /bỏ qua cả 2 dòng/);

	const res = await run(buffer);
	assert.equal(res.programs_created, 2);
	assert.equal(inserts('program_lessons').length, 0);
	assert.equal(inserts('lesson_programs').length, 0);
});

test('mã vòng lặp lại giống hệt trong cùng 1 chương trình ⇒ bỏ dòng sau', async () => {
	reset();
	const buffer = await workbook(
		['GPHN_BS_1'],
		[
			['GPHN_BS_1', 'Thực hành GPHN 1', '03 tháng'],
			['TH_HSCC', 'Thực hành vòng Hồi sức cấp cứu', '03 tháng'],
			['TH_HSCC', 'Thực hành vòng Hồi sức cấp cứu', '03 tháng'],
		],
	);
	const preview = await run(buffer, { dry_run: true });
	assert.deepEqual(
		preview.lessons.map((l) => l.status),
		['new', 'skipped'],
	);
	assert.ok(
		preview.warnings.some((w) => /lặp lại trong chương trình GPHN_BS_1 \(dòng 4\)/.test(w)),
	);
});

// Vòng TH_HSCC đã có, đang gắn khoa D1 + D4, thuộc chương trình GPHN_BS_1 (không nằm trong
// sheet chương trình của file — ghi qua transaction riêng của chương trình đó).
const existingRotation = () => {
	state.programs = [{ id: 'CT1', code: 'GPHN_BS_1' }];
	state.lessons = [
		{ id: 'BL1', code: 'TH_HSCC', title: 'Vòng HSCC', lesson_kind: 'rotation' },
		{ id: 'BL2', code: 'TH_NOI', title: 'Vòng Nội', lesson_kind: 'rotation' },
	];
	state.links = [
		{ id: 'LP1', lesson_id: 'BL1', program_id: 'CT1', display_order: 3 },
		{ id: 'LP2', lesson_id: 'BL2', program_id: 'CT1', display_order: 7 },
	];
};

test('có khoa gõ sai ⇒ không đổi danh sách khoa của vòng, kèm lý do', async () => {
	reset();
	existingRotation();
	const buffer = await workbook(
		['ĐTLT_1'],
		[
			['GPHN_BS_1', 'Thực hành GPHN 1', '12 tháng'],
			['TH_HSCC', 'Thực hành vòng Hồi sức cấp cứu', '03 tháng'],
			[null, 'Cấp cứu', null],
			[null, 'Chongs đôk', null],
		],
	);
	const res = await run(buffer);
	assert.ok(
		res.warnings.some((w) =>
			/TH_HSCC: không nhận diện được khoa "Chongs đôk" — giữ nguyên danh sách khoa hiện có/.test(w),
		),
	);
	// Vẫn cập nhật tên / thời lượng, nhưng không xóa + gắn lại khoa
	const [upd] = fake.written(/UPDATE program_lessons SET/);
	assert.equal(upd.inputs.id, 'BL1');
	assert.equal(fake.written(/lesson_departments/).length, 0);

	// Đối chứng: sửa đúng tên khoa ⇒ thay cả danh sách
	fake.reset();
	const fixed = await workbook(
		['ĐTLT_1'],
		[
			['GPHN_BS_1', 'Thực hành GPHN 1', '12 tháng'],
			['TH_HSCC', 'Thực hành vòng Hồi sức cấp cứu', '03 tháng'],
			[null, 'Cấp cứu', null],
			[null, 'Chống độc', null],
		],
	);
	await run(fixed);
	assert.equal(fake.written(/DELETE FROM lesson_departments/).length, 1);
	assert.deepEqual(JSON.parse(inserts('lesson_departments')[0].inputs.ids), ['D1', 'D4']);
});

test('vòng mới có khoa gõ sai ⇒ chưa gán khoa nào', async () => {
	reset();
	const buffer = await workbook(
		['GPHN_BS_1'],
		[
			['GPHN_BS_1', 'Thực hành GPHN 1', '03 tháng'],
			['TH_CK', 'Thực hành vòng chuyên khoa lẻ (Cấp cứu, Xyz)', '03 tháng'],
		],
	);
	const res = await run(buffer);
	assert.ok(res.warnings.some((w) => /TH_CK: .*"Xyz" — vòng mới chưa được gán khoa nào/.test(w)));
	assert.equal(inserts('program_lessons').length, 1);
	assert.equal(fake.written(/lesson_departments/).length, 0);
});

test('chỉ có quyền tạo: 1 vòng lỗi ⇒ không để lại chương trình lưu dở; nhập lại tạo đủ', async () => {
	reset();
	const buffer = await workbook(
		['GPHN_BS_1'],
		[
			['GPHN_BS_1', 'Thực hành GPHN 1', '05 tháng'],
			['TH_A', 'Thực hành vòng A', '02 tháng'],
			['TH_B', 'Thực hành vòng B', '03 tháng'],
			[null, 'Cấp cứu', null],
		],
	);
	// Vòng A ghi xong, vòng B lỗi khi gắn khoa
	fake.failOnce(/INSERT INTO lesson_departments/);
	await assert.rejects(run(buffer, { canUpdate: false }), /lỗi giả lập/);
	assert.equal(inserts('training_programs').length, 0);
	assert.equal(inserts('program_lessons').length, 0);
	assert.equal(inserts('lesson_programs').length, 0);

	// Không còn gì lưu dở ⇒ nhập lại (vẫn chỉ quyền tạo) không bị bỏ qua vòng nào
	fake.reset();
	const res = await run(buffer, { canUpdate: false });
	assert.equal(res.summary.lessons_skipped, 0);
	assert.equal(res.programs_created, 1);
	assert.equal(res.lessons_created, 2);
	assert.equal(res.links_created, 2);
	// Chương trình, vòng, liên kết: cùng 1 transaction
	const scopes = new Set(
		fake.log
			.filter((l) =>
				/INSERT INTO (training_programs|program_lessons|lesson_programs)\b/.test(l.text),
			)
			.map((l) => l.scope),
	);
	assert.equal(scopes.size, 1);
	assert.notEqual([...scopes][0], 'pool');
	assert.equal(fake.commits, 1);
});

test('cập nhật vòng có sẵn: tên không ngoặc giữ allow_split, tên có ngoặc thì bật', async () => {
	reset();
	existingRotation();
	const plain = await workbook(
		['GPHN_BS_1'],
		[
			['GPHN_BS_1', 'Thực hành GPHN 1', '12 tháng'],
			['TH_HSCC', 'Thực hành vòng Hồi sức cấp cứu', '03 tháng'],
		],
	);
	await run(plain);
	const [upd] = fake.written(/UPDATE program_lessons SET/);
	assert.doesNotMatch(upd.text, /allow_split/);
	assert.equal('allow_split' in upd.inputs, false);

	fake.reset();
	const split = await workbook(
		['GPHN_BS_1'],
		[
			['GPHN_BS_1', 'Thực hành GPHN 1', '12 tháng'],
			['TH_HSCC', 'Thực hành vòng Hồi sức cấp cứu (Cấp cứu, Chống độc)', '03 tháng'],
		],
	);
	await run(split);
	const [upd2] = fake.written(/UPDATE program_lessons SET/);
	assert.match(upd2.text, /allow_split = @allow_split/);
	assert.equal(upd2.inputs.allow_split, 1);

	// Vòng mới không ngoặc: vẫn tạo với allow_split = 0 như trước
	fake.reset();
	await run(
		await workbook(
			['GPHN_BS_1'],
			[
				['GPHN_BS_1', 'Thực hành GPHN 1', '12 tháng'],
				['TH_MOI', 'Thực hành vòng mới', '03 tháng'],
			],
		),
	);
	assert.equal(inserts('program_lessons')[0].inputs.allow_split, 0);
});

test('file chỉ bổ sung vài vòng: vòng đã gắn giữ thứ tự, vòng mới nối sau thứ tự lớn nhất', async () => {
	reset();
	existingRotation();
	const buffer = await workbook(
		['GPHN_BS_1'],
		[
			['GPHN_BS_1', 'Thực hành GPHN 1', '12 tháng'],
			['TH_NOI', 'Thực hành vòng Nội', '03 tháng'],
			['TH_MOI_1', 'Thực hành vòng mới 1', '03 tháng'],
			['TH_HSCC', 'Thực hành vòng Hồi sức cấp cứu', '03 tháng'],
			['TH_MOI_2', 'Thực hành vòng mới 2', '03 tháng'],
		],
	);
	const res = await run(buffer);
	assert.equal(res.links_created, 2);
	// Không đánh lại thứ tự lượt gắn cũ
	assert.equal(fake.written(/UPDATE lesson_programs/).length, 0);
	assert.deepEqual(
		inserts('lesson_programs').map((w) => [w.inputs.program_id, w.inputs.display_order]),
		[
			['CT1', 8],
			['CT1', 9],
		],
	);
});

test('chương trình mới: vòng đánh thứ tự từ 0 theo thứ tự trong file', async () => {
	reset();
	const buffer = await workbook(
		['GPHN_BS_1'],
		[
			['GPHN_BS_1', 'Thực hành GPHN 1', '06 tháng'],
			['TH_A', 'Thực hành vòng A', '03 tháng'],
			['TH_B', 'Thực hành vòng B', '03 tháng'],
		],
	);
	await run(buffer);
	assert.deepEqual(
		inserts('lesson_programs').map((w) => w.inputs.display_order),
		[0, 1],
	);
});

test('mục tiêu của vòng: lưu khi có ghi, ô trống không xóa mục tiêu đang có', async () => {
	reset();
	state.lessons = [{ id: 'L1', code: 'TH_HSCC', title: 'Vòng HSCC', lesson_kind: 'rotation' }];
	await run(
		await workbook(
			['GPHN_BS_1'],
			[
				['GPHN_BS_1', 'Thực hành GPHN 1', null],
				['TH_HSCC', 'Vòng HSCC', '03 tháng'],
				['TH_CD', 'Vòng Chống độc', '01 tháng', 'Ý một\nÝ hai'],
			],
		),
	);
	assert.equal(inserts('program_lessons')[0].inputs.description, 'Ý một\nÝ hai');
	const [updated] = fake.written(/UPDATE program_lessons SET/);
	assert.ok(updated && !('description' in updated.inputs));
});
