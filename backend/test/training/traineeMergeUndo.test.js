// Hoàn tác gộp học viên (traineeMergeUndoService): chọn trường trả về, lý do chặn, thứ tự ghi
// (hồ sơ giữ lại trả CCCD trước khi mở lại hồ sơ bị gộp), chuyển ngược dữ liệu, gỡ mã ghép tạm,
// đánh dấu undone_at — trong 1 transaction.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let handler = () => [];
const log = install(async (text, inputs) => handler(text, inputs));

const personService = require('../../src/modules/persons/personService');
const synced = [];
personService.syncPerson = async (_src, id) => {
	synced.push(id);
	return null;
};

const {
	planKeep,
	undoMerge,
	previewUndo,
} = require('../../src/modules/training/trainees/traineeMergeUndoService');

const MERGED_AT = new Date('2026-11-30T10:00:00Z');

const trainee = (over) => ({
	id: 'HV20260001',
	full_name: 'Nguyễn Văn A',
	dob: new Date('1990-01-02T00:00:00Z'),
	national_id: null,
	phone: null,
	user_id: null,
	account_granted: false,
	account_granted_at: null,
	staff_user_id: null,
	is_employee: false,
	is_active: true,
	hidden_at: null,
	merged_into_id: null,
	...over,
});

// Ảnh chụp jsonb: Date → chuỗi ISO
const snap = (t) => JSON.parse(JSON.stringify(t));

const keepBefore = trainee({ id: 'HV20260001', phone: '0900000001' });
const source = trainee({
	id: 'HV20260002',
	national_id: '012345678901',
	user_id: 'U2',
	account_granted: true,
	phone: '0900000002',
});
// Lúc gộp chọn SĐT của hồ sơ bị gộp
const keepAfter = {
	...snap(keepBefore),
	phone: '0900000002',
	national_id: '012345678901',
	user_id: 'U2',
	account_granted: true,
};
const moved = {
	enrollments: ['EN1'],
	documents: ['TD1'],
	files: ['TF1'],
	fingers: [3],
	punches: [101],
	pin_links: [{ device_id: 1, pin: '777' }],
	device_pins: [{ device_id: 1, pin: '20260002' }],
	account: true,
	keep_after: keepAfter,
	manual_before: { kept: null, merged: '2026-12-31' },
	custom_before: { kept: { a: 1 } },
};
const logRow = (over = {}) => ({
	id: 7,
	kept_id: 'HV20260001',
	merged_id: 'HV20260002',
	merged_at: MERGED_AT,
	undone_at: null,
	merged_snapshot: JSON.stringify(snap(source)),
	kept_before: JSON.stringify(snap(keepBefore)),
	moved_json: JSON.stringify(moved),
	...over,
});

// Hiện tại: hồ sơ giữ lại = ngay sau khi gộp, hồ sơ bị gộp đang ẩn
const keepNow = (over) =>
	trainee({ ...keepAfter, dob: keepBefore.dob, account_granted_at: null, ...over });
const sourceNow = trainee({
	...source,
	national_id: null,
	user_id: null,
	account_granted: false,
	is_active: false,
	hidden_at: MERGED_AT,
	merged_into_id: 'HV20260001',
});

const undoHandler =
	({ rows = [logRow()], trainees = [keepNow(), sourceNow], later = [], holders = [] } = {}) =>
	(text) => {
		if (/FROM trainee_merge_log l WHERE \(l\.kept_id, l\.merged_at\)/.test(text)) return rows;
		if (/SELECT \* FROM trainees WHERE id IN/.test(text)) return trainees;
		if (/merged_at > @at AND undone_at IS NULL/.test(text)) return later;
		if (/AS v FROM trainees/.test(text)) return holders;
		if (/created_at > @at/.test(text)) return [{ enrollments: 0, documents: 0 }];
		return [];
	};

test('planKeep: trả trường chưa bị sửa sau khi gộp, giữ trường đã sửa; nhật ký cũ trả hết', () => {
	const before = { phone: '1', email: null, is_active: true };
	const after = { phone: '2', email: 'a@x.vn', is_active: true };
	const current = { phone: '2', email: 'b@x.vn', is_active: true };
	const p = planKeep(current, before, after);
	assert.deepEqual(p.set, { phone: '1' });
	assert.deepEqual(p.kept, ['email']);
	const old = planKeep(current, before, null);
	assert.deepEqual(old.set, { phone: '1', email: null });
	assert.deepEqual(old.kept, []);
});

test('planKeep: ngày trong ảnh chụp (chuỗi ISO) so được với Date đọc từ DB', () => {
	const p = planKeep(
		{ dob: new Date('1990-01-02T00:00:00Z'), account_granted: false },
		{ dob: '1990-01-02T00:00:00.000Z', account_granted: false },
		null,
	);
	assert.deepEqual(p.set, {});
});

test('hoàn tác: trả hồ sơ giữ lại TRƯỚC khi mở lại hồ sơ bị gộp, chuyển ngược dữ liệu, gỡ mã ghép tạm', async () => {
	handler = undoHandler();
	synced.length = 0;
	const from = log.length;
	const out = await undoMerge(7, { dismiss: true }, 'ADMIN');
	const tail = log.slice(from);
	const idx = (re) => tail.findIndex((q) => re.test(q.text));

	assert.deepEqual(out, { kept_id: 'HV20260001', restored_ids: ['HV20260002'], kept_fields: [] });
	assert.ok(idx(/FOR UPDATE/) >= 0, 'khóa dòng');

	const keepIdx = idx(/UPDATE trainees SET .*national_id = @national_id.*WHERE id = @k/s);
	const reopenIdx = idx(/UPDATE trainees SET hidden_at = NULL/);
	assert.ok(keepIdx >= 0 && reopenIdx > keepIdx, 'hồ sơ giữ lại trả CCCD trước');
	const keepUpd = tail[keepIdx];
	assert.equal(keepUpd.inputs.national_id, null);
	assert.equal(keepUpd.inputs.user_id, null);
	assert.equal(keepUpd.inputs.account_granted, false);
	assert.equal(keepUpd.inputs.phone, '0900000001');
	const reopen = tail[reopenIdx];
	assert.equal(reopen.inputs.s, 'HV20260002');
	assert.equal(reopen.inputs.national_id, '012345678901');
	assert.equal(reopen.inputs.user_id, 'U2');
	assert.equal(reopen.inputs.is_active, true);

	for (const re of [
		/UPDATE course_enrollments SET trainee_id = @s WHERE trainee_id = @k/,
		/UPDATE trainee_documents SET trainee_id = @s/,
		/UPDATE training_files SET entity_id = @s .*entity_type = 'trainee_document'/s,
		/UPDATE trainee_fingerprints SET trainee_id = @s .*finger_index IN/s,
		/UPDATE attendance_punches SET trainee_id = @s WHERE trainee_id = @k AND id IN/,
		/UPDATE attendance_punches SET trainee_id = @s WHERE trainee_id = @k AND \(device_id, pin\)/,
		/UPDATE attendance_device_pin_links SET trainee_id = @s/,
		/DELETE FROM attendance_device_pin_links WHERE trainee_id = @k/,
		/INSERT INTO attendance_device_manual .*VALUES \(@s/s,
		/DELETE FROM attendance_device_manual WHERE trainee_id = @k/,
		/UPDATE form_custom_values SET data = CAST\(@data AS jsonb\)/,
		/WITH RECURSIVE d AS/,
		/UPDATE trainee_merge_log SET undone_at/,
		/INSERT INTO trainee_duplicate_dismissals/,
	])
		assert.ok(idx(re) >= 0, `thiếu câu ${re}`);
	const del = tail[idx(/DELETE FROM attendance_device_pin_links/)];
	assert.deepEqual(JSON.parse(del.inputs.pairs), [{ device_id: 1, pin: '20260002' }]);
	assert.equal(tail.at(-1).text, 'COMMIT');
	assert.deepEqual(synced, ['HV20260001', 'HV20260002']);
});

test('hoàn tác: trường hồ sơ giữ lại sửa sau khi gộp thì giữ nguyên', async () => {
	handler = undoHandler({ trainees: [keepNow({ phone: '0911111111' }), sourceNow] });
	const from = log.length;
	const out = await undoMerge(7, {}, 'ADMIN');
	const keepUpd = log
		.slice(from)
		.find((q) => /UPDATE trainees SET .*WHERE id = @k/s.test(q.text) && 'national_id' in q.inputs);
	assert.ok(!('phone' in keepUpd.inputs));
	assert.deepEqual(out.kept_fields, ['phone']);
	assert.ok(!log.slice(from).some((q) => /trainee_duplicate_dismissals/.test(q.text)));
});

test('chặn: đã hoàn tác / còn lần gộp sau / hồ sơ giữ lại đã gộp tiếp — rollback, không ghi gì', async () => {
	for (const opts of [
		{ rows: [logRow({ undone_at: new Date() })] },
		{ later: [{ merged_at: new Date('2026-12-01T00:00:00Z') }] },
		{
			trainees: [keepNow({ hidden_at: new Date(), merged_into_id: 'HV20260009' }), sourceNow],
		},
	]) {
		handler = undoHandler(opts);
		const from = log.length;
		await assert.rejects(undoMerge(7, {}, 'ADMIN'), (e) => e.statusCode === 409);
		const tail = log.slice(from);
		assert.ok(tail.some((q) => q.text === 'ROLLBACK'));
		assert.ok(!tail.some((q) => /^\s*UPDATE trainees SET/.test(q.text)));
	}
});

test('xem trước: CCCD của hồ sơ bị gộp nay thuộc hồ sơ khác → lý do chặn; liệt kê trường đổi', async () => {
	handler = undoHandler({
		holders: [{ id: 'HV20260005', full_name: 'Trần B', v: '012345678901' }],
	});
	const out = await previewUndo(7);
	assert.match(out.blockers.join(' '), /CCCD.*Trần B \(HV20260005\)/);
	assert.equal(out.merged[0].restore.enrollments, 1);
	assert.equal(out.merged[0].restore.account, true);
	const fields = out.field_changes.map((c) => c.field).sort();
	assert.deepEqual(fields, ['account_granted', 'national_id', 'phone', 'user_id']);
});

test('nhật ký cũ (không có keep_after): cảnh báo, không đụng trường tùy chỉnh / hạn trên máy', async () => {
	const { keep_after: _a, manual_before: _m, custom_before: _c, ...oldMoved } = moved;
	handler = undoHandler({ rows: [logRow({ moved_json: JSON.stringify(oldMoved) })] });
	const out = await previewUndo(7);
	assert.match(out.warnings.join(' '), /cách cũ/);
	const from = log.length;
	await undoMerge(7, {}, 'ADMIN');
	const tail = log.slice(from);
	assert.ok(!tail.some((q) => /form_custom_values|attendance_device_manual/.test(q.text)));
	assert.equal(tail.at(-1).text, 'COMMIT');
});
