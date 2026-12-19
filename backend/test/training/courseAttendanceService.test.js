// Điểm danh buổi học của khóa đào tạo (courses/courseAttendanceService) với CSDL giả:
// học viên phải thuộc lớp của buổi, điểm đã khóa thì không đổi trạng thái, máy chấm công
// không ghi đè điểm danh tay và giữ lần chấm sớm nhất (dòng 'qr' cũ còn lưu vẫn xử lý được).
require('../../scripts/lib/static-check-env');
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};

const S = {};
const log = install(async (text, inputs) => {
	if (/^SELECT e\.id\s+FROM class_sessions/.test(text.trim()))
		return S.roster.map((id) => ({ id }));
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

const reset = (over = {}) => {
	Object.assign(S, {
		roster: ['GD1', 'GD2'],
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

test('sessionMethods: buổi học chỉ còn máy chấm công (+ tay) — không còn phương thức QR', async () => {
	reset({ typeMethods: null, mode: 'shift' });
	const m = await svc.sessionMethods('BH1');
	assert.equal(m.device, true);
	assert.equal(m.manual, true);
	assert.equal('qr' in m, false, 'điểm danh QR buổi học đã bỏ');
	assert.equal(m.attendance_mode, 'shift');
	// Loại hình cũ còn lưu 'qr' ⇒ bỏ qua giá trị đó
	reset({ typeMethods: 'qr', mode: 'shift' });
	assert.equal((await svc.sessionMethods('BH1')).device, false);
	reset({ typeMethods: null, mode: 'shift', settings: { ATTENDANCE_METHOD_DEVICE: 'false' } });
	assert.equal((await svc.sessionMethods('BH1')).device, false);
	reset();
	await assert.rejects(svc.sessionMethods('BH1'), { statusCode: 404 });
});
