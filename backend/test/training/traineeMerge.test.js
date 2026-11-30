// Gộp học viên trùng (traineeMergeService): nhóm nghi trùng, chọn giá trị trường, chặn khi
// 2 tài khoản / cùng ghi danh 1 khóa, thứ tự ghi (bỏ CCCD hồ sơ bị gộp trước khi gán cho hồ
// sơ giữ lại — UNIQUE), chuyển dữ liệu và ghi nhật ký trong 1 transaction.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let handler = () => [];
const log = install(async (text, inputs) => handler(text, inputs));

const personService = require('../../src/modules/persons/personService');
personService.syncPerson = async () => null;

const {
	groupPairs,
	resolveFields,
	merge,
	preview,
	listDuplicates,
} = require('../../src/modules/training/trainees/traineeMergeService');

const member = (over) => ({
	id: 'HV20260001',
	full_name: 'Nguyễn Văn A',
	dob: new Date('1990-01-02T00:00:00Z'),
	national_id: null,
	phone: null,
	email: null,
	notes: null,
	user_id: null,
	staff_user_id: null,
	hidden_at: null,
	is_active: true,
	is_employee: false,
	account_granted: false,
	account_granted_at: null,
	created_at: new Date('2026-01-01T00:00:00Z'),
	enrollment_count: 0,
	document_count: 0,
	fingerprint_count: 0,
	...over,
});

// handler giả cho 1 lượt gộp: members = các dòng trainees, conflicts = khóa trùng ghi danh
const mergeHandler =
	(members, conflicts = []) =>
	(text) => {
		if (/HAVING COUNT\(DISTINCT e\.trainee_id\)/.test(text)) return conflicts;
		if (/LEFT JOIN users au ON au\.id = t\.user_id/.test(text)) return members;
		if (/RETURNING/.test(text) && /course_enrollments/.test(text)) return [{ id: 'EN1' }];
		return [];
	};

test('groupPairs: các cặp nối nhau thành 1 nhóm, gom lý do của cùng 1 cặp', () => {
	const groups = groupPairs([
		{ a_id: 'A', b_id: 'B', reason: 'NAME_DOB' },
		{ a_id: 'A', b_id: 'B', reason: 'NAME_PHONE' },
		{ a_id: 'B', b_id: 'C', reason: 'PHONE_DOB' },
		{ a_id: 'X', b_id: 'Y', reason: 'NAME_EMAIL' },
	]);
	assert.equal(groups.length, 2);
	const abc = groups.find((g) => g.ids.includes('A'));
	assert.deepEqual(abc.ids, ['A', 'B', 'C']);
	assert.deepEqual(abc.pairs.find((p) => p.b_id === 'B').reasons, ['NAME_DOB', 'NAME_PHONE']);
});

test('resolveFields: giữ giá trị hồ sơ giữ lại, trống thì lấy hồ sơ bị gộp; chọn tay thắng; ghép ghi chú', () => {
	const keep = member({ id: 'K', phone: '0900000001', email: '', notes: 'Ghi chú 1' });
	const src = member({
		id: 'S',
		phone: '0900000002',
		email: 'a@x.vn',
		national_id: '012345678901',
		notes: 'Ghi chú 2',
	});
	const auto = resolveFields(keep, [src]);
	assert.equal(auto.phone, '0900000001');
	assert.equal(auto.email, 'a@x.vn');
	assert.equal(auto.national_id, '012345678901');
	assert.equal(auto.notes, 'Ghi chú 1\nGhi chú 2');
	const picked = resolveFields(keep, [src], { phone: 'S', notes: 'K' });
	assert.equal(picked.phone, '0900000002');
	assert.equal(picked.notes, 'Ghi chú 1');
});

test('chặn gộp khi 2 hồ sơ cùng có tài khoản đăng nhập — rollback, không ghi gì', async () => {
	handler = mergeHandler([
		member({ id: 'HV20260001', user_id: 'U1' }),
		member({ id: 'HV20260002', user_id: 'U2' }),
	]);
	const from = log.length;
	await assert.rejects(
		merge({ keep_id: 'HV20260001', merge_ids: ['HV20260002'] }, 'ADMIN'),
		(e) => e.statusCode === 409 && /tài khoản đăng nhập/.test(e.message),
	);
	const tail = log.slice(from);
	assert.ok(tail.some((q) => q.text === 'ROLLBACK'));
	assert.ok(!tail.some((q) => /^\s*UPDATE trainees SET/.test(q.text)));
});

test('chặn gộp khi 2 hồ sơ cùng ghi danh 1 khóa', async () => {
	handler = mergeHandler(
		[member({ id: 'HV20260001' }), member({ id: 'HV20260002' })],
		[
			{
				course_id: 'C1',
				program_id: null,
				course_name: 'ĐTLT đợt 1',
				program_name: null,
				trainee_ids: 'HV20260001,HV20260002',
			},
		],
	);
	await assert.rejects(
		merge({ keep_id: 'HV20260001', merge_ids: ['HV20260002'] }, 'ADMIN'),
		(e) => e.statusCode === 409 && /ĐTLT đợt 1/.test(e.message),
	);
});

test('gộp: chuyển dữ liệu, ẩn hồ sơ bị gộp (bỏ CCCD) TRƯỚC khi gán CCCD cho hồ sơ giữ lại, chuyển tài khoản', async () => {
	handler = mergeHandler([
		member({ id: 'HV20260001', created_at: new Date('2026-01-01T00:00:00Z') }),
		member({
			id: 'HV20260002',
			national_id: '012345678901',
			user_id: 'U2',
			account_granted: true,
			created_at: new Date('2026-02-01T00:00:00Z'),
		}),
	]);
	const from = log.length;
	const out = await merge(
		{ keep_id: 'HV20260001', merge_ids: ['HV20260002', 'HV20260001'] },
		'ADMIN',
	);
	const tail = log.slice(from);
	const idx = (re) => tail.findIndex((q) => re.test(q.text));

	assert.deepEqual(out.merged_ids, ['HV20260002']);
	assert.equal(out.moved.HV20260002.enrollments, 1);
	assert.equal(out.moved.HV20260002.account, true);
	assert.ok(idx(/FOR UPDATE/) >= 0, 'khóa dòng trước khi gộp');
	for (const re of [
		/UPDATE course_enrollments SET trainee_id = @k/,
		/UPDATE trainee_documents SET trainee_id = @k/,
		/UPDATE training_files SET entity_id = @k/,
		/UPDATE trainee_fingerprints SET trainee_id = @k/,
		/UPDATE attendance_punches SET trainee_id = @k/,
		/INSERT INTO attendance_device_pin_links/,
		/INSERT INTO form_custom_values/,
		/INSERT INTO trainee_merge_log/,
	])
		assert.ok(idx(re) >= 0, `thiếu câu ${re}`);

	const hideIdx = idx(/merged_into_id = @k,\s+national_id = NULL/);
	const keepIdx = idx(/UPDATE trainees SET full_name = @full_name/);
	assert.ok(hideIdx >= 0 && keepIdx > hideIdx, 'bỏ CCCD hồ sơ bị gộp trước');
	const hide = tail[hideIdx];
	assert.match(hide.text, /hidden_at = .*is_active = false/s);
	assert.equal(hide.inputs.s, 'HV20260002');
	const keepUpd = tail[keepIdx];
	assert.equal(keepUpd.inputs.national_id, '012345678901');
	assert.equal(keepUpd.inputs.user_id, 'U2');
	assert.equal(keepUpd.inputs.account_granted, true);
	// Nhật ký đủ để hoàn tác: hồ sơ giữ lại sau khi gộp, hạn trên máy + trường tùy chỉnh trước đó
	const logged = JSON.parse(tail[idx(/INSERT INTO trainee_merge_log/)].inputs.moved);
	assert.equal(logged.keep_after.national_id, '012345678901');
	assert.equal(logged.keep_after.user_id, 'U2');
	assert.deepEqual(logged.manual_before, { kept: null, merged: null });
	assert.deepEqual(logged.custom_before, { kept: null });
	assert.equal(tail.at(-1).text, 'COMMIT');
});

test('gộp: fields chỉ nhận trường hợp lệ và mã thuộc các hồ sơ đang gộp', async () => {
	await assert.rejects(
		merge(
			{ keep_id: 'HV20260001', merge_ids: ['HV20260002'], fields: { password: 'HV20260002' } },
			'A',
		),
		(e) => e.statusCode === 400,
	);
	await assert.rejects(
		merge(
			{ keep_id: 'HV20260001', merge_ids: ['HV20260002'], fields: { phone: 'HV20269999' } },
			'A',
		),
		(e) => e.statusCode === 400,
	);
});

test('xem trước: trường khác nhau, cảnh báo CCCD khác nhau, che CCCD khi thiếu quyền', async () => {
	handler = mergeHandler([
		member({ id: 'HV20260001', national_id: '012345678901', phone: '0900000001' }),
		member({ id: 'HV20260002', national_id: '098765432109', phone: '0900000001', user_id: 'U2' }),
	]);
	const out = await preview(['HV20260001', 'HV20260002'], null);
	assert.deepEqual(Object.keys(out.field_choices), ['national_id']);
	assert.ok(out.field_choices.national_id.every((c) => c.value.startsWith('••••')));
	assert.ok(out.members.every((m) => m.national_id.startsWith('••••')));
	assert.equal(out.blockers.length, 0);
	assert.match(out.warnings.join(' '), /CCCD khác nhau/);
	// Hồ sơ có tài khoản được gợi ý giữ lại
	assert.equal(out.suggested_keep_id, 'HV20260002');
});

test('danh sách nghi trùng: bỏ cặp đã đánh dấu khác người, nhóm cùng tên + ngày sinh', async () => {
	handler = (text) => {
		if (/trainee_duplicate_dismissals/.test(text))
			return [{ a_id: 'HV20260001', b_id: 'HV20260002', reason: 'NAME_DOB' }];
		if (/LEFT JOIN users au/.test(text))
			return [member({ id: 'HV20260001' }), member({ id: 'HV20260002', enrollment_count: 2 })];
		return [];
	};
	const from = log.length;
	const out = await listDuplicates(null);
	const q = log.slice(from).find((x) => /trainee_duplicate_dismissals/.test(x.text));
	assert.match(q.text, /unaccent/);
	assert.match(q.text, /NOT EXISTS \(SELECT 1 FROM trainee_duplicate_dismissals/);
	assert.equal(out.total, 1);
	assert.deepEqual(out.groups[0].reasons, ['NAME_DOB']);
	assert.equal(out.groups[0].suggested_keep_id, 'HV20260002');
});
