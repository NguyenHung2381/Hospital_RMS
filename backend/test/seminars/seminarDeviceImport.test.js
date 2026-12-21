// Lấy danh sách người tham dự hội nghị (nội viện) từ lượt chấm máy chấm công
// (seminars/seminarDeviceImportService) với CSDL giả: khoảng giờ mặc định, phân loại mới / đã có /
// không khớp, xem trước không ghi, xác nhận chỉ thêm người được chọn, phương thức tắt thì chặn.
require('../../scripts/lib/static-check-env');
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};

const S = {};
const groupIds = (g) => (typeof g.ids === 'string' ? JSON.parse(g.ids) : g.ids).map(Number);
const log = install(async (text, inputs) => {
	// Lượt chấm đang thuộc người này ở hội nghị này (sau bước gắn)
	if (text.includes('SELECT p.punched_at, d.serial_no')) {
		if (S.lost) return [];
		const first = JSON.parse(inputs.ids).map(Number)[0];
		const g = S.groups.find((x) => groupIds(x).includes(first));
		return g ? [{ punched_at: g.first_at, serial_no: g.first_serial }] : [];
	}
	if (text.includes('FROM seminars WHERE id = @id')) return S.seminar ? [S.seminar] : [];
	if (text.includes('FROM attendance_devices') && text.includes("purpose IN ('seminar', 'both')"))
		return S.devices;
	if (text.includes('GROUP BY p.pin')) return S.groups;
	if (text.includes('u.staff_number IN')) {
		const want = JSON.parse(inputs.sns).map(Number);
		return S.staff.filter((u) => want.includes(u.staff_number));
	}
	if (text.includes('FROM seminar_participants WHERE seminar_id = @sid')) return S.participants;
	if (text.includes('FROM trainees WHERE id IN')) {
		const want = JSON.parse(inputs.tids);
		return S.trainees.filter((id) => want.includes(id)).map((id) => ({ id }));
	}
	if (text.includes('FROM attendance_device_people')) {
		const want = JSON.parse(inputs.pins);
		return S.deviceNames.filter((x) => want.includes(x.pin));
	}
	if (/INSERT INTO seminar_participants/.test(text)) {
		S.participants.push({
			id: inputs.id,
			user_id: inputs.user_id,
			staff_number: inputs.staff_number,
		});
		return [{ id: inputs.id }]; // rowsAffected = 1
	}
	if (/UPDATE seminar_participants/.test(text)) return [{ id: inputs.pid }];
	if (/UPDATE attendance_punches/.test(text))
		return S.lost ? [] : JSON.parse(inputs.ids).map((id) => ({ id }));
	return [];
});
require('../../src/modules/settings/systemSettingService').getValue = async (k) => S.settings[k];
require('../../src/utils/deviceSettings').getDeviceSettings = async () => ({
	earlyMin: 30,
});
require('../../src/modules/persons/personService').syncPersons = async () => {};
// bindInsert dùng sql.Request(tx) — fakeDb thay sẵn; withTransaction chạy thẳng
const svc = require('../../src/modules/seminars/seminarDeviceImportService');

const at = (s) => new Date(`${s}:00+07:00`);
const reset = (over = {}) => {
	Object.assign(S, {
		seminar: {
			id: 'HT1',
			title: 'Hội nghị',
			event_type: 'conference',
			scope: 'hosted',
			start_date: new Date('2027-03-10T00:00:00Z'),
			end_date: null,
			start_time: '08:00',
			end_time: '11:30',
			grants_cme: true,
			cme_default_credits: 4,
		},
		devices: [{ id: 1, name: 'Máy hội trường', serial_no: 'SN1', purpose: 'seminar' }],
		groups: [
			{
				pin: '123',
				first_at: at('2027-03-10T07:50'),
				last_at: at('2027-03-10T11:20'),
				punches: 2,
				ids: [1, 5],
				first_serial: 'SN1',
			},
			// Driver có thể trả jsonb_agg dạng chuỗi JSON
			{
				pin: '456',
				first_at: at('2027-03-10T08:10'),
				last_at: at('2027-03-10T08:10'),
				punches: 1,
				ids: '[2]',
				first_serial: 'SN1',
			},
			{
				pin: '00000042',
				first_at: at('2027-03-10T08:12'),
				last_at: at('2027-03-10T08:12'),
				punches: 1,
				ids: [3],
				first_serial: 'SN1',
			},
			{
				pin: '789',
				first_at: at('2027-03-10T08:15'),
				last_at: at('2027-03-10T08:15'),
				punches: 1,
				ids: [4],
				first_serial: 'SN1',
			},
		],
		staff: [
			{ id: 'NV1', full_name: 'Nguyễn A', staff_number: 123, department_name: 'Khoa Nội' },
			{ id: 'NV2', full_name: 'Trần B', staff_number: 456, department_name: 'Khoa Ngoại' },
		],
		participants: [
			{ id: 'P2', user_id: 'NV2', staff_number: 456, full_name: 'Trần B', checked_in_at: null },
		],
		settings: {},
		trainees: ['HV00000042'],
		deviceNames: [{ pin: '789', name: 'Nguyen Van Khach' }],
		lost: false,
		...over,
	});
	log.length = 0;
};
const writes = () => log.filter((l) => /^\s*(INSERT|UPDATE)/.test(l.text));

test('defaultWindow: giờ bắt đầu − sớm tới giờ kết thúc; không ghi giờ ⇒ cả ngày; chưa có ngày ⇒ null', () => {
	reset();
	const w = svc.defaultWindow(S.seminar, 30);
	assert.equal(svc.toLocal(w.from), '2027-03-10T07:30');
	assert.equal(svc.toLocal(w.to), '2027-03-10T11:30');
	const d = svc.defaultWindow({ start_date: '2027-03-10', end_date: '2027-03-12' }, 30);
	assert.equal(svc.toLocal(d.from), '2027-03-10T00:00');
	assert.equal(svc.toLocal(d.to), '2027-03-12T23:59');
	assert.equal(svc.defaultWindow({ start_date: null }, 30), null);
});

test('xem trước: mới / đã có / không khớp (mã học viên, mã lạ), không ghi gì', async () => {
	reset();
	const r = await svc.importFromDevice({ seminar_id: 'HT1', dry_run: true }, 'U1');
	assert.equal(r.dry_run, true);
	assert.deepEqual(r.summary, { new: 1, existing: 1, unmatched: 2, punches: 5 });
	assert.deepEqual(
		r.rows.map((x) => [x.pin, x.status]),
		[
			['123', 'new'],
			['456', 'existing'],
			['00000042', 'unmatched'],
			['789', 'unmatched'],
		],
	);
	assert.match(r.rows[2].reason, /Mã học viên/);
	assert.match(r.rows[3].reason, /Không có cán bộ/);
	assert.equal(r.rows[3].device_name, 'Nguyen Van Khach', 'tên khai trên máy cho mã không khớp');
	assert.equal(r.rows[0].device_name, null);
	assert.equal(r.rows[0].ids, undefined, 'không lộ id lượt chấm');
	assert.equal(r.from, '2027-03-10T07:30');
	assert.equal(r.to, '2027-03-10T11:30');
	assert.equal(r.devices[0].selected, true);
	assert.equal(writes().length, 0);
	// Khoảng giờ gửi xuống DB là giờ UTC
	const q = log.find((l) => l.text.includes('GROUP BY p.pin'));
	assert.equal(q.inputs.from.toISOString(), '2027-03-10T00:30:00.000Z');
});

test('xác nhận: thêm người mới (nội viện, tín chỉ để quy tắc chung tính), điểm danh cả người đã có, gắn lượt chấm', async () => {
	reset();
	const r = await svc.importFromDevice({ seminar_id: 'HT1' }, 'U1');
	assert.equal(r.inserted, 1);
	const ins = log.filter((l) => /INSERT INTO seminar_participants/.test(l.text));
	assert.equal(ins.length, 1);
	assert.deepEqual(
		[
			ins[0].inputs.user_id,
			ins[0].inputs.staff_number,
			ins[0].inputs.source,
			ins[0].inputs.participation_type,
		],
		['NV1', 123, 'internal', 'attendee'],
	);
	assert.equal(ins[0].inputs.cme_credits, null);
	const checks = log.filter((l) => /UPDATE seminar_participants/.test(l.text));
	assert.equal(checks.length, 2, 'người mới + người đã có');
	assert.deepEqual(checks[0].inputs.at, at('2027-03-10T07:50'), 'giờ = lần chấm sớm nhất');
	assert.equal(checks[1].inputs.pid, 'P2');
	assert.equal(r.checked_in, 2);
	assert.equal(r.linked_punches, 3);
});

test('xác nhận: chỉ thêm mã được chọn', async () => {
	reset();
	const r = await svc.importFromDevice({ seminar_id: 'HT1', pins: ['999'] }, 'U1');
	assert.equal(r.inserted, 0);
	assert.equal(log.filter((l) => /INSERT INTO seminar_participants/.test(l.text)).length, 0);
	assert.equal(r.checked_in, 1, 'người đã có vẫn được ghi điểm danh');
});

test('phương thức máy chấm công tắt: xem trước được (cảnh báo), xác nhận bị chặn', async () => {
	reset({ settings: { SEMINAR_CHECKIN_DEVICE: 'false' } });
	const r = await svc.importFromDevice({ seminar_id: 'HT1', dry_run: true }, 'U1');
	assert.equal(r.method_enabled, false);
	assert.ok(r.warnings.some((w) => /đang tắt/.test(w)));
	await assert.rejects(svc.importFromDevice({ seminar_id: 'HT1' }, 'U1'), { statusCode: 409 });
	assert.equal(writes().length, 0);
});

test('khoảng giờ: hội nghị chưa có ngày phải chọn; sai thứ tự / quá dài ⇒ 400', async () => {
	reset({ seminar: { id: 'HT1', event_type: 'conference', start_date: null } });
	await assert.rejects(svc.importFromDevice({ seminar_id: 'HT1', dry_run: true }, 'U1'), {
		statusCode: 400,
	});
	reset();
	for (const [from, to] of [
		['2027-03-10T10:00', '2027-03-10T09:00'],
		['2027-01-01T00:00', '2027-03-10T00:00'],
		['hôm nay', '2027-03-10T09:00'],
	])
		await assert.rejects(
			svc.importFromDevice({ seminar_id: 'HT1', dry_run: true, from, to }, 'U1'),
			{
				statusCode: 400,
			},
		);
	reset({ seminar: null });
	await assert.rejects(svc.importFromDevice({ seminar_id: 'X', dry_run: true }, 'U1'), {
		statusCode: 404,
	});
});

test('H030: PIN của học viên (có trong trainees / đã ghép mã) không bị hiểu là mã nhân viên', async () => {
	const g = (pin, over = {}) => ({
		pin,
		first_at: at('2027-03-10T08:12'),
		last_at: at('2027-03-10T08:12'),
		punches: 1,
		ids: [Number(pin) || 9],
		first_serial: 'SN1',
		...over,
	});
	reset({
		groups: [g('00000042'), g('00000043'), g('123', { trainee_linked: true })],
		staff: [
			{ id: 'NV42', full_name: 'Cán bộ 42', staff_number: 42 },
			{ id: 'NV43', full_name: 'Cán bộ 43', staff_number: 43 },
			{ id: 'NV1', full_name: 'Nguyễn A', staff_number: 123 },
		],
		participants: [],
	});
	const r = await svc.importFromDevice({ seminar_id: 'HT1', dry_run: true }, 'U1');
	assert.deepEqual(
		r.rows.map((x) => [x.pin, x.status, x.user?.id ?? null]),
		[
			['00000042', 'unmatched', null], // HV00000042 có trong trainees
			['00000043', 'new', 'NV43'], // 8 số nhưng không có học viên ⇒ hiểu là mã NV (như interpretPin)
			['123', 'unmatched', null], // mã đã ghép với học viên ở máy
		],
	);
	assert.match(r.rows[0].reason, /Mã học viên/);
	assert.match(r.rows[2].reason, /Mã học viên/);
	const staffQ = log.find((l) => l.text.includes('u.staff_number IN'));
	assert.deepEqual(JSON.parse(staffQ.inputs.sns), [43], 'không tra cán bộ theo PIN của học viên');
});

test('classify: mã NV trùng hồ sơ của người khác ⇒ không ghép; dòng chưa gắn tài khoản cần khớp họ tên', () => {
	const g = [
		{ pin: '123', first_at: null, last_at: null, punches: 1, ids: [1], first_serial: 'SN1' },
	];
	const staff = new Map([[123, { id: 'NV1', full_name: 'Nguyễn A', staff_number: 123 }]]);
	// Hồ sơ cũ của B (đã gắn tài khoản khác) đang mang mã 123
	let rows = svc.classify(g, staff, [
		{ id: 'PB', user_id: 'NV9', staff_number: 123, full_name: 'Lê B' },
	]);
	assert.equal(rows[0].status, 'new');
	assert.equal(rows[0].participant, null);
	// Dòng nhập Excel (chưa gắn tài khoản) mang mã 123 nhưng tên khác
	rows = svc.classify(g, staff, [
		{ id: 'PX', user_id: null, staff_number: 123, full_name: 'Lê B' },
	]);
	assert.equal(rows[0].status, 'new');
	// Cùng tên (khác dấu / hoa thường) ⇒ đúng người
	rows = svc.classify(g, staff, [
		{ id: 'PX', user_id: null, staff_number: 123, full_name: 'NGUYEN a' },
	]);
	assert.equal(rows[0].status, 'existing');
	assert.equal(rows[0].participant.id, 'PX');
	// Không có cán bộ đang làm việc ⇒ không ghép theo mã ghi trên dòng
	rows = svc.classify(g, new Map(), [
		{ id: 'PX', user_id: null, staff_number: 123, full_name: 'Nguyễn A' },
	]);
	assert.equal(rows[0].status, 'unmatched');
});

test('xác nhận: lượt chấm đã bị hội nghị khác gắn (nhập song song) ⇒ không ghi có mặt', async () => {
	reset({ lost: true });
	const r = await svc.importFromDevice({ seminar_id: 'HT1' }, 'U1');
	assert.equal(r.linked_punches, 0);
	assert.equal(r.checked_in, 0);
	assert.equal(log.filter((l) => /UPDATE seminar_participants/.test(l.text)).length, 0);
	// Gắn lượt chấm trước rồi mới điểm danh
	reset();
	await svc.importFromDevice({ seminar_id: 'HT1' }, 'U1');
	const order = writes().map((l) =>
		/attendance_punches/.test(l.text)
			? 'link'
			: /UPDATE seminar_participants/.test(l.text)
				? 'check'
				: 'other',
	);
	assert.deepEqual(order.filter((x) => x !== 'other').slice(0, 2), ['link', 'check']);
});

// H032 — khoảng lấy lượt chấm bị giới hạn trong ngày diễn ra hội nghị (cộng giờ mở sớm):
// trước đây nhận khoảng tuỳ ý ≤ 31 ngày và ghi điểm danh 'device' từ lượt chấm ngày khác.
test('khoảng giờ: thu về trong ngày diễn ra hội nghị, có cảnh báo; ngoài hẳn ⇒ 400', async () => {
	reset();
	const r = await svc.importFromDevice(
		{ seminar_id: 'HT1', dry_run: true, from: '2027-03-01T00:00', to: '2027-03-20T23:00' },
		'U1',
	);
	assert.equal(r.from, '2027-03-10T00:00');
	assert.equal(r.to, '2027-03-10T23:59');
	assert.ok(r.warnings.some((w) => /ngày diễn ra hội nghị/.test(w)));
	const q = log.find((l) => l.text.includes('GROUP BY p.pin'));
	assert.equal(q.inputs.from.toISOString(), '2027-03-09T17:00:00.000Z');
	assert.equal(q.inputs.to.toISOString(), '2027-03-10T16:59:59.999Z');
	reset();
	await assert.rejects(
		svc.importFromDevice(
			{ seminar_id: 'HT1', dry_run: true, from: '2027-03-12T08:00', to: '2027-03-12T10:00' },
			'U1',
		),
		{ statusCode: 400, message: /ngoài ngày diễn ra/ },
	);
	// Khoảng trong ngày: giữ nguyên, không cảnh báo
	reset();
	const ok = await svc.importFromDevice(
		{ seminar_id: 'HT1', dry_run: true, from: '2027-03-10T06:00', to: '2027-03-10T12:00' },
		'U1',
	);
	assert.equal(ok.from, '2027-03-10T06:00');
	assert.ok(!ok.warnings.some((w) => /ngày diễn ra hội nghị/.test(w)));
});

test('allowedWindow: giờ bắt đầu − sớm rơi vào hôm trước thì vẫn được tính', () => {
	const w = svc.allowedWindow(
		{ start_date: '2027-03-10', end_date: '2027-03-11', start_time: '00:10', end_time: null },
		30,
	);
	assert.equal(svc.toLocal(w.from), '2027-03-09T23:40');
	assert.equal(svc.toLocal(w.to), '2027-03-11T23:59');
	assert.equal(svc.allowedWindow({ start_date: null }, 30), null);
});
