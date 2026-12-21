process.env.LOG_LEVEL = 'silent';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
	matchSessions,
	sessionWindow,
	vnParts,
} = require('../../src/modules/attendanceDevices/punchMatcher');
const { windowSettings } = require('../../src/utils/sessionWindow');
const { planDeviceSync } = require('../../src/modules/attendanceDevices/deviceSyncService');

const S = { earlyMin: 30, lateAfterMin: 15 };
const at = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
const sessions = [
	{ session_id: 'BH1', start_time: '07:30', end_time: '11:30' },
	{ session_id: 'BH2', start_time: '13:30', end_time: '16:30' },
];

test('vnParts: UTC → ngày + phút giờ VN', () => {
	assert.deepEqual(vnParts(new Date('2027-01-04T17:10:00Z')), { date: '2027-01-05', minute: 10 });
});

// Lượt chấm → [{ sessionId, kind, status? }] gọn để so
const pick = (list, minute, settings = S) =>
	matchSessions(list, minute, settings).map((x) =>
		x.kind === 'in' ? `${x.sessionId}:in:${x.status}` : `${x.sessionId}:out`,
	);

test('matchSessions: lượt vào sớm / đúng giờ / muộn; lượt ra cuối buổi; ngoài khung', () => {
	// Khung ra mặc định: kết thúc − 15 → kết thúc + 60
	assert.deepEqual(pick(sessions, at('07:00')), ['BH1:in:present']);
	assert.deepEqual(pick(sessions, at('06:59')), []);
	assert.deepEqual(pick(sessions, at('07:45')), ['BH1:in:present']);
	assert.deepEqual(pick(sessions, at('07:46')), ['BH1:in:late']);
	assert.deepEqual(pick(sessions, at('11:14')), ['BH1:in:late'], 'trước khung ra vẫn là lượt vào');
	assert.deepEqual(pick(sessions, at('11:15')), ['BH1:out']);
	assert.deepEqual(pick(sessions, at('12:30')), ['BH1:out']);
	assert.deepEqual(pick(sessions, at('12:31')), []);
	assert.deepEqual(pick(sessions, at('13:10')), ['BH2:in:present']);
	assert.deepEqual(pick(sessions, at('16:20')), ['BH2:out']);
});

test('matchSessions: khung ra theo cấu hình', () => {
	const cfg = { ...S, outEarlyMin: 0, outLateMin: 30 };
	assert.deepEqual(pick(sessions, at('11:20'), cfg), ['BH1:in:late']);
	assert.deepEqual(pick(sessions, at('11:30'), cfg), ['BH1:out']);
	assert.deepEqual(pick(sessions, at('12:01'), cfg), []);
});

test('matchSessions: 2 buổi liền nhau ⇒ 1 lượt vừa là ra buổi trước vừa là vào buổi sau', () => {
	const back = [
		{ session_id: 'A', start_time: '07:30', end_time: '09:30' },
		{ session_id: 'B', start_time: '09:30', end_time: '11:30' },
	];
	assert.deepEqual(pick(back, at('09:20')), ['B:in:present', 'A:out']);
	assert.deepEqual(pick(back, at('08:00')), ['A:in:late']);
	assert.deepEqual(pick(back, at('11:20')), ['B:out']);
});

test('matchSessions: thiếu giờ kết thúc ⇒ 4 tiếng; thiếu giờ bắt đầu ⇒ bỏ; buổi ngắn vẫn có khung vào', () => {
	assert.deepEqual(pick([{ session_id: 'X', start_time: '08:00', end_time: null }], at('11:59')), [
		'X:out',
	]);
	assert.deepEqual(pick([{ session_id: 'X', start_time: null, end_time: null }], at('08:00')), []);
	const short = [{ session_id: 'Y', start_time: '08:00', end_time: '08:10' }];
	assert.deepEqual(pick(short, at('07:50')), ['Y:in:present']);
	assert.deepEqual(
		pick(short, at('08:00')),
		['Y:out'],
		'buổi ngắn hơn khung ra sớm: ra từ giờ bắt đầu',
	);
});

test('sessionWindow: các mốc phút trong ngày', () => {
	assert.deepEqual(sessionWindow('07:30', '11:30', S), {
		start: 450,
		end: 690,
		inFrom: 420,
		lateTo: 465,
		outFrom: 675,
		outTo: 750,
	});
});

// Buổi chưa đặt giờ (vd. ĐTLT): giờ + khung chấm theo ca của mẫu ca tuần — ca 08:00–15:00,
// vào sớm 180, ra muộn 180, du di 0 ⇒ vào từ 05:00, quá 08:00 là muộn, ra 15:00–18:00
const DTLT = {
	session_id: 'DT1',
	start_time: '08:00',
	end_time: '15:00',
	win_in_before_min: 180,
	win_out_after_min: 180,
	win_grace_min: 0,
};
const DEVICE = { earlyMin: 30, lateAfterMin: 15, outEarlyMin: 15, outLateMin: 60 };

test('windowSettings: buổi theo ca lấy khung của ca; buổi có giờ riêng giữ cấu hình máy', () => {
	assert.deepEqual(windowSettings(DEVICE, DTLT), {
		earlyMin: 180,
		lateAfterMin: 0,
		outEarlyMin: 0,
		outLateMin: 180,
	});
	assert.equal(windowSettings(DEVICE, { win_in_before_min: null }), DEVICE);
	assert.equal(windowSettings(DEVICE, sessions[0]), DEVICE);
	assert.equal(windowSettings(DEVICE, undefined), DEVICE);
	// Ca có du di: muộn / về sớm tính sau du di như chấm công ca
	assert.deepEqual(windowSettings(DEVICE, { ...DTLT, win_grace_min: 10 }), {
		earlyMin: 180,
		lateAfterMin: 10,
		outEarlyMin: 10,
		outLateMin: 180,
	});
});

test('matchSessions: buổi ĐTLT theo ca — vào trước 08:00, ra 15:00–18:00', () => {
	const list = [DTLT];
	assert.deepEqual(pick(list, at('04:59'), DEVICE), []);
	assert.deepEqual(pick(list, at('05:00'), DEVICE), ['DT1:in:present']);
	assert.deepEqual(pick(list, at('07:59'), DEVICE), ['DT1:in:present']);
	assert.deepEqual(pick(list, at('08:00'), DEVICE), ['DT1:in:present']);
	assert.deepEqual(pick(list, at('08:01'), DEVICE), ['DT1:in:late']);
	assert.deepEqual(pick(list, at('14:59'), DEVICE), ['DT1:in:late'], 'trước 15:00 chưa là lượt ra');
	assert.deepEqual(pick(list, at('15:00'), DEVICE), ['DT1:out']);
	assert.deepEqual(pick(list, at('18:00'), DEVICE), ['DT1:out']);
	assert.deepEqual(
		pick(list, at('18:01'), DEVICE),
		[],
		'sau 18:00 không phải lượt ra (19:00 là ca trực)',
	);
	// Buổi có giờ riêng cùng ngày vẫn theo cấu hình máy chấm công
	assert.deepEqual(pick([sessions[0]], at('06:30'), DEVICE), []);
});

test('matchSessions: ngày có nhiều buổi cùng giờ (đều chưa đặt giờ) ⇒ 1 lượt vào / ra tính cho mọi buổi', () => {
	const list = [DTLT, { ...DTLT, session_id: 'DT2' }];
	assert.deepEqual(pick(list, at('07:50'), DEVICE), ['DT1:in:present', 'DT2:in:present']);
	assert.deepEqual(pick(list, at('15:05'), DEVICE), ['DT1:out', 'DT2:out']);
	// Buổi khác giờ bắt đầu: lượt vào vẫn chỉ vào buổi gần nhất, dù cách đều 2 buổi
	const apart = [
		{ session_id: 'A', start_time: '08:00', end_time: '11:00' },
		{ session_id: 'B', start_time: '09:00', end_time: '11:00' },
	];
	assert.deepEqual(pick(apart, at('08:30'), DEVICE), ['A:in:late']);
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
