// Đào tạo liên tục chấm cả ngày + ca trực (2027-03-23_dtlt_cham_ca_ngay_va_ca_truc.sql) — trên
// PostgreSQL THẬT, trong transaction rồi ROLLBACK. Đi trọn luồng: lượt chấm ở máy ⇒ điểm danh
// buổi học (attendance) + công theo ca, ca trực (staff_attendance) ⇒ bảng chấm công của khóa.
//
//   npm run test:pg
//
// Kết nối: như adapter.test.js (PG_TEST_HOST / PORT / DATABASE / USER / PASSWORD).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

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

const MIGRATION = fs.readFileSync(
	path.join(__dirname, '../database/migrations/2027-03-23_dtlt_cham_ca_ngay_va_ca_truc.sql'),
	'utf8',
);
const HC = { start: '08:00', end: '16:00', before: 120, after: 120, grace: 15 };

test('ĐTLT: 1 lượt chấm tính cho cả công theo ca, ca trực và buổi học (rollback)', async (t) => {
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
	require('../src/modules/settings/systemSettingService').getValue = async (key, fallback) =>
		key === 'MODULE_ATTENDANCE' ? 'true' : fallback;
	const matcher = require('../src/modules/attendanceDevices/punchMatcher');
	const { getCourseTimesheet } = require('../src/modules/attendance/courseTimesheetService');
	const { getTimesheet } = require('../src/modules/attendanceDevices/timesheetService');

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
	await q(`INSERT INTO training_types (id, name) VALUES ('TRNTP-DTLT', 'ĐTLT'), ('TRNTP-GPHN', 'GPHN')
           ON CONFLICT (id) DO NOTHING`);
	await q(
		"UPDATE training_types SET attendance_mode = 'shift', shift_pattern_id = @p WHERE id = 'TRNTP-GPHN'",
		{ p: pattern.id },
	);
	await q(
		"UPDATE training_types SET attendance_mode = 'session', shift_pattern_id = NULL, attendance_methods = NULL WHERE id = 'TRNTP-DTLT'",
	);

	// Khóa bao cả tháng, lớp chỉ học 2 ngày; khóa cũ đã kết thúc
	await q(
		`INSERT INTO courses (id, name, training_type_id, start_date, end_date) VALUES
     ('KH209901010001', 'Khóa thử', 'TRNTP-DTLT', @from, @to), ('KH209901010000', 'Khóa cũ', 'TRNTP-DTLT', @from, @old)`,
		{ from: addDays(day, -30), to: addDays(today, 30), old: addDays(day, -20) },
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
	// 2 buổi cùng ngày đều chưa đặt giờ (tạo từ kế hoạch giảng dạy)
	await q(
		`INSERT INTO class_sessions (id, course_id, session_date) VALUES
     ('BH209901010001', 'KH209901010001', @d), ('BH209901010002', 'KH209901010001', @d)`,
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
	const attendance = async (trainee) =>
		(
			await q(
				`SELECT a.session_id, a.status, a.checked_in_at IS NOT NULL AS has_in, a.checked_out_at IS NOT NULL AS has_out
         FROM attendance a JOIN course_enrollments e ON e.id = a.enrollment_id
         WHERE e.trainee_id = @t ORDER BY a.session_id`,
				{ t: trainee },
			)
		).map((r) => `${r.session_id}:${r.status}`);

	await t.test(
		'trước migration: buổi chưa đặt giờ, không có mẫu ca ⇒ "Không có buổi học"',
		async () => {
			const id = await punch('99990002', day, '07:40');
			await matcher.matchPunches([id]);
			const [p] = await q('SELECT match_status FROM attendance_punches WHERE id = @id', { id });
			assert.equal(p.match_status, 'no_session');
		},
	);

	await t.test(
		'migration: cả buổi học và ca, mẫu của GPHN; khóa đã kết thúc giữ theo buổi',
		async () => {
			for (let i = 0; i < 2; i++) await q(MIGRATION); // chạy lại không đổi gì
			const [type] = await q(
				"SELECT attendance_mode, shift_pattern_id FROM training_types WHERE id = 'TRNTP-DTLT'",
			);
			assert.equal(type.attendance_mode, 'both');
			assert.equal(type.shift_pattern_id, pattern.id);
			const rows = await q(
				"SELECT id, attendance_mode FROM courses WHERE id LIKE 'KH20990101%' ORDER BY id",
			);
			assert.deepEqual(
				rows.map((r) => r.attendance_mode),
				['session', null],
			);
		},
	);

	await t.test('vào đầu ngày, ra cuối ngày, ở lại trực', async () => {
		const ids = [];
		for (const [d, h] of [
			[day, '07:50'],
			[day, '16:05'],
			[day, '19:30'],
			[next, '07:05'],
		])
			ids.push(await punch('99990001', d, h));
		await matcher.matchPunches(ids);
		assert.deepEqual(await attendance('HV99990001'), [
			'BH209901010001:present',
			'BH209901010002:present',
		]);
		const shifts = await q(
			`SELECT is_duty, to_char(work_date, 'YYYY-MM-DD') AS d, check_out_at IS NOT NULL AS has_out
       FROM staff_attendance WHERE trainee_id = 'HV99990001' ORDER BY work_date, is_duty`,
		);
		assert.deepEqual(
			shifts.filter((s) => s.d === day).map((s) => [s.is_duty, s.has_out]),
			[
				[false, true],
				[true, true],
			],
			'1 công ca ngày + 1 ca trực',
		);
	});

	await t.test(
		'bảng chấm công của khóa: có mặt + ca trực; ngày ngoài lịch lớp không bị vắng',
		async () => {
			const sheet = await getCourseTimesheet('KH209901010001', { from: before, to: next });
			assert.equal(sheet.course.attendance_mode, 'both');
			const a = sheet.items.find((x) => x.trainee_id === 'HV99990001');
			assert.deepEqual(a.sessions, { BH209901010001: 'present', BH209901010002: 'present' });
			assert.deepEqual(a.days[day].shifts.map((s) => s.status).sort(), ['duty', 'present']);
			assert.equal(
				a.days[before],
				undefined,
				'lớp chưa khai giảng (khóa đã bắt đầu) ⇒ không tính vắng',
			);
		},
	);

	await t.test('nội viện: không có công ca nhưng Bảng công vẫn hiện buổi học', async () => {
		await matcher.matchPunches([await punch('99990002', day, '16:10')]);
		await matcher.rematchRecent(30); // lượt vào 07:40 trước khi gán mẫu ca
		assert.deepEqual(await attendance('HV99990002'), [
			'BH209901010001:present',
			'BH209901010002:present',
		]);
		const { rows } = await getTimesheet({ from: day, to: day, device_id: device.id });
		const src = (id) =>
			rows.find((r) => r.trainee_id === id).shifts.map((s) => s.source ?? 'shift');
		assert.deepEqual(src('HV99990002'), ['session', 'session']);
		assert.deepEqual(
			src('HV99990001'),
			['shift', 'shift'],
			'đã có ca thật thì không thêm buổi học',
		);
	});

	await t.test('dữ liệu cũ: buổi thứ 2 chỉ có giờ ra (Vắng) ⇒ ghép lại bù giờ vào', async () => {
		await q(`UPDATE attendance SET status = 'absent', checked_in_at = NULL, checkin_device_id = NULL
             WHERE session_id = 'BH209901010002' AND enrollment_id = 'DK209901010001'`);
		await q(
			`UPDATE attendance_punches SET session_id = 'BH209901010001' WHERE pin = '99990001' AND match_status = 'matched'`,
		);
		await matcher.rematchRecent(30);
		assert.deepEqual(await attendance('HV99990001'), [
			'BH209901010001:present',
			'BH209901010002:present',
		]);
		// Giảng viên đã điểm danh tay thì giữ nguyên
		await q(`UPDATE attendance SET status = 'absent', method = 'manual', checked_in_at = NULL
             WHERE session_id = 'BH209901010002' AND enrollment_id = 'DK209901010001'`);
		await matcher.rematchRecent(30);
		assert.deepEqual(await attendance('HV99990001'), [
			'BH209901010001:present',
			'BH209901010002:absent',
		]);
	});

	await t.test('lớp chưa mở ⇒ chưa tính công', async () => {
		await q("UPDATE course_programs SET opened_at = NULL WHERE id = 'CP209901010001'");
		const sheet = await getCourseTimesheet('KH209901010001', { from: next, to: next });
		assert.deepEqual(
			sheet.items.map((x) => x.sessions),
			[{}, {}],
		);
		const { traineePeriods } = require('../src/modules/attendance/shiftService');
		assert.deepEqual(await traineePeriods({ from: day, to: day, traineeId: 'HV99990001' }), []);
	});
});
