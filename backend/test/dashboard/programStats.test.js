// Thống kê "Chương trình & tài liệu" (dashboardProgramStats.summarize): KPI, nhóm theo loại
// hình / trạng thái hồ sơ, tài liệu = của chương trình + của khóa, số kiểu chuỗi từ driver.
const test = require('node:test');
const assert = require('node:assert/strict');
const { summarize } = require('../../src/modules/dashboard/dashboardProgramStats');

const program = (over) => ({
	id: 'CT1',
	name: 'CT 1',
	training_type_id: 'T1',
	training_type_name: 'ĐTLT',
	dossier_status: 'draft',
	lessons: '3',
	theory_hours: '10',
	practice_hours: '20',
	courses: '1',
	open_courses: '1',
	trainees: '5',
	documents: '2',
	downloads: '7',
	...over,
});

test('KPI và nhóm theo loại hình / trạng thái hồ sơ', () => {
	const r = summarize({
		programs: [
			program({}),
			program({
				id: 'CT2',
				dossier_status: 'issued',
				courses: '2',
				open_courses: '0',
				trainees: '4',
				documents: '0',
				downloads: '0',
			}),
			program({
				id: 'CT3',
				training_type_id: null,
				training_type_name: null,
				lessons: '0',
				courses: '0',
				open_courses: '0',
				trainees: '0',
				documents: '1',
				downloads: '1',
				theory_hours: null,
			}),
		],
		lessons: [{ total: '40', active: '38', unlinked: '2' }],
		courseDocs: [{ docs: '3', downloads: '9' }],
		topDocs: [
			{
				kind: 'course',
				id: 'D1',
				title: 'Slide',
				download_count: '9',
				owner_id: 'KH1',
				owner_name: 'Khóa 1',
			},
		],
	});
	assert.deepEqual(r.kpi, {
		programs: 3,
		programs_in_use: 2,
		programs_open: 1,
		programs_without_docs: 1,
		programs_without_lessons: 1,
		lessons: 40,
		lessons_active: 38,
		lessons_unlinked: 2,
		theory_hours: 20,
		practice_hours: 60,
		program_documents: 3,
		course_documents: 3,
		documents: 6,
		downloads: 17,
	});
	assert.deepEqual(
		r.by_type.map((t) => [t.name, t.programs, t.courses, t.trainees]),
		[
			['ĐTLT', 2, 3, 9],
			['Chưa phân loại', 1, 0, 0],
		],
	);
	assert.deepEqual(r.by_status, [
		{ status: 'draft', cnt: 2 },
		{ status: 'issued', cnt: 1 },
	]);
	assert.equal(r.programs[0].downloads, 7);
	assert.deepEqual(r.top_documents[0], {
		kind: 'course',
		id: 'D1',
		title: 'Slide',
		downloads: 9,
		owner_id: 'KH1',
		owner_name: 'Khóa 1',
	});
});

test('chưa có dữ liệu ⇒ số 0, không lỗi', () => {
	const r = summarize({ programs: [], lessons: [], courseDocs: [], topDocs: [] });
	assert.equal(r.kpi.programs, 0);
	assert.equal(r.kpi.documents, 0);
	assert.deepEqual(r.by_type, []);
});
