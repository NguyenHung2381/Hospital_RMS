// Người dùng trên máy + xoá dữ liệu trên máy (attendanceDevices/deviceDataService) với CSDL giả.
require('../../scripts/lib/static-check-env');
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const S = {
	device: null,
	pending: [],
	pinRows: [],
	desired: [],
	peopleRows: [],
};
const log = install(async (text) => {
	if (text.includes('FROM attendance_devices WHERE id = @id')) return S.device ? [S.device] : [];
	if (text.includes("status IN ('pending', 'sent')") && text.includes('SELECT kind'))
		return S.pending;
	if (text.includes('LEFT JOIN attendance_device_users u ON u.device_id = @id AND u.pin = j.value'))
		return S.pinRows;
	if (text.includes('FROM trainees t') && text.includes('is_active')) return S.desired;
	if (text.includes('WITH pins AS')) return S.peopleRows;
	if (text.includes('AS people_updated_at'))
		return [
			{
				people_updated_at: null,
				last_check_sent_at: null,
				received_punches: 0,
				last_received_at: null,
			},
		];
	if (text.includes('INSERT INTO attendance_device_blocks') && text.includes('RETURNING'))
		return S.desired.map((d) => ({ trainee_id: d.trainee_id }));
	return [];
});
require('../../src/modules/attendanceDevices/deviceSettings').getDeviceSettings = async () => ({
	cleanupDays: 30,
	fpSync: true,
	earlyMin: 30,
	lateAfterMin: 15,
});
const svc = require('../../src/modules/attendanceDevices/deviceDataService');

const DEVICE = {
	id: 3,
	serial_no: 'ABC123',
	name: 'Máy tầng 1',
	status: 'active',
	purpose: 'training',
	push_version: '2.4.1',
	online: true,
};
const reset = (o = {}) => {
	S.device = { ...DEVICE, ...o };
	S.pending = [];
	S.pinRows = [];
	S.desired = [];
	log.length = 0;
};
const queued = () =>
	log
		.filter((q) => q.text.includes('INSERT INTO attendance_device_commands'))
		.flatMap((q) => JSON.parse(q.inputs.rows));
const ran = (re) => log.some((q) => re.test(q.text));

test('personState: đang xoá > đã chặn (không còn trên máy) > đang đẩy > không thấy lần lấy gần nhất', () => {
	assert.equal(svc.personState({ deleting: true, blocked: true }), 'deleting');
	assert.equal(svc.personState({ blocked: true, on_device: false, managed: false }), 'blocked');
	assert.equal(svc.personState({ blocked: true, on_device: true }), 'ok');
	assert.equal(svc.personState({ pushing: true }), 'pushing');
	assert.equal(svc.personState({ stale: true }), 'stale');
	assert.equal(svc.personState({}), 'ok');
});

test('listPeople: khớp học viên / mã cũ đã ghép / cán bộ, gộp ngón vân tay, trạng thái lệnh đang chờ', async () => {
	reset();
	S.pending = [
		{ kind: 'user_delete', trainee_id: null, command: 'DATA DELETE USERINFO PIN=777' },
		{ kind: 'user_upsert', trainee_id: 'HV20260044', command: 'DATA UPDATE USERINFO PIN=20260044' },
		{ kind: 'clear_log', trainee_id: null, command: 'CLEAR LOG' },
	];
	S.desired = [{ trainee_id: 'HV20260042', full_name: 'A' }];
	S.peopleRows = [
		{
			pin: '1',
			device_name: 'ADMIN',
			privilege: 14,
			finger_indexes: [0],
			on_device: true,
			staff_name: 'Cán bộ',
		},
		{
			pin: '20260042',
			device_name: 'A',
			privilege: 0,
			finger_indexes: [6],
			on_device: true,
			managed_trainee_id: 'HV20260042',
			fp_hashes: '{"6":"x","7":"y"}',
			trainee_id: 'HV20260042',
			trainee_name: 'A',
		},
		{
			pin: '20260044',
			on_device: false,
			trainee_id: 'HV20260044',
			trainee_name: 'B',
			finger_indexes: [],
		},
		{
			pin: '555',
			on_device: true,
			linked_trainee_id: 'HV20260042',
			trainee_id: 'HV20260042',
			finger_indexes: [],
		},
		{
			pin: '20260001',
			on_device: false,
			trainee_id: 'HV20260001',
			blocked_at: '2026-11-30',
			finger_indexes: [],
		},
		{ pin: '777', on_device: true, finger_indexes: [1, 2] },
	];
	const r = await svc.listPeople(3);
	const by = Object.fromEntries(r.people.map((p) => [p.pin, p]));
	assert.equal(by['1'].is_admin, true);
	assert.equal(by['1'].match, null);
	assert.equal(by['1'].staff_name, 'Cán bộ');
	assert.equal(by['20260042'].managed, true);
	assert.equal(by['20260042'].fingers, 2, 'gộp ngón máy gửi + ngón hệ thống đã chép');
	assert.equal(by['20260042'].wanted, true);
	assert.equal(by['20260044'].state, 'pushing');
	assert.equal(by['555'].match, 'linked');
	assert.equal(by['555'].wanted, false, 'mã cũ đã ghép không tính là học viên cần có');
	assert.equal(by['20260001'].state, 'blocked');
	assert.equal(by['777'].state, 'deleting');
	assert.equal(r.clear_log_pending, true);
	assert.equal(r.clear_data_pending, false);
	assert.equal(r.device.online, true);
});

test('deletePeople: học viên ⇒ chặn đồng bộ + lệnh gắn học viên; mã cũ đã ghép / mã lạ ⇒ chỉ xoá mã', async () => {
	reset();
	S.pinRows = [
		{ pin: '20260042', managed: 'HV20260042', linked: null, hv: 'HV20260042' },
		{ pin: '20260099', managed: null, linked: null, hv: 'HV20260099' },
		{ pin: '777', managed: null, linked: 'HV20260001', hv: null },
		{ pin: '12', managed: null, linked: null, hv: null },
	];
	const r = await svc.deletePeople(3, ['20260042', '20260099', '777', '12', '12'], 'NV1');
	assert.deepEqual(r, { queued: 4, blocked: 2, skipped: 0 });
	const cmds = queued();
	assert.deepEqual(
		cmds.map((c) => [c.kind, c.trainee_id, c.command]),
		[
			['user_delete', 'HV20260042', 'DATA DELETE USERINFO PIN=20260042'],
			['user_delete', 'HV20260099', 'DATA DELETE USERINFO PIN=20260099'],
			['user_delete', null, 'DATA DELETE USERINFO PIN=777'],
			['user_delete', null, 'DATA DELETE USERINFO PIN=12'],
		],
	);
	const block = log.find((q) => q.text.includes('INSERT INTO attendance_device_blocks'));
	assert.deepEqual(JSON.parse(block.inputs.ids), ['HV20260042', 'HV20260099']);
	assert.ok(ran(/status = 'cancelled'[\s\S]*user_upsert/), 'huỷ lệnh thêm / chép vân tay còn chờ');
	assert.ok(ran(/^COMMIT$/));
});

test('deletePeople: mã đang chờ xoá thì bỏ qua; máy cũ dùng DATA DEL_USER', async () => {
	reset({ push_version: null });
	S.pending = [{ kind: 'user_delete', trainee_id: null, command: 'DATA DEL_USER PIN=12' }];
	S.pinRows = [
		{ pin: '12', managed: null, linked: null, hv: null },
		{ pin: '13', managed: null, linked: null, hv: null },
	];
	const r = await svc.deletePeople(3, ['12', '13'], 'NV1');
	assert.deepEqual(r, { queued: 1, blocked: 0, skipped: 1 });
	assert.equal(queued()[0].command, 'DATA DEL_USER PIN=13');
	assert.ok(!ran(/INSERT INTO attendance_device_blocks/));
});

test('deletePeople: chặn khi máy mất kết nối / đang tắt / đang chờ xoá sạch / mã sai', async () => {
	reset({ online: false });
	await assert.rejects(svc.deletePeople(3, ['12'], 'NV1'), /mất kết nối/);
	reset({ status: 'disabled' });
	await assert.rejects(svc.deletePeople(3, ['12'], 'NV1'), /chưa được duyệt hoặc đang tắt/);
	reset();
	S.pending = [{ kind: 'clear_data', trainee_id: null, command: 'CLEAR DATA' }];
	await assert.rejects(svc.deletePeople(3, ['12'], 'NV1'), /xoá sạch/);
	reset();
	await assert.rejects(svc.deletePeople(3, ['bad pin'], 'NV1'), /không hợp lệ/);
	await assert.rejects(svc.deletePeople(3, [], 'NV1'), /ít nhất 1/);
	assert.equal(queued().length, 0);
});

test('clearLog: xếp CLEAR LOG; không cho khi đang kéo lượt chấm cũ / đã có lệnh xoá', async () => {
	reset();
	assert.deepEqual(await svc.clearLog(3, 'NV1'), { queued: 1 });
	assert.deepEqual(
		queued().map((c) => [c.kind, c.command]),
		[['clear_log', 'CLEAR LOG']],
	);
	reset();
	S.pending = [{ kind: 'query_attlog', trainee_id: null, command: 'DATA QUERY ATTLOG' }];
	await assert.rejects(svc.clearLog(3, 'NV1'), /kéo lượt chấm/);
	reset();
	S.pending = [{ kind: 'clear_log', trainee_id: null, command: 'CLEAR LOG' }];
	await assert.rejects(svc.clearLog(3, 'NV1'), /đang chờ/);
	reset({ online: false });
	await assert.rejects(svc.clearLog(3, 'NV1'), /mất kết nối/);
});

test('clearData: phải gõ đúng tên máy; huỷ lệnh người dùng còn chờ; chặn học viên nếu chọn', async () => {
	reset();
	await assert.rejects(svc.clearData(3, { confirm: 'máy tầng 1' }, 'NV1'), /Gõ đúng tên máy/);
	assert.equal(queued().length, 0);

	reset();
	const r = await svc.clearData(3, { confirm: ' Máy tầng 1 ' }, 'NV1');
	assert.deepEqual(r, { queued: 1, blocked: 0 });
	assert.deepEqual(
		queued().map((c) => [c.kind, c.command]),
		[['clear_data', 'CLEAR DATA']],
	);
	const cancel = log.find((q) => q.text.includes("SET status = 'cancelled'"));
	assert.deepEqual(JSON.parse(cancel.inputs.kinds), [
		'user_upsert',
		'fp_upsert',
		'user_delete',
		'clear_log',
	]);
	assert.ok(!ran(/INSERT INTO attendance_device_blocks/));

	reset({ name: null });
	S.desired = [
		{ trainee_id: 'HV20260001', full_name: 'A' },
		{ trainee_id: 'HV20260002', full_name: 'B' },
	];
	const r2 = await svc.clearData(3, { confirm: 'ABC123', blockTrainees: true }, 'NV1');
	assert.deepEqual(r2, { queued: 1, blocked: 2 });
	const block = log.find((q) => q.text.includes('INSERT INTO attendance_device_blocks'));
	assert.deepEqual(JSON.parse(block.inputs.ids), ['HV20260001', 'HV20260002']);
});
