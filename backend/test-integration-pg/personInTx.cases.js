// Các ca của personInTx.test.js. Mọi thứ chạy trong 1 transaction rồi ROLLBACK ⇒ không để
// lại person / dòng nguồn nào.
const assert = require('node:assert/strict');

/**
 * @param {import('node:test').TestContext} t
 * @param {any} db module src/config/db
 */
const run = async (t, db) => {
	const { sql } = db;
	const personService = require('../src/modules/persons/personService');
	const pool = await db.getPool();
	const tx = new sql.Transaction(pool);
	await tx.begin();
	t.after(() => tx.rollback());

	const q = async (text, inputs = {}) => {
		const req = new sql.Request(tx);
		for (const [k, v] of Object.entries(inputs)) req.input(k, v);
		return (await req.query(text)).recordset;
	};
	const addReviewer = async (id, name, phone) =>
		q(
			"INSERT INTO external_reviewers (id, full_name, phone, organization) VALUES (@id, @name, @phone, 'Thử persons')",
			{ id, name, phone },
		);

	// Chạy TRƯỚC các ca dùng tx chung: gắn được thì tx giữ person_sync tới khi kết thúc (đúng
	// thiết kế) ⇒ ca này không lấy được khoá để giả lập. Transaction riêng.
	await t.test(
		'khoá person_sync đang bị giữ ⇒ trả null, transaction vẫn dùng tiếp được',
		async () => {
			const own = new sql.Transaction(pool);
			await own.begin();
			const holder = new sql.Transaction(pool);
			await holder.begin();
			try {
				const oq = async (text) => (await new sql.Request(own).query(text)).recordset;
				await oq(
					"INSERT INTO external_reviewers (id, full_name, phone) VALUES ('EXRT002', 'Phản Biện Thử Khoá', '0900000002')",
				);
				const before = (await oq("SELECT current_setting('lock_timeout') AS v"))[0].v;
				assert.equal(await db.lockResource(holder, 'person_sync', 1000), true);
				const t0 = Date.now();
				assert.equal(
					await personService.syncPersonInTx(own, 'external_reviewers', 'EXRT002'),
					null,
				);
				assert.ok(Date.now() - t0 < 5000, 'chỉ chờ khoá ngắn');
				await holder.rollback();
				// Savepoint đã hoàn tác phần persons: dòng nguồn còn, chưa có person_id, lock_timeout như cũ
				const [row] = await oq("SELECT person_id FROM external_reviewers WHERE id = 'EXRT002'");
				assert.equal(row.person_id, null);
				assert.equal((await oq("SELECT current_setting('lock_timeout') AS v"))[0].v, before);
				// Khoá đã nhả thì gắn được (như syncPersonIfMissing / job đêm)
				assert.ok(await personService.syncPersonInTx(own, 'external_reviewers', 'EXRT002'));
			} finally {
				await holder.rollback().catch(() => {});
				await own.rollback();
			}
		},
	);

	await t.test('gắn được: dòng mới có person_id ngay trong transaction', async () => {
		await addReviewer('EXRT001', 'Phản Biện Thử Persons', '0900000001');
		const pid = await personService.syncPersonInTx(tx, 'external_reviewers', 'EXRT001');
		assert.ok(pid, 'phải trả person_id');
		const [row] = await q("SELECT person_id FROM external_reviewers WHERE id = 'EXRT001'");
		assert.equal(row.person_id, pid);
		const [p] = await q('SELECT origin_table, origin_id FROM persons WHERE id = @pid', { pid });
		assert.deepEqual(
			{ t: p.origin_table, i: p.origin_id },
			{ t: 'external_reviewers', i: 'EXRT001' },
		);
		// Đã gắn ⇒ syncPersonIfMissing không gọi lại (không mở transaction mới)
		assert.equal(
			await personService.syncPersonIfMissing('external_reviewers', 'EXRT001', pid),
			pid,
		);
	});

	await t.test('tắt PERSON_DUAL_WRITE ⇒ không đụng tới persons', async () => {
		await addReviewer('EXRT003', 'Phản Biện Thử Tắt', '0900000003');
		process.env.PERSON_DUAL_WRITE = 'false';
		try {
			assert.equal(await personService.syncPersonInTx(tx, 'external_reviewers', 'EXRT003'), null);
		} finally {
			delete process.env.PERSON_DUAL_WRITE;
		}
		const [row] = await q("SELECT person_id FROM external_reviewers WHERE id = 'EXRT003'");
		assert.equal(row.person_id, null);
	});
};

module.exports = { run };
