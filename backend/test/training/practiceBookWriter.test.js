// Ghi sổ thực hành vào hồ sơ đã có: gộp lịch luân khoa (không xóa hết rồi tạo lại — mất kết
// quả đánh giá, mất vòng thêm tay) và không ghi đè trạng thái / NHD chính / đơn vị cử đi khi sổ
// không có thông tin đó.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const state = { existing: [] };
const log = install(async (text) => {
	if (/SELECT id FROM course_enrollments/.test(text))
		return state.existing.found === false ? [] : [{ id: 'E1' }];
	if (/UPDATE course_enrollments/.test(text)) return [{}];
	if (/FROM enrollment_rotations WHERE enrollment_id/.test(text)) return state.existing;
	return [];
});
const {
	writeRecord,
	matchRotations,
} = require('../../src/modules/training/courses/practiceBookWriter');

const rot = (seq, department_name, extra = {}) => ({
	seq,
	department_id: null,
	department_name,
	start_date: null,
	...extra,
});

test('matchRotations: cùng khoa + ngày > cùng khoa > cùng vị trí (chỉ vòng chưa đánh giá)', () => {
	const existing = [
		{
			id: 'A',
			seq: 10,
			department_id: 'K1',
			start_date: new Date('2026-01-01T00:00:00Z'),
			result: 'pass',
			result_at: new Date(),
		},
		{ id: 'B', seq: 20, department_id: 'K2', result: 'pending' },
		{ id: 'C', seq: 30, department_id: 'K3', result: 'fail', result_at: new Date() },
		{ id: 'M', seq: 40, department_name: 'Khoa thêm tay', result: 'pending' },
	];
	const rows = [
		rot(10, 'x', { department_id: 'K1', start_date: '2026-01-01' }),
		rot(20, 'y', { department_id: 'K9' }), // sổ đổi khoa vòng 2 ⇒ sửa tại chỗ vòng B (chưa đánh giá)
		rot(30, 'z', { department_id: 'K8' }), // vòng C đã đánh giá, khác khoa ⇒ không ghép, thêm mới
	];
	const m = matchRotations(existing, rows);
	assert.equal(m.get(0), 'A');
	assert.equal(m.get(1), 'B');
	assert.equal(m.has(2), false);
	// So khoa theo tên không dấu khi chưa khớp được mã khoa
	assert.equal(
		matchRotations(
			[{ id: 'N', seq: 99, department_name: 'Khoa Nội', result: 'pass' }],
			[rot(10, 'khoa noi')],
		).get(0),
		'N',
	);
});

test('writeRecord: không DELETE vòng; vòng khớp UPDATE giữ kết quả; vòng mới xếp sau cùng', async () => {
	log.length = 0;
	state.existing = [
		{ id: 'A', seq: 10, department_id: 'K1', result: 'pass', result_at: new Date() },
		{ id: 'M', seq: 40, department_id: 'K5', result: 'pending' },
	];
	await writeRecord(
		null,
		{
			enrollment_id: 'E1',
			program_id: 'P1',
			record: { practice_code: '1.BS' },
			rotations: [
				rot(10, 'Khoa 1', { department_id: 'K1', mentor_name: 'NHD' }),
				rot(20, 'Khoa 2', { department_id: 'K2' }),
			],
		},
		'HV1',
		'KH1',
		'U1',
	);
	assert.equal(log.filter((l) => /DELETE FROM enrollment_rotations/.test(l.text)).length, 0);
	const [upd] = log.filter((l) => /UPDATE enrollment_rotations/.test(l.text));
	assert.equal(upd.inputs.id, 'A');
	assert.equal(upd.inputs.mentor_name, 'NHD');
	assert.doesNotMatch(upd.text, /\bresult\b|\bseq\b|attempt_no|note/);
	assert.match(upd.text, /mentor_name = COALESCE\(@mentor_name, mentor_name\)/);
	const [ins] = log.filter((l) => /INSERT INTO enrollment_rotations/.test(l.text));
	assert.equal(ins.inputs.department_id_0, 'K2');
	assert.equal(ins.inputs.seq_0, 50); // sau vòng cuối (40), không chen vào thứ tự đang có
	assert.equal(log.at(-1).text, 'COMMIT');
});

test('writeRecord: sổ không đánh dấu hoàn thành / thiếu NHD chính, đơn vị ⇒ giữ giá trị đang lưu', async () => {
	log.length = 0;
	state.existing = [];
	await writeRecord(
		null,
		{ enrollment_id: 'E1', program_id: 'P1', record: { practice_code: '1.BS' }, rotations: [] },
		'HV1',
		'KH1',
		'U1',
	);
	const [upd] = log.filter((l) => /UPDATE course_enrollments/.test(l.text));
	assert.equal(upd.inputs.progress_status, null);
	assert.match(upd.text, /progress_status = COALESCE\(@progress_status, progress_status\)/);
	assert.match(upd.text, /sending_unit = COALESCE\(@sending_unit, sending_unit\)/);
	assert.match(
		upd.text,
		/main_mentor_user_id = COALESCE\(@main_mentor_user_id, main_mentor_user_id\)/,
	);

	log.length = 0;
	await writeRecord(
		null,
		{
			enrollment_id: 'E1',
			program_id: 'P1',
			record: { practice_code: '1.BS', completed: true },
			rotations: [],
		},
		'HV1',
		'KH1',
		'U1',
	);
	assert.equal(
		log.find((l) => /UPDATE course_enrollments/.test(l.text)).inputs.progress_status,
		'completed',
	);
});

test('writeRecord: hồ sơ mới chưa đánh dấu ⇒ in_progress', async () => {
	log.length = 0;
	state.existing = Object.assign([], { found: false });
	await writeRecord(
		null,
		{ enrollment_id: null, program_id: 'P1', record: { practice_code: null }, rotations: [] },
		'HV1',
		'KH1',
		'U1',
	);
	const ins = log.find((l) => /INSERT INTO course_enrollments/.test(l.text));
	assert.match(ins.text, /COALESCE\(@progress_status, 'in_progress'\)/);
});
