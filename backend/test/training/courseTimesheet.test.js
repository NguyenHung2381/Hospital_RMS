// Bảng chấm công của khóa (courseTimesheetService + courseTimesheetWorkbook):
//   - khoảng ngày mặc định / chọn tay;
//   - ô ca: tính bằng đúng buildDayRows của màn Điểm danh học viên — ca xếp mà không chấm ⇒ vắng,
//     đơn nghỉ đã duyệt ⇒ có phép, dòng của khóa khác bị bỏ;
//   - file Excel có đúng sheet, ký hiệu và cột tổng.
const test = require('node:test');
const assert = require('node:assert/strict');
const svc = require('../../src/modules/attendance/courseTimesheetService');
const {
	buildCourseTimesheetWorkbook,
} = require('../../src/modules/attendance/courseTimesheetWorkbook');

test('khoảng ngày: mặc định tối đa 93 ngày gần nhất của khóa; chọn tay thì kiểm tra', () => {
	const today = '2026-12-14';
	assert.deepEqual(
		svc.resolveRange({ start_date: '2026-12-01', end_date: '2027-01-30' }, {}, today),
		{
			from: '2026-12-01',
			to: '2026-12-14',
		},
	);
	// Khóa đã kết thúc: tới ngày kết thúc
	assert.deepEqual(
		svc.resolveRange({ start_date: '2026-10-01', end_date: '2026-10-20' }, {}, today),
		{
			from: '2026-10-01',
			to: '2026-10-20',
		},
	);
	// Khóa dài: chỉ 93 ngày cuối
	const long = svc.resolveRange({ start_date: '2026-01-01', end_date: null }, {}, today);
	assert.equal(long.to, today);
	assert.equal((Date.parse(long.to) - Date.parse(long.from)) / 86400000, svc.MAX_DAYS - 1);
	// Khóa chưa khai giảng: xem từ ngày khai giảng
	assert.deepEqual(svc.resolveRange({ start_date: '2027-01-05', end_date: null }, {}, today), {
		from: '2027-01-05',
		to: '2027-01-05',
	});
	assert.deepEqual(svc.resolveRange({}, { from: '2026-12-01', to: '2026-12-02' }, today), {
		from: '2026-12-01',
		to: '2026-12-02',
	});
	assert.throws(() => svc.resolveRange({}, { from: '2026-12-02', to: '2026-12-01' }), {
		statusCode: 400,
	});
	assert.throws(() => svc.resolveRange({}, { from: '2026-01-01', to: '2026-12-01' }), {
		statusCode: 400,
	});
	assert.throws(() => svc.resolveRange({}, { from: '2026-12-01' }), { statusCode: 400 });
});

test('ô ca: ca xếp không chấm ⇒ vắng, có phép, muộn, khóa khác bị bỏ', () => {
	const pattern = {
		id: 1,
		is_default: true,
		days: { 1: [10], 2: [10], 3: [10], 4: [10], 5: [10], 6: [], 7: [] },
	};
	const shift = {
		id: 10,
		name: 'Ca sáng',
		code: 'S',
		start_time: '07:00',
		end_time: '11:30',
		checkin_before_min: 30,
		checkout_after_min: 30,
		grace_min: 5,
		is_active: true,
	};
	const plan = {
		patterns: [pattern],
		shifts: new Map([[10, shift]]),
		trainees: [
			{
				id: 'HV1',
				trainee_id: 'HV1',
				full_name: 'An',
				periods: [
					{
						course_id: 'KH1',
						course_name: 'K1',
						shift_pattern_id: 1,
						start_date: '2026-12-07',
						end_date: '2026-12-31',
					},
				],
			},
			// Học viên khóa khác — không được lọt vào bảng
			{ id: 'HV9', trainee_id: 'HV9', full_name: 'Khác', periods: [] },
		],
	};
	const records = [
		// Thứ 2 07/12: muộn 12 phút
		{
			id: 1,
			trainee_id: 'HV1',
			full_name: 'An',
			course_id: 'KH1',
			work_date: '2026-12-07',
			shift_id: 10,
			shift_name: 'Ca sáng',
			shift_code: 'S',
			shift_start_at: '2026-12-07T00:00:00Z',
			shift_end_at: '2026-12-07T04:30:00Z',
			check_in_at: '2026-12-07T00:12:00Z',
			late_min: 12,
			in_hm: '07:12',
			is_duty: false,
		},
		// Thứ 3 08/12: có mặt
		{
			id: 2,
			trainee_id: 'HV1',
			full_name: 'An',
			course_id: 'KH1',
			work_date: '2026-12-08',
			shift_id: 10,
			shift_name: 'Ca sáng',
			shift_code: 'S',
			shift_start_at: '2026-12-08T00:00:00Z',
			shift_end_at: '2026-12-08T04:30:00Z',
			check_in_at: '2026-12-07T23:58:00Z',
			late_min: 0,
			in_hm: '06:58',
			is_duty: false,
		},
	];
	const leaves = [
		{
			id: 5,
			trainee_id: 'HV1',
			user_id: 'U1',
			full_name: 'An',
			course_id: null,
			shift_id: null,
			type: 'absent',
			status: 'approved',
			from_date: '2026-12-10',
			// Trùm cả thứ 7 (không xếp ca): ngày đó không thành ô "có phép"
			to_date: '2026-12-12',
		},
	];
	const grid = svc.shiftGrid({
		courseId: 'KH1',
		dates: ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-12'],
		traineeIds: ['HV1'],
		records,
		plan,
		leaves,
	});
	const g = grid.get('HV1');
	assert.equal(g.cells['2026-12-07'].code, 'late');
	assert.equal(g.cells['2026-12-07'].shifts[0].late_min, 12);
	assert.equal(g.cells['2026-12-07'].shifts[0].check_in, '07:12');
	assert.equal(g.cells['2026-12-08'].code, 'present');
	assert.equal(g.cells['2026-12-09'].code, 'absent');
	assert.equal(g.cells['2026-12-10'].code, 'excused');
	// Thứ 7: mẫu ca không xếp ca ⇒ không có ô
	assert.equal(g.cells['2026-12-12'], undefined);
	assert.deepEqual(g.totals, { present: 1, late: 1, absent: 1, excused: 1, duty: 0 });
	assert.ok(!grid.has('HV9'));

	// Lượt chấm của khóa khác cùng ngày không tính cho khóa này
	const other = svc.shiftGrid({
		courseId: 'KH2',
		dates: ['2026-12-08'],
		traineeIds: ['HV1'],
		records,
		plan,
		leaves: [],
	});
	assert.deepEqual(other.get('HV1').cells, {});
});

test('file Excel: sheet theo ca, ký hiệu, học viên nội viện không có trong bảng', () => {
	const data = {
		course: { id: 'KH1', name: 'Khóa 1', attendance_mode: 'shift' },
		programName: 'CT 1',
		from: '2026-12-07',
		to: '2026-12-08',
		days: ['2026-12-07', '2026-12-08'],
		items: [
			{
				enrollment_id: 'E1',
				trainee_id: 'HV1',
				full_name: 'An',
				internal: false,
				program_name: 'CT 1',
				days: { '2026-12-07': { code: 'late', shifts: [] } },
				shift_totals: { present: 0, late: 1, absent: 0, excused: 0, duty: 0 },
				in_shift_view: true,
			},
			// An học thêm CT 2 trong cùng khóa: bảng tính theo người nên không lặp
			{
				enrollment_id: 'E3',
				trainee_id: 'HV1',
				full_name: 'An',
				internal: false,
				program_name: 'CT 2',
				days: { '2026-12-07': { code: 'late', shifts: [] } },
				shift_totals: { present: 0, late: 1, absent: 0, excused: 0, duty: 0 },
				in_shift_view: false,
			},
			{
				enrollment_id: 'E2',
				trainee_id: 'HV2',
				full_name: 'Bình',
				internal: true,
				program_name: 'CT 1',
				days: {},
				shift_totals: { present: 0, late: 0, absent: 0, excused: 0, duty: 0 },
				in_shift_view: false,
			},
		],
	};
	const wb = buildCourseTimesheetWorkbook(data);
	assert.deepEqual(
		wb.worksheets.map((w) => w.name),
		['Theo ca'],
	);
	const values = (ws) => {
		const out = [];
		ws.eachRow((row) => out.push(row.values.slice(1).map((v) => (v == null ? '' : String(v)))));
		return out;
	};
	const byShift = values(wb.getWorksheet('Theo ca'));
	assert.ok(byShift.some((r) => r.includes('An') && r[4] === 'M'));
	assert.ok(!byShift.some((r) => r.includes('Bình')));
	assert.equal(byShift.filter((r) => r.includes('An')).length, 1, 'mỗi học viên 1 dòng ở bảng ca');
	assert.ok(
		byShift.some((r) => r.some((v) => v.includes('2 học viên'))),
		'đếm theo người',
	);
});

test('file Excel: khóa không chấm công ⇒ 1 sheet báo không chấm công', () => {
	const wb = buildCourseTimesheetWorkbook({
		course: { id: 'KH1', name: 'Khóa 1', attendance_mode: 'none' },
		programName: null,
		from: '2026-12-07',
		to: '2026-12-08',
		days: null,
		items: [],
	});
	assert.equal(wb.worksheets.length, 1);
	assert.equal(wb.worksheets[0].getCell(1, 1).value, 'Khóa học không chấm công');
});
