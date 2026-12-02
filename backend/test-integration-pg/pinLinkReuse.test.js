// Mã trên máy chấm công được dùng lại sau khi mã cũ đã ghép bị xoá khỏi máy
// (2027-02-10_ghep_ma_dung_lai_sau_khi_xoa.sql) — trên PostgreSQL THẬT, trong transaction rồi
// ROLLBACK. Ca thật: mã 2 ghép với học viên A, chép vân tay xong máy xoá mã 2; máy cấp lại mã 2
// cho người mới đăng ký ⇒ lượt chấm của người mới không được tính cho A, ghép lần mới được.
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

test('mã dùng lại sau khi xoá mã cũ đã ghép (rollback)', async (t) => {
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
	// Ghép lại lượt chấm chạy nền — không cần ở đây (chạy sau rollback sẽ lỗi)
	const rematched = [];
	require('../src/modules/attendanceDevices/punchMatcher').matchPunches = async (ids) => {
		rematched.push(...ids);
		return { matched: 0, total: ids.length };
	};
	const links = require('../src/modules/attendanceDevices/devicePinLinkService');
	const { coveringLinkId } = require('../src/modules/attendanceDevices/pinLinkSql');

	const q = async (text, inputs = {}) => {
		const req = new sql.Request(tx);
		for (const [k, v] of Object.entries(inputs)) req.input(k, v);
		return (await req.query(text)).recordset;
	};
	const trainees = await q(
		"SELECT id FROM trainees WHERE is_active AND id ~ '^HV[0-9]{8}$' ORDER BY id LIMIT 2",
	);
	if (trainees.length < 2) return t.skip('DB chưa có 2 học viên mã HV + 8 số');
	const [a, b] = trainees.map((x) => x.id);

	const [device] = await q(
		"INSERT INTO attendance_devices (serial_no, status, purpose) VALUES ('TESTPINREUSE01', 'active', 'training') RETURNING id",
	);
	const deviceId = device.id;
	const [link1] = await q(
		`INSERT INTO attendance_device_pin_links (device_id, pin, trainee_id, copy_fp, delete_old, status, fingers)
     VALUES (@d, '2', @a, true, true, 'deleting', '{"5":"h5"}') RETURNING id`,
		{ d: deviceId, a },
	);
	const punch = async (at) =>
		(
			await q(
				`INSERT INTO attendance_punches (device_id, pin, punched_at)
         VALUES (@d, '2', (now() AT TIME ZONE 'UTC') + make_interval(mins => @m)) RETURNING id`,
				{ d: deviceId, m: at },
			)
		)[0].id;
	const before = await punch(-60); // người cũ chấm trước khi mã bị xoá — đã ghép cho A
	await q(
		"UPDATE attendance_punches SET trainee_id = @a, match_status = 'no_session' WHERE id = @id",
		{
			a,
			id: before,
		},
	);
	const covering = async (id) =>
		(
			await q(
				`SELECT l.id, l.trainee_id FROM attendance_punches p
         LEFT JOIN attendance_device_pin_links l ON l.id = ${coveringLinkId('p')}
         WHERE p.id = @id`,
				{ id },
			)
		)[0];

	await t.test('máy báo đã xoá mã cũ ⇒ lần ghép thành lịch sử', async () => {
		assert.equal(await links.onPinDeleted(deviceId, '2'), true);
		const [row] = await q(
			'SELECT status, old_deleted_at FROM attendance_device_pin_links WHERE id = @id',
			{
				id: link1.id,
			},
		);
		assert.equal(row.status, 'done');
		assert.ok(row.old_deleted_at);
		await assert.rejects(links.findLink(tx, deviceId, '2'), /chưa được ghép/);
	});

	const after = await punch(60); // người mới (máy cấp lại mã 2) chấm sau khi xoá

	await t.test('lượt chấm trước lúc xoá vẫn tính cho học viên cũ, lượt sau thì không', async () => {
		assert.equal((await covering(before)).trainee_id, a);
		assert.equal((await covering(after)).id, null);
	});

	await t.test('màn ghép: lần ghép cũ là dòng riêng, người mới là mã chưa ghép', async () => {
		const { pins } = await links.listPins(deviceId);
		const two = pins.filter((p) => p.pin === '2');
		assert.equal(two.length, 2);
		const old = two.find((p) => p.link_id === Number(link1.id));
		assert.equal(old.retired, true);
		assert.equal(old.trainee_id, a);
		assert.equal(old.unmatched_punches, 0);
		const fresh = two.find((p) => p.link_id === null);
		assert.equal(fresh.trainee_id, null);
		assert.equal(fresh.unmatched_punches, 1);
	});

	await t.test('ghép mã 2 lần mới với học viên khác', async () => {
		const r = await links.linkPins(deviceId, [{ pin: '2', trainee_id: b }], { deleteOld: true });
		assert.equal(r.linked, 1);
		assert.deepEqual(rematched.map(Number), [Number(after)]);
		const link2 = await links.findLink(tx, deviceId, '2');
		assert.equal(link2.trainee_id, b);
		assert.equal((await covering(after)).trainee_id, b);
		assert.equal((await covering(before)).trainee_id, a);
		// Lần mới nhận vân tay, không đụng lần đã xoá
		await links.recordFingers(tx, deviceId, '2', { 6: 'h6' });
		const rows = await q(
			'SELECT id, fingers, status FROM attendance_device_pin_links WHERE device_id = @d ORDER BY id',
			{ d: deviceId },
		);
		assert.equal(rows[0].fingers, '{"5":"h5"}');
		assert.equal(rows[1].status, 'copying');
		// Chỉ 1 lần ghép đang dùng mỗi mã (savepoint: câu lỗi làm hỏng cả transaction test)
		await q('SAVEPOINT dup');
		await assert.rejects(
			q(
				`INSERT INTO attendance_device_pin_links (device_id, pin, trainee_id) VALUES (@d, '2', @a)`,
				{ d: deviceId, a },
			),
			/ux_attpinlink_active|duplicate/,
		);
		await q('ROLLBACK TO SAVEPOINT dup');
		// Câu gộp hồ sơ học viên (traineeMergeService) dùng đúng chỉ mục đó
		const ins = await q(
			`INSERT INTO attendance_device_pin_links (device_id, pin, trainee_id, copy_fp, delete_old, status)
       VALUES (@d, '2', @a, false, false, 'done')
       ON CONFLICT (device_id, pin) WHERE old_deleted_at IS NULL DO NOTHING RETURNING pin`,
			{ d: deviceId, a },
		);
		assert.deepEqual(ins, []);
	});

	await t.test(
		'chuyển lần ghép đã xoá sang người khác: chỉ đụng lượt chấm trước lúc xoá',
		async () => {
			// Lượt của người mới từng bị tính nhầm cho A (trước bản sửa) — không phải của lần ghép cũ
			await q('UPDATE attendance_punches SET trainee_id = @a WHERE id = @id', { a, id: after });
			rematched.length = 0;
			const relink = require('../src/modules/attendanceDevices/devicePinRelinkService');
			const r = await relink.relinkPin(deviceId, '2', b, { linkId: Number(link1.id) });
			assert.equal(r.punches, 1);
			const rows = await q(
				'SELECT id, trainee_id FROM attendance_punches WHERE device_id = @d ORDER BY id',
				{
					d: deviceId,
				},
			);
			assert.deepEqual(
				rows.map((x) => [Number(x.id), x.trainee_id]),
				[
					[Number(before), null],
					[Number(after), a],
				],
			);
			await new Promise((res) => setImmediate(res));
			assert.ok(rematched.map(Number).includes(Number(before)));
			assert.ok(!rematched.map(Number).includes(Number(after)));
		},
	);

	await t.test('gỡ ghép lần đã xoá theo link_id, lần đang dùng giữ nguyên', async () => {
		await links.unlinkPin(deviceId, '2', Number(link1.id));
		const rows = await q(
			'SELECT trainee_id FROM attendance_device_pin_links WHERE device_id = @d',
			{
				d: deviceId,
			},
		);
		assert.deepEqual(
			rows.map((r) => r.trainee_id),
			[b],
		);
	});
});
