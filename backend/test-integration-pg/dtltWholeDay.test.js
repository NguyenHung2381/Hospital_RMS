// Đào tạo liên tục chấm công theo ca, cả ngày + ca trực (2027-03-24_cham_cong_chi_theo_ca.sql) — trên
// PostgreSQL THẬT, trong transaction rồi ROLLBACK. Đi trọn luồng: lượt chấm ở máy ⇒ công theo ca,
// ca trực (staff_attendance) ⇒ bảng chấm công của khóa, Bảng công, tab Lượt chấm. Buổi học không
// nhận lượt chấm.
//
//   npm run test:pg
//
// Kết nối: như adapter.test.js (PG_TEST_HOST / PORT / DATABASE / USER / PASSWORD).
const test = require('node:test');
const assert = require('node:assert/strict');

Object.assign(process.env, {
	DB_SERVER: process.env.PG_TEST_HOST || '127.0.0.1',
	DB_PORT: process.env.PG_TEST_PORT || '5432',
	DB_DATABASE: process.env.PG_TEST_DATABASE || 'rms_hospital',
	DB_USER: process.env.PG_TEST_USER || 'rms_app',
	DB_PASSWORD: process.env.PG_TEST_PASSWORD || '',
	DB_ENCRYPT: 'false',
});

const db = require('../src/config/db');
const { addDays, weekdayOf } = require('../src/utils/attendanceShift');
const { todayKeyVN } = require('../src/utils/vnDate');

const HC = { start: '08:00', end: '16:00', before: 120, after: 120, grace: 15 };

test('ĐTLT: lượt chấm chỉ tính công theo ca và ca trực, không ghi vào buổi học (rollback)', async (t) => {
	const { sql } = db;
	const pool = await db.getPool();
	const tx = new sql.Transaction(pool);
	await tx.begin();
	const real = { getPool: db.getPool, withTransaction: db.withTransaction };
	db.getPool = async () => ({ request: () => new sql.Request(tx) });
	db.withTransaction = async (fn) => fn(tx);
	t.after(async () => {
		Object.assign(db, real);
		await tx.rollback();
		await pool.close();
	});
	// Trước khi require service (chúng lấy broadcast lúc require)
	require('../src/modules/events/eventService').broadcast = () => {};
	const settings = { MODULE_ATTENDANCE: 'true' };
	require('../src/modules/settings/systemSettingService').getValue = async (key, fallback) =>
		settings[key] ?? fallback;
	const matcher = require('../src/modules/attendanceDevices/punchMatcher');
	const { getCourseTimesheet } = require('../src/modules/attendance/courseTimesheetService');
	const {
		getTimesheet,
		getExportData,
	} = require('../src/modules/attendanceDevices/timesheetService');
	const { listPunches } = require('../src/modules/attendanceDevices/deviceAdminService');

	const q = async (text, inputs = {}) => {
		const req = new sql.Request(tx);
		for (const [k, v] of Object.entries(inputs)) req.input(k, v);
		return (await req.query(text)).recordset;
	};

	// Ngày học: thứ 3–5 gần nhất đã qua (hôm trước và sáng hôm sau đều là ngày có ca)
	const today = todayKeyVN();
	let day = addDays(today, -2);
	while (weekdayOf(day) > 4 || weekdayOf(day) < 2) day = addDays(day, -1);
	const next = addDays(day, 1);
	const before = addDays(day, -1);

	await q("UPDATE shift_patterns SET is_default = 'false' WHERE is_default");
	const [shift] = await q(
		`INSERT INTO work_shifts (name, code, color, start_time, end_time, checkin_before_min, checkout_after_min, grace_min)
     VALUES ('Ca thử', 'TSTHC', 'blue', @start, @end, @before, @after, @grace) RETURNING id`,
		HC,
	);
	// Chỉ còn ca của test: máy nhận lượt chấm vào mọi ca đang dùng
	await q('UPDATE work_shifts SET is_active = false WHERE id <> @id', { id: shift.id });
	const [pattern] = await q(
		`INSERT INTO shift_patterns (name, days)
     SELECT 'Mẫu thử', jsonb_object_agg(d::text, CASE WHEN d < 6 THEN jsonb_build_array(CAST(@s AS int)) ELSE '[]'::jsonb END)
     FROM generate_series(1, 7) d RETURNING id`,
		{ s: shift.id },
	);
	await q(`INSERT INTO training_types (id, name) VALUES ('TRNTP-DTLT', 'ĐTLT')
           ON CONFLICT (id) DO NOTHING`);
	await q(
		"UPDATE training_types SET attendance_mode = 'shift', shift_pattern_id = @p, attendance_methods = NULL WHERE id = 'TRNTP-DTLT'",
		{ p: pattern.id },
	);

	// Khóa bao cả tháng, lớp chỉ học 2 ngày
	await q(
		`INSERT INTO courses (id, name, training_type_id, start_date, end_date) VALUES
     ('KH209901010001', 'Khóa thử', 'TRNTP-DTLT', @from, @to)`,
		{ from: addDays(day, -30), to: addDays(today, 30) },
	);
	await q(
		"INSERT INTO training_programs (id, name, code) VALUES ('CT209901010001', 'CT thử', 'TSTCT1')",
	);
	await q(
		`INSERT INTO course_programs (id, course_id, program_id, class_no, start_date, end_date, opened_at)
     VALUES ('CP209901010001', 'KH209901010001', 'CT209901010001', 1, @from, @to, now())`,
		{ from: day, to: next },
	);
	await q(`INSERT INTO trainees (id, full_name, is_employee) VALUES
           ('HV99990001', 'Ngoại viện', false), ('HV99990002', 'Nội viện', true)`);
	await q(`INSERT INTO course_enrollments (id, course_id, trainee_id, program_id, status) VALUES
           ('DK209901010001', 'KH209901010001', 'HV99990001', 'CT209901010001', 'approved'),
           ('DK209901010002', 'KH209901010001', 'HV99990002', 'CT209901010001', 'approved')`);
	// 1 buổi có giờ trùng ca, 1 buổi chưa đặt giờ (tạo từ kế hoạch giảng dạy)
	await q(
		`INSERT INTO class_sessions (id, course_id, session_date, start_time, end_time) VALUES
     ('BH209901010001', 'KH209901010001', @d, '08:00', '16:00'), ('BH209901010002', 'KH209901010001', @d, NULL, NULL)`,
		{ d: day },
	);
	const [device] = await q(
		"INSERT INTO attendance_devices (serial_no, status, purpose) VALUES ('TESTDTLT01', 'active', 'training') RETURNING id",
	);
	const punch = async (pin, date, hhmm) =>
		(
			await q(
				`INSERT INTO attendance_punches (device_id, pin, punched_at) VALUES (@d, @pin, CAST(@at AS timestamptz)) RETURNING id`,
				{ d: device.id, pin, at: `${date}T${hhmm}:00+07:00` },
			)
		)[0].id;
	await t.test('hôm trước học, hôm sau trực: mỗi ngày 2 dấu, 1 ca', async () => {
		const ids = [];
		for (const [d, h] of [
			[day, '07:50'],
			[day, '16:05'],
			[next, '07:05'],
			[next, '20:30'],
		])
			ids.push(await punch('99990001', d, h));
		await matcher.matchPunches(ids);
		assert.deepEqual(
			await q("SELECT id FROM attendance WHERE session_id LIKE 'BH20990101%'"),
			[],
			'máy không ghi vào điểm danh buổi học',
		);
		const shifts = await q(
			`SELECT is_duty, to_char(work_date, 'YYYY-MM-DD') AS d, check_out_at IS NOT NULL AS has_out
       FROM staff_attendance WHERE trainee_id = 'HV99990001' ORDER BY work_date, is_duty`,
		);
		assert.deepEqual(
			shifts.map((s) => [s.d, s.is_duty, s.has_out]),
			[
				[day, false, true],
				[next, true, true],
			],
		);
	});

	await t.test(
		'bảng chấm công của khóa: ngày học, ngày trực; ngày ngoài lịch lớp không bị vắng',
		async () => {
			const sheet = await getCourseTimesheet('KH209901010001', { from: before, to: next });
			assert.equal(sheet.course.attendance_mode, 'shift');
			const a = sheet.items.find((x) => x.trainee_id === 'HV99990001');
			assert.equal(a.days[day].shifts.find((x) => x.status === 'present').check_in, '07:50');
			assert.deepEqual(
				[day, next].map((d) => a.days[d].shifts.map((s) => s.status)),
				[['present'], ['duty']],
			);
			assert.equal(
				a.days[before],
				undefined,
				'lớp chưa khai giảng (khóa đã bắt đầu) ⇒ không tính vắng',
			);
		},
	);

	await t.test(
		'nội viện: nhận ra học viên nhưng không có công; Bảng công chỉ hiện ca',
		async () => {
			await matcher.matchPunches([await punch('99990002', day, '07:40')]);
			const { rows } = await getTimesheet({ from: day, to: day, device_id: device.id });
			const names = (id) => rows.find((r) => r.trainee_id === id).shifts.map((s) => s.shift_name);
			assert.deepEqual(names('HV99990002'), []);
			assert.deepEqual(names('HV99990001'), ['Ca thử']);
		},
	);

	await t.test('tab Lượt chấm: đã tính / không vào ca / nội viện / mã lạ', async () => {
		// Ra / vào buổi trưa nằm giữa giờ vào và giờ ra ⇒ vẫn thuộc ca; 02:00 hôm trước: lớp chưa khai giảng
		await matcher.matchPunches([
			await punch('99990001', day, '11:30'),
			await punch('99990001', day, '13:00'),
			await punch('99990001', before, '02:00'),
			await punch('99990009', day, '08:00'),
		]);
		const list = async (status) =>
			(await listPunches({ status, device_id: device.id, from: before, to: next }))
				.map((p) => [p.pin, p.result, p.shift_name])
				.sort((a, b) => a.join().localeCompare(b.join()));
		assert.deepEqual(await list('matched'), [
			['99990001', 'counted', 'Ca thử'],
			['99990001', 'counted', 'Ca thử'],
			['99990001', 'counted', 'Ca thử'],
			['99990001', 'counted', 'Ca thử'],
			['99990001', 'counted', 'Ca trực'],
			['99990001', 'counted', 'Ca trực'],
		]);
		assert.deepEqual(await list('unmatched'), [
			['99990001', 'no_shift', null],
			['99990009', 'no_trainee', null],
		]);
		assert.deepEqual(await list('skipped'), [['99990002', 'internal', null]]);
		const { punches } = await getExportData({ from: day, to: day, device_id: device.id });
		assert.deepEqual(punches.map((p) => p.result).sort(), [
			'counted',
			'counted',
			'counted',
			'counted',
			'internal',
			'no_trainee',
		]);
	});

	await t.test(
		'ghép lại: học viên tạo hồ sơ sau khi chấm ⇒ nhận ra, tính lại không đổi công',
		async () => {
			await q(
				"INSERT INTO trainees (id, full_name, is_employee) VALUES ('HV99990009', 'Đến sau', false)",
			);
			const r = await matcher.rematchRecent(30);
			assert.equal(r.matched >= 1, true);
			const [n] = await q(
				"SELECT COUNT(*) AS n FROM staff_attendance WHERE trainee_id = 'HV99990001' AND work_date = @d",
				{ d: day },
			);
			assert.equal(Number(n.n), 1);
		},
	);

	await t.test('đổi giờ ca trực ⇒ ghép lại sửa giờ / đổi ngày trực thành ngày học', async () => {
		const duties = async () =>
			(
				await q(
					`SELECT to_char(work_date, 'YYYY-MM-DD') || ' ' || to_char(check_in_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'HH24:MI') AS x
           FROM staff_attendance WHERE trainee_id = 'HV99990003' AND is_duty ORDER BY 1`,
				)
			).map((r) => r.x);
		await q(
			"INSERT INTO trainees (id, full_name, is_employee) VALUES ('HV99990003', 'Về muộn', false)",
		);
		await q(`INSERT INTO course_enrollments (id, course_id, trainee_id, program_id, status) VALUES
             ('DK209901010003', 'KH209901010001', 'HV99990003', 'CT209901010001', 'approved')`);
		// Ngày đầu chấm nhiều lượt, dấu 2 buổi tối ⇒ chỉ là ngày trực; ngày sau học
		await matcher.matchPunches([
			await punch('99990003', day, '07:50'),
			await punch('99990003', day, '16:05'),
			await punch('99990003', day, '21:00'),
			await punch('99990003', next, '07:55'),
			await punch('99990003', next, '16:10'),
		]);
		const studyDays = async () =>
			(
				await q(
					`SELECT to_char(work_date, 'YYYY-MM-DD') AS d FROM staff_attendance
           WHERE trainee_id = 'HV99990003' AND NOT is_duty ORDER BY 1`,
				)
			).map((r) => r.d);
		assert.deepEqual(await duties(), [`${day} 07:50`]);
		assert.deepEqual(await studyDays(), [next]);
		Object.assign(settings, { ATTENDANCE_DUTY_IN_FROM: '16:00', ATTENDANCE_DUTY_IN_TO: '17:30' });
		await matcher.rematchRecent(30);
		assert.deepEqual(await duties(), [`${day} 16:05`], 'khung dấu 1 riêng của ca trực');
		settings.ATTENDANCE_DUTY_OUT_FROM = '21:30';
		await matcher.rematchRecent(30);
		assert.deepEqual(await duties(), []);
		assert.deepEqual(await studyDays(), [day, next], 'dấu 2 ngoài khung trực ⇒ lại là ngày học');
		for (const k of ['IN_FROM', 'IN_TO', 'OUT_FROM']) delete settings[`ATTENDANCE_DUTY_${k}`];
		await matcher.rematchRecent(30);
		assert.deepEqual(await duties(), [`${day} 07:50`]);
		assert.deepEqual(await studyDays(), [next]);
		await q("DELETE FROM course_enrollments WHERE id = 'DK209901010003'");
	});

	await t.test('sáng ghi ca học, tối mới có dấu 2 ⇒ ngày đó chỉ còn ca trực', async () => {
		await q(
			"INSERT INTO trainees (id, full_name, is_employee) VALUES ('HV99990004', 'Đi trực', false)",
		);
		await q(`INSERT INTO course_enrollments (id, course_id, trainee_id, program_id, status) VALUES
             ('DK209901010004', 'KH209901010001', 'HV99990004', 'CT209901010001', 'approved')`);
		const cells = async () => {
			const sheet = await getCourseTimesheet('KH209901010001', { from: day, to: day });
			const x = sheet.items.find((i) => i.trainee_id === 'HV99990004');
			return x.days[day].shifts.map((c) => [c.status, c.check_in, c.check_out]);
		};
		await matcher.matchPunches([await punch('99990004', day, '07:10')]);
		assert.deepEqual(await cells(), [['present', '07:10', null]]);
		await matcher.matchPunches([await punch('99990004', day, '22:15')]);
		assert.deepEqual(await cells(), [['duty', '07:10', '22:15']]);
		// Ngày sau có lượt mới ⇒ tính lại cả hôm trước, ca học không quay lại
		await matcher.matchPunches([await punch('99990004', next, '07:20')]);
		assert.deepEqual(await cells(), [['duty', '07:10', '22:15']]);
		// Thu hẹp khung trực ⇒ trở lại ngày học thiếu dấu 2
		settings.ATTENDANCE_DUTY_OUT_FROM = '22:30';
		await matcher.rematchRecent(30);
		assert.deepEqual(await cells(), [['present', '07:10', null]]);
		delete settings.ATTENDANCE_DUTY_OUT_FROM;
		await q("DELETE FROM course_enrollments WHERE id = 'DK209901010004'");
	});

	await t.test('khóa "Không chấm công": không có bảng ca, không tính công', async () => {
		await q("UPDATE courses SET attendance_mode = 'none' WHERE id = 'KH209901010001'");
		const sheet = await getCourseTimesheet('KH209901010001', { from: day, to: next });
		assert.equal(sheet.days, null);
		const { traineePeriods } = require('../src/modules/attendance/shiftService');
		assert.deepEqual(await traineePeriods({ from: day, to: day, traineeId: 'HV99990001' }), []);
		await q("UPDATE courses SET attendance_mode = NULL WHERE id = 'KH209901010001'");
	});

	await t.test('khoảng ngày mặc định của bảng: từ ngày mở lớp', async () => {
		const setClass = (opened, end) =>
			q(
				`UPDATE course_programs SET opened_at = CAST(@o AS timestamptz), end_date = @e
         WHERE id = 'CP209901010001'`,
				{ o: `${opened}T00:30:00+07:00`, e: end },
			);
		const from = async (opts = {}) => (await getCourseTimesheet('KH209901010001', opts)).from;
		// Mở sau ngày khai giảng ⇒ từ ngày mở (giờ VN); chọn tay vẫn xem được ngày trước đó
		await setClass(next, addDays(today, 30));
		assert.equal(await from(), next);
		assert.equal(await from({ programId: 'CT209901010001' }), next);
		assert.equal(await from({ from: before, to: next }), before);
		// Mở trước ngày khai giảng ⇒ từ ngày khai giảng của lớp
		await setClass(addDays(day, -10), addDays(today, 30));
		assert.equal(await from(), day);
		// Nhập bù: mở sau khi lớp đã kết thúc ⇒ từ ngày khai giảng của lớp
		await setClass(today, next);
		assert.equal(await from(), day);
	});

	await t.test('lớp chưa mở ⇒ chưa tính công', async () => {
		await q("UPDATE course_programs SET opened_at = NULL WHERE id = 'CP209901010001'");
		assert.equal(
			(await getCourseTimesheet('KH209901010001')).from,
			addDays(day, -30),
			'chưa có lớp mở ⇒ từ ngày khai giảng của khóa',
		);
		// Lượt 07:05 đã ghi là dấu 1 của ngày này; chỉ xét ngày chưa chấm
		await q('DELETE FROM staff_attendance WHERE work_date = @d', { d: next });
		const sheet = await getCourseTimesheet('KH209901010001', { from: next, to: next });
		assert.deepEqual(
			sheet.items.map((x) => x.days),
			[{}, {}],
		);
		const { traineePeriods } = require('../src/modules/attendance/shiftService');
		assert.deepEqual(await traineePeriods({ from: day, to: day, traineeId: 'HV99990001' }), []);
	});
});
