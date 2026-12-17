// Điểm danh buổi học của khóa đào tạo (courses/courseAttendanceService) với CSDL giả:
// QR ngắn hạn đúng mục đích, học viên phải thuộc lớp của buổi, 1 thiết bị chỉ điểm danh
// cho 1 người, điểm đã khóa thì không đổi trạng thái, máy chấm công không ghi đè điểm
// danh tay và giữ lần chấm sớm nhất.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-course-attendance-0123456789';
require('../../scripts/lib/static-check-env');
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};

const S = {};
const log = install(async (text, inputs) => {
	if (text.includes('SELECT e.id AS enrollment_id, e.trainee_id')) return S.myEnrollments;
	if (/^SELECT e\.id\s+FROM class_sessions/.test(text.trim()))
		return S.roster.map((id) => ({ id }));
	if (text.includes('a.checkin_device_id = @device_id')) return S.deviceTaken ? [{ x: 1 }] : [];
	if (text.includes('SELECT status, method, checked_in_at FROM attendance'))
		return S.existing[inputs.enrollment_id] ? [S.existing[inputs.enrollment_id]] : [];
	if (text.includes('SELECT enrollment_id, status FROM attendance')) return S.currentStatus;
	if (text.includes('SELECT method, status, checked_in_at, checked_out_at FROM attendance'))
		return S.deviceRow ? [S.deviceRow] : [];
	// Phương thức điểm danh của loại hình (utils/attendanceMethods.forSession)
	if (text.includes('tt.attendance_methods FROM class_sessions'))
		return S.typeMethods === undefined ? [] : [{ id: 'KH1', attendance_methods: S.typeMethods }];
	if (text.includes('AS attendance_mode') && S.mode) return [{ attendance_mode: S.mode }];
	return [];
});
// Cấu hình hệ thống (công tắc phương thức) — không qua bảng system_settings giả
require('../../src/modules/settings/systemSettingService').getValue = async (k) => S.settings[k];

const gradebook = require('../../src/modules/training/courses/gradebookService');
gradebook.lockedEnrollmentIds = async (ids) => new Set(ids.filter((id) => S.locked.includes(id)));
const progress = require('../../src/modules/training/courses/lessonProgressService');
const recomputed = [];
progress.recompute = async (arg) => {
	recomputed.push(arg);
	return 0;
};

const svc = require('../../src/modules/training/courses/courseAttendanceService');
const { signToken } = require('../../src/utils/keys');

const reset = (over = {}) => {
	Object.assign(S, {
		myEnrollments: [{ enrollment_id: 'GD1', trainee_id: 'HV1', full_name: 'Nguyễn Văn A' }],
		roster: ['GD1', 'GD2'],
		deviceTaken: false,
		existing: {}, // enrollment_id → dòng điểm danh đã có { status, method, checked_in_at }
		currentStatus: [],
		locked: [],
		deviceRow: null,
		typeMethods: undefined, // undefined = không thấy buổi; null = loại hình theo hệ thống
		mode: undefined,
		settings: {},
		...over,
	});
	log.length = 0;
	recomputed.length = 0;
};
const writes = () => log.filter((l) => /^\s*(INSERT INTO|UPDATE) attendance/.test(l.text));
const ME = { id: 'U1' };
const qr = (sessionId) =>
	signToken('attendance-qr', { session_id: sessionId, purpose: 'course_attendance_qr' }, '1m');

test('checkInSelf: mã QR sai / ký cho mục đích khác / sai purpose ⇒ 401, không ghi', async () => {
	reset();
	for (const token of [
		'không-phải-jwt',
		signToken('seminar-qr', { session_id: 'BH1', purpose: 'course_attendance_qr' }, '1m'),
		signToken('attendance-qr', { session_id: 'BH1', purpose: 'khac' }, '1m'),
		signToken('attendance-qr', { session_id: 'BH1', purpose: 'course_attendance_qr' }, '-1s'),
	])
		await assert.rejects(svc.checkInSelf(token, 'dev1', ME), { statusCode: 401 });
	assert.equal(log.length, 0);
});

test('checkInSelf: không thuộc lớp của buổi ⇒ 403; mọi lượt ghi danh đã khóa điểm ⇒ 409', async () => {
	const token = qr('BH1');
	reset({ myEnrollments: [] });
	await assert.rejects(svc.checkInSelf(token, 'dev1', ME), { statusCode: 403 });
	reset({ locked: ['GD1'] });
	await assert.rejects(svc.checkInSelf(token, 'dev1', ME), { statusCode: 409 });
	assert.equal(writes().length, 0);
});

test('checkInSelf: thiết bị đã điểm danh cho học viên khác trong buổi ⇒ 403, không ghi', async () => {
	reset({ deviceTaken: true });
	await assert.rejects(svc.checkInSelf(qr('BH1'), 'dev1', ME), {
		statusCode: 403,
		message: /Thiết bị này đã dùng/,
	});
	assert.equal(writes().length, 0);
	assert.equal(recomputed.length, 0);
	const q = log.find((l) => l.text.includes('a.checkin_device_id = @device_id'));
	assert.match(q.text, /ae\.trainee_id <> @trainee_id/, 'chính mình quét lại vẫn được');
});

test('checkInSelf: nhiều lớp trong khóa ⇒ ghi mọi lượt chưa khóa (mới: INSERT qr, đã có: UPDATE thiết bị)', async () => {
	reset({
		myEnrollments: [
			{ enrollment_id: 'GD1', trainee_id: 'HV1', full_name: 'Nguyễn Văn A' },
			{ enrollment_id: 'GD2', trainee_id: 'HV1', full_name: 'Nguyễn Văn A' },
			{ enrollment_id: 'GD3', trainee_id: 'HV1', full_name: 'Nguyễn Văn A' },
		],
		existing: { GD2: { status: 'present', method: 'qr', checked_in_at: new Date() } },
		locked: ['GD3'],
	});
	const r = await svc.checkInSelf(qr('BH7'), 'dev9', ME);
	assert.equal(r.session_id, 'BH7');
	assert.equal(r.full_name, 'Nguyễn Văn A', 'màn quét hiện tên người vừa điểm danh');
	const w = writes();
	assert.deepEqual(
		w.map((l) => [l.text.trim().split(' ')[0], l.inputs.enrollment_id]),
		[
			['INSERT', 'GD1'],
			['UPDATE', 'GD2'],
		],
	);
	assert.match(w[0].text, /'present', 'qr'/);
	assert.ok(w.every((l) => l.inputs.device_id === 'dev9' && l.inputs.actor_id === 'U1'));
	assert.deepEqual(recomputed, [{ sessionId: 'BH7' }]);
});

test('bulkSetAttendance: có học viên ngoài lớp ⇒ 400 trước khi ghi', async () => {
	reset();
	await assert.rejects(
		svc.bulkSetAttendance(
			'BH1',
			[
				{ enrollment_id: 'GD1', status: 'present' },
				{ enrollment_id: 'GD9', status: 'absent' },
			],
			'GV',
		),
		{ statusCode: 400 },
	);
	assert.equal(writes().length, 0);
});

test('bulkSetAttendance: điểm đã khóa mà đổi trạng thái ⇒ 409 cho cả lô; giữ nguyên trạng thái (chỉ sửa ghi chú) thì được', async () => {
	reset({ locked: ['GD2'], currentStatus: [{ enrollment_id: 'GD2', status: 'absent' }] });
	await assert.rejects(
		svc.bulkSetAttendance(
			'BH1',
			[
				{ enrollment_id: 'GD1', status: 'present' },
				{ enrollment_id: 'GD2', status: 'present' },
			],
			'GV',
		),
		{ statusCode: 409 },
	);
	assert.equal(writes().length, 0, 'không ghi dòng nào của lô');

	reset({
		locked: ['GD2'],
		currentStatus: [{ enrollment_id: 'GD2', status: 'absent' }],
		existing: { GD2: { status: 'absent', method: 'manual', checked_in_at: null } },
	});
	await svc.bulkSetAttendance(
		'BH1',
		[
			{ enrollment_id: 'GD1', status: 'present' },
			{ enrollment_id: 'GD2', status: 'absent', note: 'Có giấy' },
		],
		'GV',
	);
	assert.equal(writes().length, 2);
	assert.deepEqual(recomputed, [{ sessionId: 'BH1' }], 'tính lại tiến độ 1 lần sau cả lô');
});

test('setAttendance: chưa có ⇒ INSERT với mã sinh mới; đã có ⇒ UPDATE; ghi chú rỗng ⇒ NULL', async () => {
	reset();
	await svc.setAttendance('BH1', 'GD1', 'late', '', 'GV');
	const [ins] = writes();
	assert.match(ins.text, /INSERT INTO attendance/);
	assert.match(ins.inputs.new_id, /^DD/);
	assert.deepEqual([ins.inputs.status, ins.inputs.note, ins.inputs.actor_id], ['late', null, 'GV']);
	assert.ok(log.some((l) => l.text === 'COMMIT'));
	assert.deepEqual(recomputed, [{ sessionId: 'BH1' }]);

	reset({ existing: { GD1: { status: 'present', method: 'manual', checked_in_at: null } } });
	await svc.setAttendance('BH1', 'GD1', 'absent', 'Ốm', 'GV', { recompute: false });
	assert.match(writes()[0].text, /UPDATE attendance SET status = @status/);
	assert.equal(recomputed.length, 0);
});

const at = (iso) => new Date(iso);
// Giờ vào ≤ 00:15Z (07:15 giờ VN) ⇒ có mặt, sau đó ⇒ muộn
const inStatusOf = (d) =>
	d.getTime() <= at('2026-12-01T00:15:00Z').getTime() ? 'present' : 'late';
const punch = (iso, kind = 'in', requireOut = false) => ({
	sessionId: 'BH1',
	enrollmentId: 'GD1',
	kind,
	punchedAt: at(iso),
	deviceTag: 'MCC1',
	inStatusOf,
	requireOut,
});

test('deviceStatus: bắt buộc chấm ra ⇒ thiếu lượt nào cũng Vắng; không bắt buộc ⇒ có lượt vào là đủ', () => {
	const st = (inStatus, hasOut, requireOut) => svc.deviceStatus({ inStatus, hasOut, requireOut });
	assert.equal(st('present', true, true), 'present');
	assert.equal(st('late', true, true), 'late');
	assert.equal(st('present', false, true), 'absent', 'chưa chấm ra');
	assert.equal(st(null, true, true), 'absent', 'thiếu lượt vào');
	assert.equal(st('late', false, false), 'late');
	assert.equal(st(null, true, false), 'absent', 'chỉ có lượt ra');
});

test('recordDevicePunch: điểm khóa ⇒ locked; điểm danh tay ⇒ giữ nguyên; chưa có ⇒ ghi', async () => {
	reset({ locked: ['GD1'] });
	assert.equal(await svc.recordDevicePunch(punch('2026-12-01T00:05:00Z')), 'locked');
	assert.equal(log.length, 0);

	reset({ deviceRow: { method: 'manual', status: 'absent', checked_in_at: null } });
	assert.equal(await svc.recordDevicePunch(punch('2026-12-01T00:05:00Z')), 'kept_manual');
	assert.equal(writes().length, 0);

	reset();
	assert.equal(await svc.recordDevicePunch(punch('2026-12-01T00:05:00Z')), 'matched');
	const [ins] = writes();
	assert.match(ins.text, /'device'/);
	assert.equal(ins.inputs.device_id, 'MCC1');
	assert.match(
		log.find((l) => l.text.includes('SELECT method')).text,
		/FOR UPDATE/,
		'khóa dòng khi đọc',
	);
});

test('recordDevicePunch: đã có lần chấm sớm hơn ⇒ giữ; lần chấm mới sớm hơn ⇒ cập nhật', async () => {
	reset({
		deviceRow: { method: 'qr', status: 'present', checked_in_at: at('2026-12-01T00:01:00Z') },
	});
	assert.equal(await svc.recordDevicePunch(punch('2026-12-01T00:05:00Z')), 'matched');
	assert.equal(writes().length, 0);

	reset({
		deviceRow: { method: 'device', status: 'late', checked_in_at: at('2026-12-01T00:20:00Z') },
	});
	await svc.recordDevicePunch(punch('2026-12-01T00:05:00Z'));
	const [upd] = writes();
	assert.match(upd.text, /UPDATE attendance SET status = @status, method = 'device'/);
	assert.match(upd.text, /checkin_device_id = @device_id/);
	assert.equal(upd.inputs.checked_in_at.toISOString(), '2026-12-01T00:05:00.000Z');
	assert.equal(upd.inputs.status, 'present', 'giờ vào mới đúng giờ ⇒ có mặt');
});

test('recordDevicePunch bắt buộc chấm ra: vào ⇒ tạm Vắng; ra ⇒ theo giờ vào; chỉ có lượt ra ⇒ Vắng', async () => {
	reset();
	await svc.recordDevicePunch(punch('2026-12-01T00:20:00Z', 'in', true));
	let [w] = writes();
	assert.match(w.text, /INSERT INTO attendance/);
	assert.equal(w.inputs.status, 'absent', 'đang học, chưa chấm ra');
	assert.equal(w.inputs.checked_out_at, null);

	reset({
		deviceRow: {
			method: 'device',
			status: 'absent',
			checked_in_at: at('2026-12-01T00:20:00Z'),
			checked_out_at: null,
		},
	});
	await svc.recordDevicePunch(punch('2026-12-01T04:30:00Z', 'out', true));
	[w] = writes();
	assert.match(w.text, /checkout_device_id = @device_id/);
	assert.equal(w.inputs.status, 'late', 'đủ 2 lượt, vào muộn');
	assert.equal(w.inputs.checked_out_at.toISOString(), '2026-12-01T04:30:00.000Z');

	// Dòng QR "Có mặt" + lượt ra máy ⇒ giữ Có mặt
	reset({
		deviceRow: {
			method: 'qr',
			status: 'present',
			checked_in_at: at('2026-12-01T00:40:00Z'),
			checked_out_at: null,
		},
	});
	await svc.recordDevicePunch(punch('2026-12-01T04:30:00Z', 'out', true));
	assert.equal(writes()[0].inputs.status, 'present');

	// Lượt ra sớm hơn lượt ra đã có ⇒ giữ lượt muộn nhất, không ghi
	reset({
		deviceRow: {
			method: 'device',
			status: 'present',
			checked_in_at: at('2026-12-01T00:05:00Z'),
			checked_out_at: at('2026-12-01T04:40:00Z'),
		},
	});
	assert.equal(await svc.recordDevicePunch(punch('2026-12-01T04:30:00Z', 'out', true)), 'matched');
	assert.equal(writes().length, 0);

	reset();
	await svc.recordDevicePunch(punch('2026-12-01T04:30:00Z', 'out', true));
	[w] = writes();
	assert.equal(w.inputs.status, 'absent', 'thiếu lượt vào');
	assert.equal(w.inputs.checked_in_at, null);
	assert.match(w.text, /@checked_out_at, @device_id/);
});

test('generateAttendanceQrToken: chỉ phát mã khi khóa dùng được QR (hệ thống + loại hình + theo buổi)', async () => {
	reset({ typeMethods: null, mode: 'both' });
	assert.equal(typeof (await svc.generateAttendanceQrToken('BH1')), 'string');
	reset({ typeMethods: 'device', mode: 'both' });
	await assert.rejects(svc.generateAttendanceQrToken('BH1'), {
		statusCode: 409,
		message: /loại hình đào tạo/,
	});
	reset({ typeMethods: null, mode: 'both', settings: { ATTENDANCE_METHOD_QR: 'false' } });
	await assert.rejects(svc.generateAttendanceQrToken('BH1'), {
		statusCode: 409,
		message: /toàn hệ thống/,
	});
	reset({ typeMethods: null, mode: 'shift' });
	await assert.rejects(svc.generateAttendanceQrToken('BH1'), {
		statusCode: 409,
		message: /không điểm danh theo buổi học/,
	});
	reset();
	await assert.rejects(svc.generateAttendanceQrToken('BH1'), { statusCode: 404 });
});

test('checkInSelf: loại hình / hệ thống tắt QR ⇒ 409, mã đã phát cũng không nhận, không ghi', async () => {
	reset({ typeMethods: '' });
	await assert.rejects(svc.checkInSelf(qr('BH1'), 'dev1', ME), { statusCode: 409 });
	reset({ typeMethods: 'qr,device', settings: { ATTENDANCE_METHOD_QR: 'false' } });
	await assert.rejects(svc.checkInSelf(qr('BH1'), 'dev1', ME), {
		statusCode: 409,
		message: /toàn hệ thống/,
	});
	assert.equal(writes().length, 0);
	reset({ typeMethods: 'qr' });
	assert.equal((await svc.checkInSelf(qr('BH1'), 'dev1', ME)).session_id, 'BH1');
});
