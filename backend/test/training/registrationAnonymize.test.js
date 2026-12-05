// Ẩn danh 1 lượt đăng ký khóa học (registrationAnonymizeService, CSDL giả):
//   - xóa câu trả lời trường tùy chỉnh của form; hồ sơ học viên do chính đơn sinh ra ⇒ xóa thông
//     tin cá nhân + giấy tờ còn lại, gỡ person SAU commit; file trên đĩa xóa SAU commit
//   - hồ sơ học viên có sẵn / còn lượt ghi danh khác (câu chọn không trả dòng) ⇒ không đụng
//   - dọn file hồ sơ của lượt ghi danh đã bị xóa (file mồ côi)
process.env.JWT_SECRET = 'test-secret';
process.env.TOTP_ENC_KEY = 'a'.repeat(64);
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const state = { traineeRow: null, orphans: [] };
const log = install(async (text, inputs) => {
	if (/FOR UPDATE OF r, e/.test(text))
		return [
			{
				enrollment_id: 'DK1',
				source: 'external',
				anonymized_at: null,
				status: 'pending',
				trainee_id: 'HV1',
			},
		];
	if (/AS other_registration/.test(text))
		return [{ other_registration: false, active_trainee: false }];
	if (/FROM course_registration_files WHERE enrollment_id/.test(text))
		return [{ kind: 'id_card', file_id: null, trainee_document_id: 'TD1' }];
	if (/DELETE FROM trainee_documents/.test(text)) return [{ file_id: `F-${inputs.id}` }];
	if (/FROM training_files WHERE id = @id/.test(text))
		return [{ id: inputs.id, file_url: `/uploads/training/trainee_document/${inputs.id}.pdf` }];
	if (/SELECT id FROM training_files WHERE entity_type/.test(text))
		return [{ id: `OWN-${inputs.id}` }];
	if (/FROM trainees t/.test(text)) return state.traineeRow ? [state.traineeRow] : [];
	if (/SELECT id FROM trainee_documents WHERE trainee_id/.test(text)) return [{ id: 'TD2' }];
	if (/SELECT DISTINCT f.entity_id/.test(text))
		return state.orphans.map((entity_id) => ({ entity_id }));
	return [];
});

const removed = [];
require('../../src/utils/uploadPaths').removeUploadedFile = (u) => {
	removed.push({ u, afterCommit: log.some((l) => l.text === 'COMMIT') });
};
require('../../src/modules/events/eventService').broadcast = () => {};
const personService = require('../../src/modules/persons/personService');
const released = [];
personService.releasePerson = async (...a) => {
	released.push({ a, afterCommit: log.some((l) => l.text === 'COMMIT') });
};
const anonymizer = require('../../src/modules/training/registration/registrationAnonymizeService');

const reset = () => {
	log.length = 0;
	removed.length = 0;
	released.length = 0;
};
const has = (re) => log.some((l) => re.test(l.text));

test('ẩn danh: xóa trường tùy chỉnh; hồ sơ học viên do đơn sinh ra ⇒ xóa thông tin, giấy tờ, gỡ person sau commit', async () => {
	reset();
	state.traineeRow = { id: 'HV1', person_id: 'PS1', avatar_url: null };
	const r = await anonymizer.anonymize('DK1', { actorId: 'U1', reason: 'thử' });
	assert.equal(r.anonymized, true);
	assert.equal(r.trainee_anonymized, true);

	const fcv = log.find((l) => /DELETE FROM form_custom_values/.test(l.text));
	assert.ok(fcv, 'phải xóa câu trả lời trường tùy chỉnh');
	assert.equal(fcv.inputs.form_key, 'course_registration');
	assert.equal(fcv.inputs.record_id, 'DK1');

	// chỉ chọn hồ sơ do luồng công khai tạo, chưa có tài khoản, không lượt ghi danh khác
	const pick = log.find((l) => /FROM trainees t/.test(l.text));
	assert.match(pick.text, /created_by IS NULL/);
	assert.match(pick.text, /user_id IS NULL/);
	assert.match(pick.text, /e\.id <> @id/);

	const upd = log.find((l) => /UPDATE trainees/.test(l.text));
	assert.ok(upd);
	for (const col of [
		'national_id = NULL',
		'phone = NULL',
		'ethnicity = NULL',
		'notes = NULL',
		'person_id = NULL',
	])
		assert.ok(upd.text.includes(col), col);
	// tên rỗng — job gắn person bỏ qua dòng tên rỗng
	assert.match(upd.text, /full_name = ''/);

	// giấy tờ của đơn + giấy tờ còn lại của hồ sơ học viên + file hồ sơ nội bộ, xóa sau commit
	assert.ok(removed.length >= 3);
	assert.ok(removed.every((x) => x.afterCommit));
	assert.deepEqual(
		released.map((x) => x.a),
		[['trainees', 'HV1', 'PS1']],
	);
	assert.ok(released[0].afterCommit);
});

test('ẩn danh: hồ sơ học viên có sẵn / còn lượt ghi danh khác ⇒ không đụng, không gỡ person', async () => {
	reset();
	state.traineeRow = null;
	const r = await anonymizer.anonymize('DK1', { actorId: null, reason: 'thử' });
	assert.equal(r.anonymized, true);
	assert.equal(r.trainee_anonymized, false);
	assert.equal(has(/UPDATE trainees/), false);
	assert.equal(has(/SELECT id FROM trainee_documents WHERE trainee_id/), false);
	assert.equal(released.length, 0);
	assert.ok(has(/DELETE FROM form_custom_values/));
});

test('dọn file mồ côi: chỉ file đủ cũ của lượt không còn tồn tại; đánh dấu xóa, đổi tên, xóa đĩa sau commit', async () => {
	reset();
	state.orphans = ['DK9'];
	const n = await anonymizer.purgeOrphanDossierFiles(50);
	assert.equal(n, 1);
	const q = log.find((l) => /SELECT DISTINCT f.entity_id/.test(l.text));
	assert.match(
		q.text,
		/NOT EXISTS \(SELECT 1 FROM course_enrollments e WHERE e\.id = f\.entity_id\)/,
	);
	assert.match(q.text, /make_interval\(hours => @hours\)/);
	assert.ok(has(/UPDATE training_files SET is_deleted = 'true'/));
	assert.ok(has(/SET file_name = 'da-xoa'/));
	assert.equal(removed.length, 1);
	assert.ok(removed[0].afterCommit);
	state.orphans = [];
});

test('listExpired: khóa không ngày kết thúc lấy buổi học cuối / ngày khai giảng; bỏ khóa mở liên tục; khóa hủy tính từ mốc hủy; lượt lỗi xếp sau', async () => {
	reset();
	await anonymizer.listExpired(new Date(), '2026-01-01', 10, {
		failedJob: 'registration_retention_failed',
	});
	const q = log.find((l) => /FROM course_registrations r/.test(l.text));
	assert.match(q.text, /c\.is_rolling = 'false'/);
	assert.match(
		q.text,
		/COALESCE\(c\.end_date,\s*\(SELECT MAX\(s\.session_date\) FROM class_sessions s/,
	);
	assert.match(q.text, /COALESCE\(c\.cancelled_at, c\.updated_at, c\.created_at\) < @cutoff/);
	assert.match(q.text, /LEFT JOIN job_execution_log f/);
	assert.match(q.text, /ORDER BY f\.run_at NULLS FIRST, r\.created_at/);
	assert.equal(q.inputs.failed_job, 'registration_retention_failed');

	reset();
	await anonymizer.listExpired(new Date(), '2026-01-01', 10);
	const plain = log.find((l) => /FROM course_registrations r/.test(l.text));
	assert.doesNotMatch(plain.text, /job_execution_log/);
});
