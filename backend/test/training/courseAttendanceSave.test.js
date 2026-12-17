// Lưu điểm danh buổi học (courses/courseAttendanceService) với CSDL giả CÓ giao dịch
// (support/txFakeDb): không gửi ghi chú thì giữ ghi chú cũ, sửa tay đổi trạng thái ⇒ nguồn
// 'manual', cả lô trong 1 giao dịch (cùng thành / cùng hỏng), tính lại tiến độ lỗi chỉ cảnh
// báo, quét lại QR không đè điểm danh tay / giờ quét đầu.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-course-attendance-save-0123456789';
require('../../scripts/lib/static-check-env');
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../support/txFakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};

const S = {};
const fake = install(async (text, inputs) => {
	if (text.includes('SELECT e.id AS enrollment_id, e.trainee_id')) return S.myEnrollments;
	if (/^SELECT e\.id\s+FROM class_sessions/.test(text.trim()))
		return S.roster.map((id) => ({ id }));
	if (text.includes('a.checkin_device_id = @device_id')) return [];
	if (
		/SELECT (((status, )?method, )?checked_in_at|method, status, checked_in_at, checked_out_at) FROM attendance/.test(
			text,
		)
	)
		return S.rows[inputs.enrollment_id] ? [S.rows[inputs.enrollment_id]] : [];
	if (text.includes('SELECT enrollment_id, status FROM attendance'))
		return Object.entries(S.rows).map(([enrollment_id, r]) => ({
			enrollment_id,
			status: r.status,
		}));
	if (/^\s*SELECT/i.test(text)) return [];
	return undefined;
});
require('../../src/modules/settings/systemSettingService').getValue = async () => undefined;

const gradebook = require('../../src/modules/training/courses/gradebookService');
gradebook.lockedEnrollmentIds = async (ids) => new Set(ids.filter((id) => S.locked.includes(id)));
const progress = require('../../src/modules/training/courses/lessonProgressService');
const recomputed = [];
progress.recompute = async (arg) => {
	recomputed.push(arg);
	if (S.recomputeFails) throw new Error('lỗi tính tiến độ giả lập');
	return 0;
};

const svc = require('../../src/modules/training/courses/courseAttendanceService');
const { signToken } = require('../../src/utils/keys');

const T0 = new Date('2026-12-01T00:01:00Z');
const reset = (over = {}) => {
	Object.assign(S, {
		myEnrollments: [{ enrollment_id: 'GD1', trainee_id: 'HV1' }],
		roster: ['GD1', 'GD2', 'GD3'],
		rows: {},
		locked: [],
		recomputeFails: false,
		...over,
	});
	fake.reset();
	recomputed.length = 0;
};
const saved = () => fake.written(/^\s*(INSERT INTO|UPDATE) attendance/);
const updOf = (id) => saved().find((w) => /UPDATE/.test(w.text) && w.inputs.enrollment_id === id);
const qr = () =>
	signToken('attendance-qr', { session_id: 'BH1', purpose: 'course_attendance_qr' }, '1m');

// ─── Lỗi 1: ghi chú ──────────────────────────────────────────────────────

test('bulkSetAttendance: dòng không gửi note ⇒ giữ ghi chú cũ (không đụng cột note)', async () => {
	reset({
		rows: {
			GD1: { status: 'present', method: 'manual', checked_in_at: null },
			GD2: { status: 'present', method: 'manual', checked_in_at: null },
		},
	});
	await svc.bulkSetAttendance(
		'BH1',
		[
			{ enrollment_id: 'GD1', status: 'absent' },
			{ enrollment_id: 'GD2', status: 'present' },
		],
		'GV',
	);
	const w = saved();
	assert.equal(w.length, 1, 'GD2 không đổi gì ⇒ không ghi');
	assert.equal(w[0].inputs.enrollment_id, 'GD1');
	assert.doesNotMatch(w[0].text, /note\s*=/);
});

test('bulkSetAttendance: note = null / chuỗi rỗng ⇒ xóa ghi chú; có nội dung ⇒ ghi', async () => {
	const row = () => ({ status: 'late', method: 'manual', checked_in_at: null });
	reset({ rows: { GD1: row(), GD2: row(), GD3: row() } });
	await svc.bulkSetAttendance(
		'BH1',
		[
			{ enrollment_id: 'GD1', status: 'late', note: null },
			{ enrollment_id: 'GD2', status: 'late', note: '' },
			{ enrollment_id: 'GD3', status: 'late', note: 'Có giấy' },
		],
		'GV',
	);
	for (const [id, note] of [
		['GD1', null],
		['GD2', null],
		['GD3', 'Có giấy'],
	]) {
		const u = updOf(id);
		assert.match(u.text, /note = @note/, id);
		assert.equal(u.inputs.note, note, id);
		assert.doesNotMatch(u.text, /method/, `${id}: trạng thái không đổi ⇒ giữ nguồn`);
	}
});

test('setAttendance: note undefined trên dòng đã có ⇒ giữ ghi chú; dòng mới ⇒ note NULL, nguồn manual', async () => {
	reset({ rows: { GD1: { status: 'present', method: 'manual', checked_in_at: null } } });
	await svc.setAttendance('BH1', 'GD1', 'absent', undefined, 'GV');
	assert.doesNotMatch(updOf('GD1').text, /note\s*=/);

	reset();
	await svc.setAttendance('BH1', 'GD2', 'present', undefined, 'GV');
	const [ins] = saved();
	assert.match(ins.text, /INSERT INTO attendance/);
	assert.match(ins.text, /'manual'/);
	assert.equal(ins.inputs.note, null);
});

// ─── Lỗi 4: sửa tay dòng QR / máy chấm công ⇒ nguồn manual ───────────────

test('sửa tay đổi trạng thái dòng QR / máy chấm công ⇒ method = manual; giữ trạng thái thì giữ nguồn', async () => {
	reset({
		rows: {
			GD1: { status: 'present', method: 'qr', checked_in_at: T0 },
			GD2: { status: 'present', method: 'device', checked_in_at: T0 },
			GD3: { status: 'present', method: 'device', checked_in_at: T0 },
		},
	});
	await svc.bulkSetAttendance(
		'BH1',
		[
			{ enrollment_id: 'GD1', status: 'absent' },
			{ enrollment_id: 'GD2', status: 'late' },
			{ enrollment_id: 'GD3', status: 'present', note: 'Đi công tác về' },
		],
		'GV',
	);
	assert.match(updOf('GD1').text, /method = 'manual'/);
	assert.match(updOf('GD2').text, /method = 'manual'/);
	assert.doesNotMatch(updOf('GD3').text, /method/, 'chỉ sửa ghi chú ⇒ vẫn là máy chấm công');

	// Đồng bộ máy chấm công sau đó gặp dòng manual ⇒ giữ nguyên
	reset({ rows: { GD1: { status: 'absent', method: 'manual', checked_in_at: T0 } } });
	const r = await svc.recordDevicePunch({
		sessionId: 'BH1',
		enrollmentId: 'GD1',
		kind: 'in',
		punchedAt: new Date('2026-12-01T00:00:30Z'),
		deviceTag: 'MCC1',
		inStatusOf: () => 'present',
		requireOut: true,
	});
	assert.equal(r, 'kept_manual');
	assert.equal(saved().length, 0);
});

// ─── Lỗi 2: dòng mặc định chưa điểm danh (if_missing) ────────────────────

test('bulkSetAttendance: if_missing ⇒ chỉ tạo khi chưa có dòng, đã có (người khác vừa lưu / QR) thì giữ', async () => {
	reset({
		rows: { GD1: { status: 'absent', method: 'manual', checked_in_at: null } },
		locked: ['GD1'],
	});
	await svc.bulkSetAttendance(
		'BH1',
		[
			{ enrollment_id: 'GD1', status: 'present', if_missing: true },
			{ enrollment_id: 'GD2', status: 'present', if_missing: true },
		],
		'GV',
	);
	const w = saved();
	assert.deepEqual(
		w.map((x) => [x.text.trim().split(' ')[0], x.inputs.enrollment_id]),
		[['INSERT', 'GD2']],
		'GD1 đã có (kể cả đã khóa điểm) ⇒ không ghi, không báo 409',
	);
});

// ─── Lỗi 5: cả lô 1 giao dịch, tính tiến độ sau khi lưu ──────────────────

test('bulkSetAttendance: cả lô trong 1 giao dịch — 1 dòng lỗi ⇒ không dòng nào được lưu, không tính tiến độ', async () => {
	reset({ rows: { GD2: { status: 'present', method: 'manual', checked_in_at: null } } });
	fake.failOnce(/UPDATE attendance/);
	await assert.rejects(
		svc.bulkSetAttendance(
			'BH1',
			[
				{ enrollment_id: 'GD1', status: 'present' },
				{ enrollment_id: 'GD2', status: 'absent' },
				{ enrollment_id: 'GD3', status: 'late' },
			],
			'GV',
		),
		/lỗi giả lập/,
	);
	assert.equal(saved().length, 0, 'GD1 ghi trước dòng lỗi cũng phải hoàn tác');
	assert.equal(fake.rollbacks, 1);
	assert.equal(recomputed.length, 0);

	reset();
	await svc.bulkSetAttendance(
		'BH1',
		['GD1', 'GD2', 'GD3'].map((id) => ({ enrollment_id: id, status: 'present' })),
		'GV',
	);
	assert.equal(saved().length, 3);
	assert.equal(fake.commits, 1, 'đúng 1 giao dịch cho cả lô');
	const scopes = new Set(
		fake.log.filter((l) => /INSERT INTO attendance/.test(l.text)).map((l) => l.scope),
	);
	assert.equal(scopes.size, 1);
	assert.deepEqual(recomputed, [{ sessionId: 'BH1' }]);
});

test('bulkSetAttendance: tính lại tiến độ lỗi ⇒ vẫn lưu, trả cảnh báo thay vì báo thất bại', async () => {
	reset({ recomputeFails: true });
	const out = await svc.bulkSetAttendance(
		'BH1',
		[{ enrollment_id: 'GD1', status: 'absent' }],
		'GV',
	);
	assert.match(out.warning, /chưa tính lại được tiến độ/);
	assert.equal(saved().length, 1, 'điểm danh đã commit');

	reset();
	assert.deepEqual(
		await svc.bulkSetAttendance('BH1', [{ enrollment_id: 'GD1', status: 'absent' }], 'GV'),
		{},
	);
	// Lô rỗng (FE không có dòng sửa) vẫn tính lại tiến độ — đường thử lại sau cảnh báo
	reset();
	await svc.bulkSetAttendance('BH1', [], 'GV');
	assert.equal(fake.commits, 0);
	assert.deepEqual(recomputed, [{ sessionId: 'BH1' }]);
});

test('setAttendance: tính lại tiến độ lỗi ⇒ trả cảnh báo, điểm danh vẫn lưu', async () => {
	reset({ recomputeFails: true });
	const out = await svc.setAttendance('BH1', 'GD1', 'late', '', 'GV');
	assert.match(out.warning, /chưa tính lại được tiến độ/);
	assert.equal(saved().length, 1);
});

// ─── Lỗi 3: quét lại QR ──────────────────────────────────────────────────

test('checkInSelf: dòng giảng viên đã chốt tay ⇒ giữ nguyên, không ghi', async () => {
	reset({ rows: { GD1: { status: 'absent', method: 'manual', checked_in_at: null } } });
	const r = await svc.checkInSelf(qr(), 'dev1', { id: 'U1' });
	assert.equal(r.session_id, 'BH1');
	assert.equal(r.checked_in_at, null, 'chốt tay chưa có giờ chấm ⇒ màn quét không hiện giờ');
	assert.equal(saved().length, 0);
});

test('checkInSelf: quét lại dòng QR / máy chấm công ⇒ giữ trạng thái và giờ quét đầu, chỉ ghi thiết bị', async () => {
	for (const row of [
		{ status: 'present', method: 'qr', checked_in_at: T0 },
		{ status: 'late', method: 'device', checked_in_at: T0 },
	]) {
		reset({ rows: { GD1: row } });
		const r = await svc.checkInSelf(qr(), 'dev2', { id: 'U1' });
		assert.equal(r.checked_in_at, T0, `${row.method}: màn quét báo giờ quét đầu tiên`);
		const u = updOf('GD1');
		assert.ok(u, row.method);
		assert.doesNotMatch(
			u.text,
			/status\s*=|method\s*=/,
			`${row.method}: không đổi trạng thái / nguồn`,
		);
		assert.match(u.text, /checked_in_at = COALESCE\(checked_in_at,/, 'giữ giờ quét đầu tiên');
		assert.equal(u.inputs.device_id, 'dev2');
	}

	// Chưa có dòng ⇒ tạo mới: có mặt, nguồn QR
	reset();
	await svc.checkInSelf(qr(), 'dev1', { id: 'U1' });
	const [ins] = saved();
	assert.match(ins.text, /INSERT INTO attendance[\s\S]*'present', 'qr'/);
});
