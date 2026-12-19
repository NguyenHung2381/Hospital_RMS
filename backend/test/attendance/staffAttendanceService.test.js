// Điểm danh học viên (attendance/staffAttendanceService) với CSDL giả: bảng điểm danh
// 1 ngày ghép bản ghi + ca chưa điểm danh + đơn xin phép (nghỉ có phép, đơn duyệt được
// ưu tiên), ca trực chấm ở máy trùm ca theo mẫu thì không báo vắng.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};

const S = {};
const log = install(async (text) => {
	if (text.includes('FROM staff_attendance a')) return S.records;
	if (
		text.includes(
			'FROM trainees WHERE ((trainees.user_id = @user_id OR trainees.staff_user_id = @user_id)',
		)
	)
		return S.trainee ? [S.trainee] : [];
	return [];
});

const shiftService = require('../../src/modules/attendance/shiftService');
const leaveRequestService = require('../../src/modules/attendance/leaveRequestService');
const leavePolicy = require('../../src/utils/leavePolicy');
shiftService.planForDate = async () => S.plan;
shiftService.traineePeriods = async () => S.periods;
shiftService.listPatterns = async () => [];
shiftService.shiftsMap = async () => new Map();
leaveRequestService.coveringDate = async () => S.leaves;
leavePolicy.getPolicy = async () => ({
	enabled: true,
	backdateDays: 3,
	aheadDays: 90,
	maxSpanDays: 31,
});

const svc = require('../../src/modules/attendance/staffAttendanceService');
const { todayKeyVN } = require('../../src/utils/vnDate');

const ADMIN = { id: 'ADM', permissions: new Set(['system:manage']), permissionScopes: new Map() };
const SHIFT = (id, name, start, end) => ({
	id,
	name,
	code: name[0],
	start_time: start,
	end_time: end,
	checkin_before_min: 30,
	checkout_after_min: 60,
	grace_min: 5,
	is_active: true,
});
const DATE = '2026-01-05'; // đã qua ⇒ ca chưa điểm danh là "vắng"
// id = mã hồ sơ học viên (phân ca / điểm danh theo hồ sơ); user_id = tài khoản nếu có
const trainee = (id, full_name) => ({
	id,
	trainee_id: id,
	user_id: `ACC${id}`,
	full_name,
	department_name: 'Khoa A',
	periods: [
		{
			course_id: 'K1',
			course_name: 'Khóa 1',
			shift_pattern_id: null,
			start_date: '2026-01-01',
			end_date: null,
		},
	],
});
const leave = (id, traineeId, over = {}) => ({
	id,
	user_id: `ACC${traineeId}`,
	trainee_id: traineeId,
	full_name: `Tên ${traineeId}`,
	department_name: 'Khoa A',
	course_id: 'K1',
	course_name: 'Khóa 1',
	type: 'absent',
	status: 'approved',
	shift_id: null,
	shift_name: null,
	arrive_time: null,
	reason: 'Ốm',
	...over,
});

const reset = (over = {}) => {
	Object.assign(S, {
		records: [],
		plan: {
			trainees: [trainee('U1', 'Bình'), trainee('U2', 'An')],
			patterns: [
				{
					id: 1,
					name: 'HC',
					is_default: true,
					days: { 1: [1, 2], 2: [1, 2], 3: [1, 2], 4: [1, 2], 5: [1, 2], 6: [], 7: [] },
				},
			],
			shifts: new Map([
				[1, SHIFT(1, 'Sáng', '07:00', '11:00')],
				[2, SHIFT(2, 'Chiều', '13:00', '17:00')],
			]),
		},
		leaves: [],
		trainee: { id: 'HV1', full_name: 'Bình' },
		periods: [],
		...over,
	});
	log.length = 0;
};
const row = (rows, traineeId, shift) =>
	rows.find((r) => r.trainee_id === traineeId && (r.shift_id ?? null) === shift);

test('getByDate: phạm vi khoa mà người xem không thuộc khoa nào ⇒ rỗng, không truy vấn', async () => {
	reset();
	const actor = {
		id: 'X',
		department_id: null,
		permissions: new Set(['staff_attendance:read']),
		permissionScopes: new Map([['staff_attendance:read', 'department']]),
	};
	assert.deepEqual(await svc.getByDate(DATE, actor), []);
	assert.equal(log.length, 0);
});

test('getByDate: bản ghi đã điểm danh + ca theo mẫu chưa điểm danh (đã qua ⇒ vắng), không lặp ca đã có', async () => {
	reset({
		records: [
			{
				id: 10,
				trainee_id: 'U1',
				shift_id: 1,
				full_name: 'Bình',
				shift_start_at: new Date('2026-01-05T00:00:00Z'),
			},
		],
	});
	const rows = await svc.getByDate(DATE, ADMIN);
	assert.equal(rows.length, 4, '2 học viên × 2 ca');
	assert.equal(row(rows, 'U1', 1).status, 'checked');
	assert.equal(row(rows, 'U1', 1).key, 'r10');
	for (const [u, s] of [
		['U1', 2],
		['U2', 1],
		['U2', 2],
	])
		assert.equal(row(rows, u, s).status, 'absent', `${u} ca ${s}`);
	// Xếp theo giờ bắt đầu ca rồi tên
	assert.deepEqual(
		rows.map((r) => `${r.full_name}/${r.shift_id}`),
		['An/1', 'Bình/1', 'An/2', 'Bình/2'],
	);
});

test('getByDate: ca trực chấm ở máy (không xếp lịch) trùm giờ ca theo mẫu ⇒ không báo vắng ca đó', async () => {
	reset({
		records: [
			{
				id: 11,
				trainee_id: 'U1',
				shift_id: 9,
				full_name: 'Bình',
				// Trực 24h 07:00 05/01 → 07:00 06/01 giờ VN
				shift_start_at: new Date('2026-01-05T00:00:00Z'),
				shift_end_at: new Date('2026-01-06T00:00:00Z'),
			},
			{
				id: 12,
				trainee_id: 'U2',
				shift_id: 8,
				full_name: 'An',
				// Trực đêm 17:30 → 07:00: không trùm ca sáng / chiều
				shift_start_at: new Date('2026-01-05T10:30:00Z'),
				shift_end_at: new Date('2026-01-06T00:00:00Z'),
			},
		],
	});
	const rows = await svc.getByDate(DATE, ADMIN);
	assert.deepEqual(rows.map((r) => `${r.trainee_id}/${r.shift_id}/${r.status}`).sort(), [
		'U1/9/checked',
		'U2/1/absent',
		'U2/2/absent',
		'U2/8/checked',
	]);
});

test('getByDate: ngày có ca trực (ở lại sau 19:00) không báo vắng ca theo mẫu', async () => {
	reset({
		records: [
			{
				id: 13,
				trainee_id: 'U1',
				shift_id: null,
				is_duty: true,
				shift_name: 'Ca trực',
				full_name: 'Bình',
				shift_start_at: null,
				shift_end_at: null,
				check_in_at: new Date('2026-01-05T11:00:00Z'),
			},
		],
	});
	const rows = await svc.getByDate(DATE, ADMIN);
	assert.deepEqual(rows.map((r) => `${r.trainee_id}/${r.shift_id}/${r.status}`).sort(), [
		'U1/null/checked',
		'U2/1/absent',
		'U2/2/absent',
	]);
	assert.equal(rows.find((r) => r.trainee_id === 'U1').is_duty, true);
});

test('getByDate: ca chưa kết thúc ⇒ "chưa điểm danh" chứ không phải vắng', async () => {
	reset();
	const future = '2099-01-05';
	S.plan.trainees = [
		{
			...trainee('U1', 'Bình'),
			periods: [{ ...trainee('U1').periods[0], start_date: '2098-01-01' }],
		},
	];
	const rows = await svc.getByDate(future, ADMIN);
	assert.ok(rows.length > 0 && rows.every((r) => r.status === 'pending'));
});

test('getByDate: đơn nghỉ cả ngày đã duyệt ⇒ ca chưa điểm danh thành "nghỉ có phép", ca đã điểm danh giữ nguyên', async () => {
	reset({
		records: [{ id: 10, trainee_id: 'U1', shift_id: 1, full_name: 'Bình' }],
		leaves: [leave(1, 'U1')],
	});
	const rows = await svc.getByDate(DATE, ADMIN);
	assert.equal(row(rows, 'U1', 1).status, 'checked');
	assert.equal(row(rows, 'U1', 1).leave.id, 1, 'vẫn hiện đơn');
	assert.equal(row(rows, 'U1', 2).status, 'excused');
	assert.equal(row(rows, 'U2', 2).leave, undefined);
});

test('getByDate: đơn của khóa này không áp vào ca của khóa khác cùng ngày', async () => {
	reset({
		// U1 đã chấm ca Sáng ở khóa K2; ca Chiều của khóa K1 (theo mẫu) chưa chấm
		records: [{ id: 11, trainee_id: 'U1', shift_id: 1, course_id: 'K2', full_name: 'Bình' }],
		leaves: [leave(7, 'U1', { course_id: 'K1' })],
	});
	const rows = await svc.getByDate(DATE, ADMIN);
	assert.equal(row(rows, 'U1', 1).leave, undefined, 'ca của K2 không nhận đơn của K1');
	assert.equal(row(rows, 'U1', 2).status, 'excused');
	assert.equal(row(rows, 'U1', 2).leave.id, 7);
});

test('getByDate: đơn theo ca chỉ gắn đúng ca; đơn xin muộn / chờ duyệt không đổi trạng thái', async () => {
	reset({
		leaves: [
			leave(2, 'U2', { shift_id: 2, shift_name: 'Chiều' }),
			leave(3, 'U1', { type: 'late', arrive_time: '07:30' }),
		],
	});
	const rows = await svc.getByDate(DATE, ADMIN);
	assert.equal(row(rows, 'U2', 1).leave, undefined);
	assert.equal(row(rows, 'U2', 2).status, 'excused');
	assert.equal(row(rows, 'U1', 1).status, 'absent', 'đơn xin muộn không thành nghỉ có phép');
	assert.equal(row(rows, 'U1', 1).leave.arrive_time, '07:30');
});

test('getByDate: học viên có đơn nhưng không có dòng nào ⇒ thêm 1 dòng, ưu tiên đơn đã duyệt', async () => {
	reset({
		leaves: [
			leave(4, 'U3', { status: 'pending' }),
			leave(5, 'U3'),
			leave(6, 'U4', { status: 'pending' }),
		],
	});
	const rows = await svc.getByDate(DATE, ADMIN);
	const u3 = rows.filter((r) => r.trainee_id === 'U3');
	assert.equal(u3.length, 1, 'mỗi học viên 1 dòng');
	assert.deepEqual([u3[0].key, u3[0].status, u3[0].leave.id], ['l5', 'excused', 5]);
	assert.equal(row(rows, 'U4', null).status, 'pending');
	assert.equal(row(rows, 'U4', null).work_date, DATE);
});

test('getMine: không phải học viên — lịch 7 ngày trống, vẫn trả IP hiện tại', async () => {
	reset({ trainee: null });
	const r = await svc.getMine('U9', '::ffff:192.168.1.2');
	assert.equal(r.is_trainee, false);
	assert.equal(r.is_internal, false);
	assert.equal(r.week.length, 7);
	assert.equal(r.week[0].date, todayKeyVN());
	assert.ok(r.week.every((d) => d.course_id === null && d.shifts === null));
	assert.equal(r.current_course, null);
	assert.equal(r.client_ip, '192.168.1.2');
	assert.ok(!('options' in r), 'không còn bấm điểm danh trên web');
	assert.deepEqual(r.leave, { enabled: true, backdate_days: 3, ahead_days: 90, max_span_days: 31 });
});
