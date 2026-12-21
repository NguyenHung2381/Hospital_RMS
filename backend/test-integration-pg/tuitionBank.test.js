// Học phí ngân hàng báo về (bankReconcileService) trên PostgreSQL THẬT, trong transaction rồi
// ROLLBACK: ngân hàng gửi lại cùng giao dịch, hoặc cán bộ gán 2 lần, chỉ ra đúng 1 phiếu thu.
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

test('gửi lại / gán lại cùng giao dịch ⇒ 1 phiếu thu, 1 lần tiền (rollback)', async (t) => {
	const { sql } = db;
	const pool = await db.getPool();
	const tx = new sql.Transaction(pool);
	await tx.begin();
	const real = { getPool: db.getPool, withActorTransaction: db.withActorTransaction };
	db.getPool = async () => ({ request: () => new sql.Request(tx) });
	db.withActorTransaction = async (_actor, fn) => fn(tx);
	t.after(async () => {
		Object.assign(db, real);
		await tx.rollback();
		await pool.close();
	});
	require('../src/modules/events/eventService').broadcast = () => {};
	require('../src/modules/notifications/notificationService').push = async () => {};
	require('../src/modules/training/tuition/bank/bankSettings').getConfig = async () => ({
		accountNo: '0011001234567',
		autoConfirm: true,
	});
	const bank = require('../src/modules/training/tuition/bank/bankReconcileService');

	const q = async (text) => (await new sql.Request(tx).query(text)).recordset;
	const E = 'DK209912310002';
	await q(`INSERT INTO trainees (id, full_name) VALUES ('HV20999902', 'Học viên thử học phí')`);
	await q(`INSERT INTO courses (id, name, status) VALUES ('KH209912310002', 'Khoá thử', 'draft')`);
	await q(`INSERT INTO course_enrollments (id, course_id, trainee_id, status)
	         VALUES ('${E}', 'KH209912310002', 'HV20999902', 'approved')`);
	await q(`INSERT INTO enrollment_fees (enrollment_id, base_amount, discount_amount)
	         VALUES ('${E}', 1000000, 0)`);
	const payments = () =>
		q(`SELECT amount::int AS amount, status, receipt_no FROM tuition_payments
		   WHERE enrollment_id = '${E}' ORDER BY receipt_no`);
	const txn = (external_id, account_no) => ({
		external_id,
		account_no,
		amount: 400000,
		content: `HP ${E}`,
	});

	// Tự khớp; ngân hàng gửi lại y hệt
	assert.equal((await bank.ingest('thu', [txn('TEST-1', '0011-001-234567')])).matched, 1);
	assert.equal((await bank.ingest('thu', [txn('TEST-1', '0011-001-234567')])).duplicate, 1);
	assert.equal((await payments()).length, 1);

	// Thiếu số tài khoản ⇒ hàng chờ; cán bộ gán được đúng 1 lần
	assert.equal((await bank.ingest('thu', [txn('TEST-2', null)])).unmatched, 1);
	const [{ id, reason }] = await q(
		`SELECT id, reason FROM tuition_bank_transactions WHERE external_id = 'TEST-2'`,
	);
	assert.equal(reason, 'wrong_account');
	assert.equal((await bank.assign(id, E, null)).status, 'matched');
	await assert.rejects(bank.assign(id, E, null), (e) => e.statusCode === 409);

	const rows = await payments();
	assert.deepEqual(
		rows.map((r) => [r.amount, r.status]),
		[
			[400000, 'confirmed'],
			[400000, 'confirmed'],
		],
	);
	assert.notEqual(rows[0].receipt_no, rows[1].receipt_no);
});
