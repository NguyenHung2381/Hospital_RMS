// Thư chờ gửi (mail_outbox) trên PostgreSQL THẬT, trong 1 transaction rồi ROLLBACK.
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
	TOTP_ENC_KEY: 'ab'.repeat(32),
	LOG_LEVEL: 'silent',
});

const db = require('../src/config/db');

test('thư chờ gửi: mã hoá, gửi được thì xoá, lỗi thì hẹn lại, quá hạn thì bỏ (rollback)', async (t) => {
	const { sql } = db;
	const pool = await db.getPool();
	const tx = new sql.Transaction(pool);
	await tx.begin();
	const q = async (text) => (await new sql.Request(tx).query(text)).recordset;
	const real = db.getPool;
	db.getPool = async () => ({ request: () => new sql.Request(tx) });
	// Nạp SAU khi thay getPool: nạp trước là ghi ra ngoài transaction của test
	const outbox = require('../src/modules/notifications/mailOutbox');
	t.after(async () => {
		db.getPool = real;
		await tx.rollback();
		await pool.close();
	});
	const [exists] = await q("SELECT to_regclass('public.mail_outbox') IS NOT NULL AS ok");
	if (!exists.ok) return t.skip('DB chưa chạy migration 2027-03-25_hang_doi_gui_thu');
	await q('DELETE FROM mail_outbox');

	const got = [];
	let failing = false;
	const deliver = async (mail) => {
		if (failing) throw new Error('SMTP hỏng');
		got.push(mail);
	};
	const qr = Buffer.from([0, 255, 16, 32]);
	await outbox.add({
		to: 'a@example.test',
		subject: 'Thẻ',
		html: '<p>mật khẩu bí mật</p>',
		event: 'SEMINAR_BADGE',
		attachments: [{ filename: 'qr.png', content: qr, cid: 'ticket-qr' }],
	});
	const [stored] = await q('SELECT payload FROM mail_outbox');
	assert.ok(!/example|mật khẩu/.test(stored.payload), 'nội dung thư phải được mã hoá');

	await outbox.run(deliver);
	assert.equal(got.length, 1);
	assert.equal(got[0].event, 'SEMINAR_BADGE');
	assert.deepEqual(Buffer.from(got[0].attachments[0].content, 'base64'), qr);
	assert.equal(got[0].attachments[0].encoding, 'base64');
	assert.equal((await q('SELECT id FROM mail_outbox')).length, 0);

	// SMTP lỗi: thư còn, chưa tới hạn thì không gửi lại, tới hạn thì gửi
	failing = true;
	await outbox.add({ to: 'b@example.test', subject: 'B', html: '' });
	const row = async () =>
		(
			await q(
				'SELECT attempts, round(extract(epoch FROM next_at - now()) / 60)::int AS wait FROM mail_outbox',
			)
		)[0];
	assert.ok(
		outbox.RETRY_MIN.reduce((a, b) => a + b) > 24 * 60,
		'thử lại phải kéo dài quá 24 giờ nghỉ vì hết hạn mức ngày',
	);
	for (const [i, wait] of outbox.RETRY_MIN.entries()) {
		await outbox.run(deliver);
		assert.deepEqual({ ...(await row()) }, { attempts: i + 1, wait });
		await outbox.run(deliver);
		assert.equal((await row()).attempts, i + 1, 'chưa tới hạn mà đã gửi lại');
		await q('UPDATE mail_outbox SET next_at = now()');
	}
	await outbox.run(deliver);
	assert.equal(await row(), undefined, 'hết lượt thử thì bỏ');

	// Địa chỉ nhận không tồn tại: bỏ ngay lần đầu, không hẹn gửi lại
	await outbox.add({ to: 'sai@example.test', subject: 'S', html: '' });
	await outbox.run(async () => {
		throw Object.assign(new Error('5.1.1 no such user'), { responseCode: 550 });
	});
	assert.equal(await row(), undefined, 'địa chỉ sai thì không gửi lại');

	// Thư mới gửi trước loạt thư đang chờ
	failing = false;
	got.length = 0;
	for (const to of ['loat1@example.test', 'loat2@example.test'])
		await outbox.add({ to, subject: 'loạt', html: '' });
	await q(
		"UPDATE mail_outbox SET created_at = now() - interval '1 hour', next_at = now() - interval '1 hour'",
	);
	await outbox.add({ to: 'rieng@example.test', subject: 'riêng', html: '' });
	await outbox.run(deliver);
	assert.equal(got.length, 3);
	assert.equal(got[0].to, 'rieng@example.test');

	// Thư quá 48 giờ và dòng bị sửa: bỏ, không gửi, không chặn thư sau
	failing = false;
	got.length = 0;
	await outbox.add({ to: 'cu@example.test', subject: 'cũ', html: '' });
	await q("UPDATE mail_outbox SET created_at = now() - interval '3 days'");
	await q("INSERT INTO mail_outbox (id, payload) VALUES ('hong', 'v2:AAAA')");
	await outbox.add({ to: 'moi@example.test', subject: 'mới', html: '' });
	await outbox.run(deliver);
	assert.deepEqual(
		got.map((m) => m.to),
		['moi@example.test'],
	);
	assert.equal((await q('SELECT id FROM mail_outbox')).length, 0);
});
