process.env.LOG_LEVEL = 'silent';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { classifyPunch } = require('../../src/modules/attendanceDevices/punchMatcher');
const { vnParts } = require('../../src/utils/dbTime');
const { planDeviceSync } = require('../../src/modules/attendanceDevices/deviceSyncService');

test('vnParts: UTC → ngày + phút giờ VN', () => {
	assert.deepEqual(vnParts(new Date('2027-01-04T17:10:00Z')), { date: '2027-01-05', minute: 10 });
});

test('classifyPunch: PIN / mã ghép → học viên; máy hội nghị, phương thức tắt ⇒ không tính công', () => {
	const ctx = { deviceMethodOn: true, knownTrainees: new Set(['HV20270001', 'HV20270002']) };
	const of = (punch, over) =>
		classifyPunch({ pin: '20270001', purpose: 'training', ...punch }, { ...ctx, ...over });
	assert.deepEqual(of({}), { status: 'matched', traineeId: 'HV20270001' });
	assert.deepEqual(of({ purpose: 'both' }), { status: 'matched', traineeId: 'HV20270001' });
	assert.deepEqual(of({ pin: '15', linked_trainee_id: 'HV20270002' }), {
		status: 'matched',
		traineeId: 'HV20270002',
	});
	assert.deepEqual(of({ pin: '15' }), { status: 'no_trainee', traineeId: null });
	assert.deepEqual(of({ pin: '20279999' }), { status: 'no_trainee', traineeId: null });
	assert.deepEqual(of({ purpose: 'seminar' }), {
		status: 'not_training',
		traineeId: 'HV20270001',
	});
	assert.deepEqual(of({}, { deviceMethodOn: false }), {
		status: 'not_training',
		traineeId: 'HV20270001',
	});
});

const device = { id: 1, name_ascii: false, push_version: '2.4.1', fp_algorithm: '10' };
const base = { device, fingerMeta: new Map(), busy: new Set(), fpSync: true };

test('planDeviceSync: thêm mới, đổi tên, giữ nguyên, xóa', () => {
	const plan = planDeviceSync({
		...base,
		desired: [
			{ trainee_id: 'HV20270001', full_name: 'Nguyễn Văn A' },
			{ trainee_id: 'HV20270002', full_name: 'Trần Thị B' },
			{ trainee_id: 'HV20270003', full_name: 'Lê C' },
			{ trainee_id: 'HVXX', full_name: 'Mã sai' },
		],
		current: [
			{ trainee_id: 'HV20270002', pin: '20270002', name_sent: 'Trần Thị B', fp_hashes: null },
			{ trainee_id: 'HV20270003', pin: '20270003', name_sent: 'Le C', fp_hashes: null },
			{ trainee_id: 'HV20260009', pin: '20260009', name_sent: 'Hết khóa', fp_hashes: null },
		],
	});
	assert.deepEqual(
		plan.map((x) => `${x.kind}:${x.traineeId}`),
		['user_upsert:HV20270001', 'user_upsert:HV20270003', 'user_delete:HV20260009'],
	);
});

test('planDeviceSync: vân tay — thiếu thì gửi, đã có / khác thuật toán / đang chờ thì bỏ', () => {
	const fingerMeta = new Map([
		[
			'HV20270001',
			[
				{ fingerIndex: 6, hash: 'h6', algo: '10' },
				{ fingerIndex: 7, hash: 'h7', algo: '10' },
				{ fingerIndex: 8, hash: 'h8', algo: '12' },
				{ fingerIndex: 9, hash: 'h9', algo: null },
			],
		],
	]);
	const plan = planDeviceSync({
		...base,
		fingerMeta,
		busy: new Set(['fp_upsert:HV20270001:9']),
		desired: [{ trainee_id: 'HV20270001', full_name: 'A' }],
		current: [
			{ trainee_id: 'HV20270001', pin: '20270001', name_sent: 'A', fp_hashes: '{"6":"h6"}' },
		],
	});
	assert.deepEqual(plan, [
		{ kind: 'fp_upsert', traineeId: 'HV20270001', pin: '20270001', fingerIndex: 7 },
	]);
	assert.deepEqual(
		planDeviceSync({
			...base,
			fingerMeta,
			fpSync: false,
			desired: [{ trainee_id: 'HV20270001', full_name: 'A' }],
			current: [{ trainee_id: 'HV20270001', pin: '20270001', name_sent: 'A' }],
		}),
		[],
	);
});

test('planDeviceSync: lệnh đang chờ thì không xếp trùng; tên không dấu', () => {
	const plan = planDeviceSync({
		...base,
		device: { ...device, name_ascii: true },
		busy: new Set(['user_upsert:HV20270001']),
		desired: [
			{ trainee_id: 'HV20270001', full_name: 'Nguyễn Văn A' },
			{ trainee_id: 'HV20270002', full_name: 'Đỗ Thị B' },
		],
		current: [],
	});
	assert.deepEqual(plan, [
		{ kind: 'user_upsert', traineeId: 'HV20270002', pin: '20270002', name: 'Do Thi B' },
	]);
});

const {
	PURPOSES,
	isTrainingPurpose,
	trainingDeviceSql,
} = require('../../src/modules/attendanceDevices/devicePurpose');

test('Mục đích máy: chỉ training / both dùng cho đào tạo', () => {
	assert.deepEqual(PURPOSES, ['training', 'seminar', 'both']);
	assert.equal(isTrainingPurpose('training'), true);
	assert.equal(isTrainingPurpose('both'), true);
	assert.equal(isTrainingPurpose('seminar'), false);
	assert.equal(isTrainingPurpose(undefined), false);
	assert.equal(trainingDeviceSql('x'), "x.purpose IN ('training', 'both')");
});

test('planDeviceSync: máy chỉ dành cho hội nghị (cần có = rỗng) ⇒ gỡ học viên server đã gửi, không thêm ai', () => {
	const plan = planDeviceSync({
		...base,
		desired: [],
		current: [
			{ trainee_id: 'HV20270001', pin: '20270001', name_sent: 'Nguyễn Văn A', fp_hashes: null },
			{ trainee_id: 'HV20270002', pin: '20270002', name_sent: 'Trần Thị B', fp_hashes: null },
		],
	});
	assert.deepEqual(
		plan.map((p) => `${p.kind}:${p.traineeId}`),
		['user_delete:HV20270001', 'user_delete:HV20270002'],
	);
});
