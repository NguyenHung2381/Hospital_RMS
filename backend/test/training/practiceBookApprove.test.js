// C15: nhập sổ thực hành GPHN không được tự tạo ghi danh 'approved' cho người nhập KHÔNG có
// courses:approve — ghi danh mới luôn 'pending'; có quyền duyệt thì duyệt qua decideEnrollment
// (chạy đủ chốt chặn khóa đã hủy / học viên là giảng viên của khóa), không gửi mail.
// C16: sổ thực hành khớp học viên / chủ mã thực hành theo CCCD — kết quả (xem trước lẫn nhập thật)
// lộ CCCD nào có hồ sơ / thuộc ai ⇒ nhập sổ đòi thêm trainees:read_sensitive (như xuất sổ). Nhập
// danh sách học viên vào khóa: file có CCCD cũng đòi quyền đó (file không có CCCD thì vẫn nhập được).
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { install } = require('../auth/fakeDb');

const CCCD_OLD = '001099000001'; // đã có hồ sơ T_OLD (đang ẩn), đã ghi danh khóa KH1
const CCCD_NEW = '001099000002'; // chưa có hồ sơ

const log = install(async (text) => {
	if (/SELECT id, name, is_rolling, training_type_id, closed_at FROM courses/.test(text))
		return [{ id: 'C1', name: 'GPHN', is_rolling: true }];
	if (/SELECT id, name, status FROM courses WHERE id = @course_id/.test(text))
		return [{ id: 'KH1', name: 'Khóa 1', status: 'active' }];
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

// Người nhập sổ hợp lệ: thêm quyền xem CCCD (bắt buộc để nhập sổ thực hành)
const importer = (...extra) => actor('trainees:read_sensitive', ...extra);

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
	const r = await importBook(importer(), false);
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
	const r = await importBook(importer(), true);
	assert.equal(r.status, 200, r.err);
	assert.ok(r.body.data.warnings.some((w) => /chờ duyệt/.test(w)));
});

test('C15: có courses:approve ⇒ tạo pending rồi duyệt qua decideEnrollment (không gửi mail)', async () => {
	const n = log.length;
	decideCalls.length = 0;
	const r = await importBook(importer('courses:approve'), false);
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
		const r = await importBook(importer('courses:approve'), false);
		assert.equal(r.status, 200, r.err);
		assert.equal(r.body.data.written, 1);
		assert.equal(r.body.data.pending, 1);
		assert.ok(r.body.data.warnings.some((w) => /chưa duyệt được/.test(w)));
	} finally {
		enrollmentService.decideEnrollment = orig;
	}
});

test('C16: không có trainees:read_sensitive ⇒ nhập sổ thực hành (xem trước lẫn nhập thật) bị 403, không đọc / ghi gì', async () => {
	for (const dryRun of [true, false]) {
		const n = log.length;
		const r = await importBook(actor('courses:approve'), dryRun, await book(CCCD_OLD));
		assert.equal(r.status, 403);
		assert.match(r.body.message, /CCCD/);
		assert.equal(log.length, n, 'không tra CCCD, không ghi');
	}
});

// Nhập danh sách học viên vào khóa (enrollmentImportService): dòng khớp CCCD hồ sơ T_OLD (đã ghi
// danh, đang ẩn) + dòng CCCD chưa có. Khớp theo CCCD lộ CCCD nào có hồ sơ ⇒ file có CCCD chỉ người
// được xem CCCD mới nhập được; không có CCCD thì vẫn nhập theo họ tên + ngày sinh / mã NV.
const enrollmentFile = (withCccd = true) =>
	xlsx(
		['STT', 'Họ và tên', 'Ngày sinh', 'CCCD'],
		[
			[1, 'Ai Đó', '01/01/1990', withCccd ? CCCD_OLD : ''],
			[2, 'Người Khác', '02/02/1990', withCccd ? CCCD_NEW : ''],
		],
		[['DANH SÁCH HỌC VIÊN']],
	);
const importEnrollments = async (user, { dryRun = true, withCccd = true } = {}) =>
	run(sessionImportCtrl.importEnrollments, {
		user,
		params: { id: 'KH1' },
		body: { dry_run: dryRun ? '1' : '0' },
		file: { buffer: await enrollmentFile(withCccd) },
	});

test('C16: nhập danh sách học viên có CCCD mà không có trainees:read_sensitive ⇒ 403 (xem trước lẫn nhập thật), không đọc hồ sơ nào', async () => {
	for (const dryRun of [true, false]) {
		const n = log.length;
		const r = await importEnrollments(actor('courses:approve'), { dryRun });
		assert.equal(r.status, 403);
		assert.match(r.err, /CCCD/);
		assert.ok(
			!log.slice(n).some((e) => /FROM trainees|INSERT|UPDATE/.test(e.text)),
			'không tra / ghi hồ sơ học viên',
		);
	}
});

test('C16 đối chứng: không có quyền xem CCCD nhưng file không có CCCD ⇒ vẫn nhập được', async () => {
	const r = await importEnrollments(actor(), { withCccd: false });
	assert.equal(r.status, 200, r.err);
	assert.equal(r.body.data.rows.length, 2);
	assert.ok(r.body.data.rows.every((row) => row.match !== 'cccd'));
});

test('C16 đối chứng: có trainees:read_sensitive ⇒ file có CCCD nhập được, khớp CCCD như cũ', async () => {
	const r = await importEnrollments(actor('trainees:read_sensitive'));
	assert.equal(r.status, 200, r.err);
	const [hit] = r.body.data.rows;
	assert.equal(hit.match, 'cccd');
	assert.equal(hit.trainee_id, 'T_OLD');
	assert.equal(hit.status, 'exists');
});
