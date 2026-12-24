// Tab "Vân tay" của khóa học (courseFingerprintService): học viên đã / chưa đăng ký vân tay.
//   - gộp ngón từ máy chủ (trainee_fingerprints), máy báo lên (finger_indexes) và máy đã được
//     chép xuống (fp_hashes); mã cũ đã ghép tính cho học viên;
//   - chỉ trả số ngón + tên máy, không trả mẫu vân tay;
//   - lọc theo chương trình; khóa không chấm bằng máy / chưa có máy ⇒ cờ cho giao diện.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let state;
const reset = () => {
	state = {
		course: { id: 'KH1', attendance_methods: null },
		enrollments: [
			{
				enrollment_id: 'DK1',
				trainee_id: 'HV00000001',
				full_name: 'An',
				internal: false,
				program_id: 'P1',
				program_name: 'CT 1',
			},
			{
				enrollment_id: 'DK2',
				trainee_id: 'HV00000002',
				full_name: 'Bình',
				internal: true,
				program_id: 'P1',
				program_name: 'CT 1',
			},
			{
				enrollment_id: 'DK3',
				trainee_id: 'HV00000003',
				full_name: 'Chi',
				internal: false,
				program_id: 'P2',
				program_name: 'CT 2',
			},
			{
				enrollment_id: 'DK4',
				trainee_id: 'TRN_OLD',
				full_name: 'Dũng',
				internal: false,
				program_id: 'P2',
				program_name: 'CT 2',
			},
		],
		devices: 1,
		deviceRows: [],
		serverFingers: [],
		settings: {},
	};
};
reset();

const log = install(async (text, inputs) => {
	if (/FROM courses c LEFT JOIN training_types/.test(text))
		return state.course ? [state.course] : [];
	if (/FROM course_enrollments e/.test(text))
		return state.enrollments.filter(
			(e) => !inputs.program_id || e.program_id === inputs.program_id,
		);
	if (/SELECT COUNT\(\*\) AS n FROM attendance_devices/.test(text)) return [{ n: state.devices }];
	if (/WITH pins AS/.test(text)) return state.deviceRows;
	if (/FROM trainee_fingerprints/.test(text)) return state.serverFingers;
	if (/system_settings/i.test(text)) return [];
	return [];
});
const systemSettingService = require('../../src/modules/settings/systemSettingService');
systemSettingService.getValue = async (k) => state.settings[k] ?? null;

const svc = require('../../src/modules/attendanceDevices/courseFingerprintService');

test('fingersOfHashes: chỉ lấy khóa là số ngón; chuỗi hỏng ⇒ rỗng', () => {
	assert.deepEqual(svc.fingersOfHashes('{"0":"a","6":"b","x":"c"}'), [0, 6]);
	assert.deepEqual(svc.fingersOfHashes('rác'), []);
	assert.deepEqual(svc.fingersOfHashes(null), []);
});

test('gộp ngón từ máy chủ + máy báo + máy được chép, không đếm trùng; mã cũ đã ghép tính cho học viên', async () => {
	reset();
	state.serverFingers = [{ trainee_id: 'HV00000001', finger_index: 6 }];
	state.deviceRows = [
		// máy A báo ngón 6, 7 cho mã HV
		{
			trainee_id: 'HV00000001',
			device_id: 1,
			device_name: 'Máy A',
			serial_no: 'S1',
			finger_indexes: [6, 7],
			fp_hashes: null,
			on_device: true,
			last_punch_at: '2026-12-10T01:00:00Z',
		},
		// máy B được chép ngón 7 (fp_hashes), lượt chấm mới hơn
		{
			trainee_id: 'HV00000001',
			device_id: 2,
			device_name: null,
			serial_no: 'S2',
			finger_indexes: null,
			fp_hashes: '{"7":"h"}',
			on_device: true,
			last_punch_at: '2026-12-12T01:00:00Z',
		},
		// Bình: có tên trên máy nhưng chưa có vân tay
		{
			trainee_id: 'HV00000002',
			device_id: 1,
			device_name: 'Máy A',
			serial_no: 'S1',
			finger_indexes: [],
			fp_hashes: '{}',
			on_device: true,
			last_punch_at: null,
		},
		// Chi: mã cũ đã ghép (dòng trả theo trainee_id) có 1 ngón
		{
			trainee_id: 'HV00000003',
			device_id: 1,
			device_name: 'Máy A',
			serial_no: 'S1',
			finger_indexes: [1],
			fp_hashes: null,
			on_device: 'true',
			last_punch_at: null,
		},
	];
	const r = await svc.listForCourse('KH1');
	assert.equal(r.total, 4);
	assert.equal(r.registered, 2);
	assert.equal(r.missing, 2);
	assert.equal(r.device_method, true);
	assert.equal(r.training_devices, 1);
	const [an, binh, chi, dung] = r.items;
	assert.deepEqual(
		{ fingers: an.fingers, devices: an.devices, last: an.last_punch_at, pin: an.pin },
		{ fingers: 2, devices: ['Máy A', 'S2'], last: '2026-12-12T01:00:00.000Z', pin: '00000001' },
	);
	assert.equal(binh.registered, false);
	assert.equal(binh.on_device, true);
	assert.equal(binh.internal, true);
	assert.equal(chi.registered, true);
	assert.equal(chi.fingers, 1);
	// Mã học viên cũ không có dạng HV + 8 số ⇒ không có mã trên máy
	assert.equal(dung.pin, null);
	assert.equal(dung.on_device, false);
	// Không trường nào mang mẫu vân tay / băm
	for (const it of r.items) {
		assert.ok(!('fp_hashes' in it) && !('template_enc' in it) && !('finger_indexes' in it));
	}
	// Câu tra máy chỉ lấy máy dùng cho đào tạo, mã ghép đang dùng
	const q = log.find((x) => /WITH pins AS/.test(x.text)).text;
	assert.match(q, /purpose IN \('training', 'both'\)/);
	assert.match(q, /old_deleted_at IS NULL/);
	assert.ok(!/template_enc/.test(q));
});

test('listForTrainees: gộp như tab của khóa, chỉ số ngón + máy; danh sách rỗng ⇒ không tra máy', async () => {
	reset();
	state.serverFingers = [{ trainee_id: 'HV00000001', finger_index: 6 }];
	state.deviceRows = [
		{
			trainee_id: 'HV00000001',
			device_name: 'Máy A',
			finger_indexes: [6, 7],
			fp_hashes: null,
			on_device: true,
		},
		{
			trainee_id: 'HV00000002',
			device_name: 'Máy A',
			finger_indexes: [],
			fp_hashes: '{}',
			on_device: true,
		},
	];
	assert.deepEqual(await svc.listForTrainees(['HV00000001', 'HV00000002', 'HV00000003']), [
		{ trainee_id: 'HV00000001', fingers: 2, on_device: true, devices: ['Máy A'] },
		{ trainee_id: 'HV00000002', fingers: 0, on_device: true, devices: [] },
	]);
	log.length = 0;
	assert.deepEqual(await svc.listForTrainees([]), []);
	assert.equal(log.length, 0);
});

test('lọc theo chương trình; không học viên ⇒ không tra máy', async () => {
	reset();
	const r = await svc.listForCourse('KH1', { programId: 'P2' });
	assert.deepEqual(
		r.items.map((x) => x.enrollment_id),
		['DK3', 'DK4'],
	);

	// An học thêm CT 2 trong cùng khóa (2 ghi danh): không lọc ⇒ 1 dòng, ghép tên chương trình, đếm 1 người
	state.enrollments.push({
		enrollment_id: 'DK5',
		trainee_id: 'HV00000001',
		full_name: 'An',
		internal: false,
		program_id: 'P2',
		program_name: 'CT 2',
	});
	const all = await svc.listForCourse('KH1');
	assert.equal(all.total, 4);
	assert.equal(all.missing, 4);
	assert.equal(all.items.find((x) => x.trainee_id === 'HV00000001').program_name, 'CT 1, CT 2');
	assert.deepEqual(
		(await svc.listForCourse('KH1', { programId: 'P2' })).items.map((x) => x.enrollment_id),
		['DK3', 'DK4', 'DK5'],
	);

	state.enrollments = [];
	log.length = 0;
	const empty = await svc.listForCourse('KH1');
	assert.equal(empty.total, 0);
	assert.ok(!log.some((x) => /WITH pins AS|trainee_fingerprints/.test(x.text)));
});

test('khóa không chấm bằng máy (loại hình) / không có máy ⇒ cờ cho giao diện; khóa lạ ⇒ 404', async () => {
	reset();
	state.course = { id: 'KH1', attendance_methods: 'qr' };
	state.devices = 0;
	const r = await svc.listForCourse('KH1');
	assert.equal(r.device_method, false);
	assert.equal(r.training_devices, 0);
	state.course = null;
	await assert.rejects(svc.listForCourse('KHX'), { statusCode: 404 });
});
