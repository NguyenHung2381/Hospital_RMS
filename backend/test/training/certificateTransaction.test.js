// Cấp / thu hồi / xóa giấy chứng nhận khóa học với repository + courseCmeService THẬT trên CSDL
// giả có giao dịch (txFakeDb): thấy được câu nào đã commit khi 1 bước giữa chừng lỗi.
//   - lỗi 1: khóa GPHN / rolling chỉ cấp khi thực hành đã hoàn thành (tiến độ / vòng luân khoa);
//   - lỗi 2: thu hồi giấy + từ chối CME cùng 1 giao dịch; thu hồi lại / "Ghi lại CME" sửa được
//     giấy đã thu hồi mà CME chưa bị từ chối;
//   - lỗi 3: xóa CME + xóa giấy cùng thành hoặc cùng hỏng;
//   - lỗi 4: điều kiện "điểm tổng đã khóa + Đạt" nằm ngay trong câu INSERT.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../support/txFakeDb');

// Dữ liệu giả: giấy theo mã; lượt ghi danh → khóa
const CERTS = {
	C_ACTIVE: { status: 'active', revoke_reason: null, enrollment_id: 'E1' },
	C_REVOKED: { status: 'revoked', revoke_reason: 'cấp nhầm hồ sơ', enrollment_id: 'E2' },
};
const ENROLLMENTS = {
	E1: { course_id: 'KH1', name: 'Nguyễn Văn A', gphn: false },
	E2: { course_id: 'KH1', name: 'Trần Thị B', gphn: false },
	E_GPHN: { course_id: 'KH_GPHN', name: 'Lê Văn C', gphn: true },
};
// Câu INSERT certificates có thêm dòng hay không (điều kiện trong câu do CSDL xét)
let insertAdds = true;
let hasCert = false;

const fake = install((text, inputs) => {
	if (/FROM certificates WHERE id = @id FOR UPDATE/.test(text)) {
		const c = CERTS[inputs.id];
		return c ? [{ status: c.status, revoke_reason: c.revoke_reason }] : [];
	}
	// courseCmeService.withdrawForCertificate: giấy → lượt ghi danh
	if (/WHERE cert\.id = @cert_id/.test(text)) {
		const c = CERTS[inputs.cert_id];
		return c ? [{ course_id: 'KH1', enrollment_id: c.enrollment_id }] : [];
	}
	if (/^\s*INSERT INTO certificates/.test(text)) return insertAdds ? undefined : [];
	// certificateRepository.whyNotInserted
	if (/AS has_cert/.test(text)) {
		const e = ENROLLMENTS[inputs.enrollment_id];
		return e ? [{ trainee_name: e.name, has_cert: hasCert ? 1 : 0, practice: e.gphn ? 1 : 0 }] : [];
	}
	if (/SELECT course_id FROM course_enrollments WHERE id = @enrollment_id/.test(text))
		return [{ course_id: ENROLLMENTS[inputs.enrollment_id]?.course_id }];
	if (/SELECT status FROM course_enrollments/.test(text)) return [{ status: 'approved' }];
	if (/SELECT e\.course_id, c\.training_type_id, c\.is_rolling/.test(text)) {
		const e = ENROLLMENTS[inputs.id];
		return [
			{
				course_id: e.course_id,
				training_type_id: e.gphn ? 'TRNTP-GPHN' : 'TRNTP-DTLT',
				is_rolling: false,
			},
		];
	}
	// courseCmeService.gradesLocked
	if (/SELECT COUNT\(\*\) AS total/.test(text)) return [{ total: 0, locked: 0 }];
	return undefined;
});

// Thay trước khi nạp repository / service (chúng destructure lúc nạp module)
const ids = require('../../src/utils/idGenerator');
ids.genCertificateNo = async () => 'CC20260001';
ids.genCertificateId = async () => 'CH202611300001';
require('../../src/modules/settings/systemSettingService').getValue = async (_key, def) => def;
const events = [];
require('../../src/modules/events/eventService').broadcast = (_type, payload) =>
	events.push(payload.entity);
require('../../src/config/logger').error = () => {};
const gradebook = require('../../src/modules/training/courses/gradebookService');
// Đọc TRƯỚC giao dịch: đã khóa + Đạt
gradebook.enrollmentOutcome = async () => ({ locked: true, result: 'pass', reasons: [] });
const cme = require('../../src/modules/training/courses/courseCmeService');
const service = require('../../src/modules/training/courses/certificateService');

const normalize = (t) => t.replace(/\s+/g, ' ');
const reset = () => {
	fake.reset();
	events.length = 0;
	insertAdds = true;
	hasCert = false;
};
const rejectsWith = (p, statusCode, re) =>
	assert.rejects(p, (e) => e.statusCode === statusCode && re.test(e.message));
const insertText = () => fake.log.find((e) => /^\s*INSERT INTO certificates/.test(e.text)).text;

// ─── Lỗi 4 + 1: điều kiện hoàn thành nằm trong câu INSERT ────────────────────
test('lỗi 4: câu INSERT xét "điểm tổng đã khóa + Đạt" ngay lúc ghi, khóa dòng điểm (FOR SHARE)', async () => {
	reset();
	const cert = await service.issueCertificate('E1', 'NV1');
	assert.equal(cert.id, 'CH202611300001');
	const t = normalize(insertText());
	// 1 câu: chưa có giấy VÀ đủ điều kiện
	assert.match(
		t,
		/WHERE NOT EXISTS \(SELECT 1 FROM certificates WHERE enrollment_id = @enrollment_id\) AND EXISTS \( SELECT 1 FROM course_enrollments e JOIN courses c ON c\.id = e\.course_id WHERE e\.id = @enrollment_id AND e\.status = 'approved'/,
	);
	assert.match(
		t,
		/SELECT 1 FROM grades g WHERE g\.enrollment_id = e\.id AND g\.subject_id IS NULL AND g\.locked_at IS NOT NULL AND g\.result = 'pass' FOR SHARE\)/,
	);
	assert.match(t, /FOR SHARE OF e\)$/);
	assert.equal(fake.written(/INSERT INTO certificates/).length, 1);
});

test('lỗi 4: kết quả đổi sau lần đọc (INSERT không thêm dòng) ⇒ 409 nêu tên học viên, không ghi giấy / CME', async () => {
	reset();
	insertAdds = false;
	await rejectsWith(
		service.issueCertificate('E1', 'NV1'),
		409,
		/cho học viên Nguyễn Văn A: lúc cấp, điểm tổng của học viên chưa khóa hoặc kết quả không còn là Đạt/,
	);
	assert.equal(fake.written(/INSERT INTO certificates/).length, 0);
	assert.ok(!fake.log.some((e) => /INSERT INTO cme_records/.test(e.text)));
	assert.deepEqual(events, []);

	// Cấp hàng loạt từ bảng điểm (verified) cũng không lọt — câu INSERT vẫn xét
	reset();
	insertAdds = false;
	await rejectsWith(
		service.issueCertificate('E1', 'NV1', null, { verified: true }),
		409,
		/Nguyễn Văn A/,
	);
	assert.equal(fake.written(/INSERT INTO certificates/).length, 0);

	// Đã có giấy (người khác vừa cấp) ⇒ vẫn báo "đã được cấp"
	reset();
	insertAdds = false;
	hasCert = true;
	await rejectsWith(service.issueCertificate('E1', 'NV1'), 409, /đã được cấp chứng chỉ/);
});

test('lỗi 1: khóa GPHN / rolling chỉ cấp khi thực hành đã hoàn thành (tiến độ hoặc vòng luân khoa)', async () => {
	reset();
	await service.issueCertificate('E_GPHN', 'NV1');
	const t = normalize(insertText());
	assert.match(
		t,
		/\(\(\(COALESCE\(c\.training_type_id, ''\) = 'TRNTP-GPHN' OR c\.is_rolling = 'true'\) AND \( COALESCE\(e\.progress_status, 'in_progress'\) = 'completed'/,
	);
	// Đường "job chưa chạy": đang học, đã qua ngày kết thúc, có vòng, không vòng chờ đánh giá,
	// không vòng trượt chưa học lại (giống practiceAutoService.completeFinished)
	assert.match(
		t,
		/OR \(COALESCE\(e\.progress_status, 'in_progress'\) = 'in_progress' AND e\.end_date < /,
	);
	assert.match(t, /EXISTS \(SELECT 1 FROM enrollment_rotations r WHERE r\.enrollment_id = e\.id\)/);
	assert.match(
		t,
		/NOT EXISTS \(SELECT 1 FROM enrollment_rotations p WHERE p\.enrollment_id = e\.id AND p\.result = 'pending'\)/,
	);
	assert.match(t, /f\.result = 'fail' AND NOT EXISTS \(SELECT 1 FROM enrollment_rotations x/);
	// Khóa có bảng điểm không đi đường tiến độ thực hành và ngược lại
	assert.match(
		t,
		/OR \(NOT \(COALESCE\(c\.training_type_id, ''\) = 'TRNTP-GPHN' OR c\.is_rolling = 'true'\) AND EXISTS \(/,
	);

	// Học viên còn đang thực hành ⇒ câu INSERT không thêm dòng ⇒ 409 nêu lý do thực hành
	reset();
	insertAdds = false;
	await rejectsWith(
		service.issueCertificate('E_GPHN', 'NV1'),
		409,
		/cho học viên Lê Văn C: học viên chưa hoàn thành thực hành/,
	);
	assert.equal(fake.written(/INSERT INTO certificates/).length, 0);
	assert.deepEqual(events, []);
});

// ─── Lỗi 2: thu hồi ──────────────────────────────────────────────────────────
test('lỗi 2: thu hồi giấy và từ chối CME chạy trong cùng 1 giao dịch', async () => {
	reset();
	assert.deepEqual(await service.revokeCertificate('C_ACTIVE', 'sai hồ sơ', 'NV1'), {
		already_revoked: false,
		cme_withdrawn: 1,
	});
	const cert = fake.written(/UPDATE certificates/);
	const cmeRow = fake.written(/UPDATE cme_records SET approval_status = 'rejected'/);
	assert.equal(cert.length, 1);
	assert.equal(cmeRow.length, 1);
	assert.equal(cmeRow[0].inputs.reason, 'Thu hồi giấy chứng nhận: sai hồ sơ');
	assert.equal(cmeRow[0].inputs.enrollment_id, 'E1');
	const scopes = fake.log
		.filter((e) => /UPDATE certificates|UPDATE cme_records|FOR UPDATE/.test(e.text))
		.map((e) => e.scope);
	assert.equal(new Set(scopes).size, 1);
	assert.notEqual(scopes[0], 'pool');
	assert.deepEqual(events, ['certificate', 'cme_record']);
});

test('lỗi 2: bước từ chối CME lỗi ⇒ giấy KHÔNG bị thu hồi, báo lỗi; bấm thu hồi lại thì xong cả hai', async () => {
	reset();
	fake.failOnce(/UPDATE cme_records/);
	await assert.rejects(service.revokeCertificate('C_ACTIVE', 'sai hồ sơ', 'NV1'), /lỗi giả lập/);
	assert.equal(fake.written(/UPDATE certificates/).length, 0, 'giấy vẫn còn hiệu lực');
	assert.equal(fake.rollbacks, 1);
	assert.deepEqual(events, []);

	await service.revokeCertificate('C_ACTIVE', 'sai hồ sơ', 'NV1');
	assert.equal(fake.written(/UPDATE certificates/).length, 1);
	assert.equal(fake.written(/UPDATE cme_records/).length, 1);
});

test('lỗi 2: thu hồi lại giấy đã thu hồi chạy lại bước CME với lý do đã lưu, không đổi giấy', async () => {
	reset();
	assert.deepEqual(await service.revokeCertificate('C_REVOKED', 'lý do khác', 'NV2'), {
		already_revoked: true,
		cme_withdrawn: 1,
	});
	assert.equal(fake.written(/UPDATE certificates/).length, 0);
	const [row] = fake.written(/UPDATE cme_records/);
	assert.equal(row.inputs.reason, 'Thu hồi giấy chứng nhận: cấp nhầm hồ sơ');
	assert.equal(row.inputs.enrollment_id, 'E2');
});

test('lỗi 2: "Ghi lại CME" từ chối dòng CME của giấy đã thu hồi mà chưa bị từ chối', async () => {
	reset();
	const r = await cme.syncCourse('KH1', 'NV1');
	assert.equal(r.trainees_withdrawn, 1);
	const [up] = fake.written(/UPDATE cme_records/);
	const t = normalize(up.text);
	assert.match(t, /FROM certificates cert/);
	assert.match(t, /cert\.enrollment_id = cme_records\.enrollment_id AND cert\.status = 'revoked'/);
	assert.match(t, /cme_records\.approval_status <> 'rejected'/);
	assert.match(
		t,
		/cme_records\.source_type = 'course_trainee' AND cme_records\.source_id = @course_id/,
	);
	assert.match(t, /cert\.revoke_reason/);
	assert.equal(up.inputs.course_id, 'KH1');
});

test('lỗi 2: "Ghi lại CME" vẫn từ chối CME giấy đã thu hồi khi công tắc CME_AUTO_TRAINEE tắt', async () => {
	reset();
	const settings = require('../../src/modules/settings/systemSettingService');
	const orig = settings.getValue;
	settings.getValue = async (key, def) => (key === 'CME_AUTO_TRAINEE' ? 'false' : def);
	try {
		const r = await cme.syncCourse('KH1', 'NV1');
		assert.equal(r.trainees, null);
		assert.equal(r.trainees_withdrawn, 1);
		assert.ok(!fake.log.some((e) => /INSERT INTO cme_records/.test(e.text)));
	} finally {
		settings.getValue = orig;
	}
});

// ─── Lỗi 3: xóa hẳn ──────────────────────────────────────────────────────────
test('lỗi 3: xóa CME lỗi ⇒ giấy KHÔNG bị xóa, báo lỗi; xóa lại thì xóa cả hai', async () => {
	reset();
	fake.failOnce(/DELETE FROM cme_records/);
	await assert.rejects(service.removeCertificate('C_REVOKED', 'NV1'), /lỗi giả lập/);
	assert.equal(fake.written(/DELETE FROM certificates/).length, 0, 'giấy còn nguyên');
	assert.equal(fake.rollbacks, 1);
	assert.deepEqual(events, []);

	// Giấy còn ⇒ chạy lại tìm được lượt ghi danh, dọn được CME
	assert.deepEqual(await service.removeCertificate('C_REVOKED', 'NV1'), { cme_removed: 1 });
	const cmeDel = fake.written(/DELETE FROM cme_records/);
	assert.equal(cmeDel.length, 1);
	assert.equal(cmeDel[0].inputs.enrollment_id, 'E2');
	assert.equal(fake.written(/DELETE FROM certificates/).length, 1);
	// cùng 1 giao dịch, CME trước giấy
	const order = fake.log
		.filter((e) => /DELETE FROM (cme_records|certificates)/.test(e.text))
		.slice(-2);
	assert.deepEqual(
		order.map((e) => e.text.match(/DELETE FROM (\w+)/)[1]),
		['cme_records', 'certificates'],
	);
	assert.equal(order[0].scope, order[1].scope);
	assert.notEqual(order[0].scope, 'pool');
	assert.deepEqual(events, ['certificate', 'cme_record']);
});

test('lỗi 3: xóa giấy lỗi sau khi đã xóa CME ⇒ hoàn tác cả bước CME', async () => {
	reset();
	fake.failOnce(/DELETE FROM certificates/);
	await assert.rejects(service.removeCertificate('C_REVOKED', 'NV1'), /lỗi giả lập/);
	assert.equal(fake.written(/DELETE FROM cme_records/).length, 0);
	assert.equal(fake.written(/DELETE FROM certificates/).length, 0);
});
