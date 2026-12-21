// Tài liệu gán theo chương trình đào tạo (programDocumentService): khóa học lấy tài liệu
// từ các chương trình nó áp dụng; 1 file có thể có nhiều dòng (tài liệu bài học cũ chuyển
// sang mọi chương trình dùng bài đó) nên xóa 1 dòng chỉ xóa file khi không còn dòng nào trỏ tới.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let handler = () => [];
const log = install(async (text, inputs) => handler(text, inputs));
const trainingFileService = require('../../src/modules/training/trainingFileService');
const deleted = [];
trainingFileService.softDelete = async (id) => {
	deleted.push(id);
};
const svc = require('../../src/modules/training/programs/programDocumentService');

test('removeProgramDocument: file còn chương trình khác dùng ⇒ giữ file', async () => {
	deleted.length = 0;
	handler = (text) => {
		if (/DELETE FROM program_documents WHERE id = @id RETURNING file_id/.test(text))
			return [{ file_id: 'TF1' }];
		if (/FROM program_documents\s+WHERE file_id IN/.test(text)) return [{ file_id: 'TF1' }];
		return [];
	};
	await svc.removeProgramDocument('PD1', 'U1');
	assert.ok(log.some((x) => /DELETE FROM program_documents WHERE id = @id/.test(x.text)));
	assert.deepEqual(deleted, []);
});

test('removeProgramDocument: dòng cuối cùng trỏ tới file ⇒ xóa file', async () => {
	deleted.length = 0;
	handler = (text) =>
		/DELETE FROM program_documents WHERE id = @id RETURNING file_id/.test(text)
			? [{ file_id: 'TF1' }]
			: [];
	await svc.removeProgramDocument('PD1', 'U1');
	assert.deepEqual(deleted, ['TF1']);
});

test('removeProgramDocument: tài liệu dạng liên kết / không tồn tại ⇒ không đụng file', async () => {
	deleted.length = 0;
	handler = (text) =>
		/DELETE FROM program_documents WHERE id = @id RETURNING file_id/.test(text)
			? [{ file_id: null }]
			: [];
	await svc.removeProgramDocument('PD1', 'U1');
	handler = () => [];
	await svc.removeProgramDocument('PD2', 'U1');
	assert.deepEqual(deleted, []);
});

test('addProgramDocument: liên kết lưu theo chương trình; chương trình không tồn tại ⇒ 404', async () => {
	handler = (text) => (/FROM training_programs WHERE id/.test(text) ? [{ ok: 1 }] : []);
	const from = log.length;
	const r = await svc.addProgramDocument(
		'CT1',
		{ source_type: 'link', external_url: 'https://example.test/a', title: ' Slide ' },
		null,
		'U1',
	);
	assert.match(r.id, /^PD/);
	const ins = log.slice(from).find((x) => /INSERT INTO program_documents/.test(x.text));
	assert.equal(ins.inputs.program_id, 'CT1');
	assert.equal(ins.inputs.title, 'Slide');
	assert.equal(ins.inputs.file_id, null);

	handler = () => [];
	await assert.rejects(
		svc.addProgramDocument(
			'XX',
			{ source_type: 'link', external_url: 'https://e.test' },
			null,
			'U1',
		),
		{ statusCode: 404 },
	);
});

test('listCourseProgramDocuments: theo chương trình của khóa, lọc 1 chương trình khi có', async () => {
	handler = () => [];
	const from = log.length;
	await svc.listCourseProgramDocuments('KH1');
	await svc.listCourseProgramDocuments('KH1', 'CT2');
	const [all, one] = log.slice(from);
	assert.match(all.text, /FROM course_programs cp/);
	assert.equal(all.inputs.course_id, 'KH1');
	assert.equal(all.inputs.program_id, null);
	assert.equal(one.inputs.program_id, 'CT2');
});
