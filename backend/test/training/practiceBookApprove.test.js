// C15: nhập sổ thực hành GPHN không được tự tạo ghi danh 'approved' cho người nhập KHÔNG có
// courses:approve — ghi danh mới luôn 'pending'; có quyền duyệt thì duyệt qua decideEnrollment
// (chạy đủ chốt chặn khóa đã hủy / học viên là giảng viên của khóa), không gửi mail.
// C16 (phần xem trước): người nhập không có trainees:read_sensitive không thấy dòng nào khớp CCCD
// với hồ sơ có sẵn — ở sổ thực hành (trainee_action, số học viên mới / đã có) và ở nhập danh sách
// học viên vào khóa (match 'cccd', trainee_id, cảnh báo hồ sơ ẩn, trạng thái đã ghi danh).
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { install } = require('../auth/fakeDb');

const CCCD_OLD = '001099000001'; // đã có hồ sơ T_OLD (đang ẩn), đã ghi danh khóa KH1
const CCCD_NEW = '001099000002'; // chưa có hồ sơ

const log = install(async (text) => {
	if (/SELECT id, name, is_rolling FROM courses/.test(text))
		return [{ id: 'C1', name: 'GPHN', is_rolling: true }];
	if (/SELECT id, name, status FROM courses WHERE id = @course_id/.test(text))
		return [{ id: 'KH1', name: 'Khóa 1', status: 'active' }];
	// Mã thực hành 100.BS của khóa C1 thuộc học viên T_OLD
	if (/FROM course_enrollments WHERE practice_code IS NOT NULL/.test(text))
		return [{ id: 'E1', course_id: 'C1', trainee_id: 'T_OLD', practice_code: '100.BS' }];
	if (/FROM trainees WHERE national_id IS NOT NULL/.test(text))
		return [{ id: 'T_OLD', national_id: CCCD_OLD, hidden_at: '2026-01-01' }];
	if (
		/SELECT id, full_name, dob, phone, national_id, staff_user_id, hidden_at FROM trainees/.test(
			text,
		)
	)
		return [
			{
				id: 'T_OLD',
				full_name: 'Học Viên Cũ',
				dob: null,
				phone: null,
				national_id: CCCD_OLD,
				staff_user_id: null,
				hidden_at: '2026-01-01',
			},
		];
	if (
		/SELECT id, trainee_id, program_id, status FROM course_enrollments WHERE course_id/.test(text)
	)
		return [{ id: 'DK_OLD', trainee_id: 'T_OLD', program_id: null, status: 'approved' }];
	return [];
});

const traineeService = require('../../src/modules/training/trainees/traineeService');
traineeService.update = async () => {};
traineeService.create = async () => ({ id: 'T_NEW' });
const practiceAuto = require('../../src/modules/training/courses/practiceAutoService');
practiceAuto.buildTemplates = async () => [];
practiceAuto.arrangeOne = async () => {};
const enrollmentService = require('../../src/modules/training/courses/courseEnrollmentService');
const decideCalls = [];
enrollmentService.decideEnrollment = async (...args) => {
	decideCalls.push(args);
	return { id: args[0], status: 'approved', waitlist_position: null };
};

const practiceCtrl = require('../../src/modules/training/courses/practiceController');
const sessionImportCtrl = require('../../src/modules/training/courses/sessionImportController');

const actor = (...extra) => {
	const keys = ['courses:read', 'courses:update', 'trainees:import', ...extra];
	return {
		id: 'U_STAFF',
		permissions: new Set(keys),
		permissionScopes: new Map(keys.map((k) => [k, 'all'])),
	};
};

const xlsx = async (header, rows, before = []) => {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('Sheet1');
	for (const r of before) ws.addRow(r);
	ws.addRow(header);
	for (const r of rows) ws.addRow(r);
	return Buffer.from(await wb.xlsx.writeBuffer());
};
// Sổ thực hành: 1 dòng học viên mới (chưa có mã thực hành, chưa có khoa ⇒ cần tự xếp)
const book = (cccd = CCCD_NEW) =>
	xlsx(['Mã thực hành', 'Họ và tên', 'CCCD', 'Khoa thực hành 1'], [['', 'Người Mới', cccd, '']]);

const run = (handler, req) =>
	new Promise((resolve) => {
		const res = {
			statusCode: 200,
			status(c) {
				this.statusCode = c;
				return this;
			},
			json(body) {
				resolve({ status: this.statusCode, body });
				return this;
			},
		};
		handler(req, res, (err) => resolve({ status: err?.statusCode ?? 500, err: err?.message }));
	});
const importBook = async (user, dryRun, buffer) =>
	run(practiceCtrl.importPracticeBook, {
		user,
		params: { id: 'C1' },
		body: { dry_run: dryRun ? '1' : '0' },
		file: { buffer: buffer ?? (await book()) },
	});
const enrollmentInserts = (n) =>
	log.slice(n).filter((e) => /INSERT INTO course_enrollments/.test(e.text));

test('C15: nhập sổ thực hành KHÔNG có courses:approve ⇒ ghi danh mới ở trạng thái pending, không duyệt', async () => {
	const n = log.length;
	decideCalls.length = 0;
	const r = await importBook(actor(), false);
	assert.equal(r.status, 200, r.err);
	assert.equal(r.body.data.written, 1);
	assert.equal(r.body.data.pending, 1);
	const ins = enrollmentInserts(n);
	assert.equal(ins.length, 1);
	assert.match(ins[0].text, /'pending', @actor_id/);
	assert.doesNotMatch(ins[0].text, /'approved'|decided_by|decided_at/);
	assert.equal(decideCalls.length, 0, 'không gọi decideEnrollment');
});

test('C15: xem trước khi không có quyền duyệt ⇒ báo trước hồ sơ mới sẽ chờ duyệt', async () => {
	const r = await importBook(actor(), true);
	assert.equal(r.status, 200, r.err);
	assert.ok(r.body.data.warnings.some((w) => /chờ duyệt/.test(w)));
});

test('C15: có courses:approve ⇒ tạo pending rồi duyệt qua decideEnrollment (không gửi mail)', async () => {
	const n = log.length;
	decideCalls.length = 0;
	const r = await importBook(actor('courses:approve'), false);
	assert.equal(r.status, 200, r.err);
	assert.equal(r.body.data.pending, 0);
	const ins = enrollmentInserts(n);
	assert.equal(ins.length, 1);
	assert.match(ins[0].text, /'pending', @actor_id/);
	assert.equal(decideCalls.length, 1);
	const [id, decision, actorId, , opts] = decideCalls[0];
	assert.equal(id, ins[0].inputs.id);
	assert.equal(decision, 'approved');
	assert.equal(actorId, 'U_STAFF');
	assert.deepEqual(opts, { notify: false });
	// duyệt sau khi ghi danh đã commit
	const commitAt = log.findIndex((e, i) => i >= n && e.text === 'COMMIT');
	assert.ok(commitAt >= 0);
});

test('C15: duyệt lỗi (vd. học viên là giảng viên của khóa) ⇒ hồ sơ vẫn ghi, để chờ duyệt + cảnh báo', async () => {
	const orig = enrollmentService.decideEnrollment;
	enrollmentService.decideEnrollment = async () => {
		throw Object.assign(new Error('Học viên đang là giảng viên của khóa'), { statusCode: 409 });
	};
	try {
		const r = await importBook(actor('courses:approve'), false);
		assert.equal(r.status, 200, r.err);
		assert.equal(r.body.data.written, 1);
		assert.equal(r.body.data.pending, 1);
		assert.ok(r.body.data.warnings.some((w) => /chưa duyệt được/.test(w)));
	} finally {
		enrollmentService.decideEnrollment = orig;
	}
});

test('C16: xem trước sổ thực hành không có trainees:read_sensitive ⇒ không lộ dòng nào khớp CCCD', async () => {
	const buf = await book(CCCD_OLD);
	const hidden = await importBook(actor(), true, buf);
	assert.equal(hidden.status, 200, hidden.err);
	assert.equal(hidden.body.data.rows.length, 1);
	assert.equal('trainee_action' in hidden.body.data.rows[0], false);
	assert.equal(hidden.body.data.summary.trainees_new, null);
	assert.equal(hidden.body.data.summary.trainees_update, null);
	// đối chứng: có quyền xem CCCD thì thấy khớp hồ sơ có sẵn
	const shown = await importBook(actor('trainees:read_sensitive'), true, buf);
	assert.equal(shown.body.data.rows[0].trainee_action, 'update');
	assert.equal(shown.body.data.summary.trainees_update, 1);
});

test('C16: xem trước không có trainees:read_sensitive ⇒ không lộ CCCD có khớp chủ mã thực hành hay không', async () => {
	const bookWith = (cccd) =>
		xlsx(
			['Mã thực hành', 'Họ và tên', 'CCCD', 'Khoa thực hành 1'],
			[['100.BS', 'Ai Đó', cccd, '']],
		);
	const owner = await importBook(actor(), true, await bookWith(CCCD_OLD)); // đúng chủ (T_OLD)
	const other = await importBook(actor(), true, await bookWith(CCCD_NEW)); // sai chủ
	assert.equal(owner.status, 200, owner.err);
	assert.deepEqual(other.body.data, owner.body.data, 'đoán đúng hay sai CCCD đều ra cùng kết quả');
	assert.ok(!other.body.data.warnings.some((w) => /CCCD không khớp/.test(w)));
	assert.equal(other.body.data.summary.skipped, 0);
	// đối chứng: có quyền xem CCCD thì báo dòng sai chủ bị bỏ qua
	const shown = await importBook(actor('trainees:read_sensitive'), true, await bookWith(CCCD_NEW));
	assert.ok(shown.body.data.warnings.some((w) => /CCCD không khớp/.test(w)));
	assert.equal(shown.body.data.summary.skipped, 1);
});

// Nhập danh sách học viên vào khóa (enrollmentImportService) — dòng 1 khớp CCCD hồ sơ T_OLD (đã
// ghi danh, đang ẩn), dòng 2 CCCD chưa có.
const enrollmentFile = () =>
	xlsx(
		['STT', 'Họ và tên', 'Ngày sinh', 'CCCD'],
		[
			[1, 'Ai Đó', '', CCCD_OLD],
			[2, 'Người Khác', '', CCCD_NEW],
		],
		[['DANH SÁCH HỌC VIÊN']],
	);
const importEnrollments = async (user) =>
	run(sessionImportCtrl.importEnrollments, {
		user,
		params: { id: 'KH1' },
		body: { dry_run: '1' },
		file: { buffer: await enrollmentFile() },
	});

test('C16: xem trước nhập danh sách học viên không có trainees:read_sensitive ⇒ dòng khớp CCCD trình bày như dòng không khớp', async () => {
	const r = await importEnrollments(actor());
	assert.equal(r.status, 200, r.err);
	const [hit, miss] = r.body.data.rows;
	const shape = ({ row: _r, full_name: _f, ...rest }) => rest;
	assert.equal(hit.match, null);
	assert.equal(hit.trainee_id, null);
	assert.equal(hit.status, 'new');
	assert.deepEqual(shape(hit), shape(miss), 'dòng khớp CCCD không khác gì dòng không khớp');
	assert.ok(!r.body.data.warnings.some((w) => /ẩn/.test(w)), 'không lộ hồ sơ đang ẩn');
	assert.equal(r.body.data.summary.exists, 0);
	assert.equal(r.body.data.summary.new_trainees, 2);
});

test('C16 đối chứng: có trainees:read_sensitive ⇒ thấy khớp CCCD như cũ', async () => {
	const r = await importEnrollments(actor('trainees:read_sensitive'));
	assert.equal(r.status, 200, r.err);
	const [hit] = r.body.data.rows;
	assert.equal(hit.match, 'cccd');
	assert.equal(hit.trainee_id, 'T_OLD');
	assert.equal(hit.status, 'exists');
	assert.ok(r.body.data.warnings.some((w) => /ẩn/.test(w)));
});
