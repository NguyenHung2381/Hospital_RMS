// `migrate down` (src/database/migrator.js) trên PostgreSQL THẬT, với thư mục migration /
// hoàn tác tạm: chạy 2 file thử, hoàn tác bằng danh sách file và bằng --keep.
//
//   npm run test:pg
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rms-migrate-down-'));
const MIG = path.join(dir, 'migrations');
const RB = path.join(dir, 'rollback');
fs.mkdirSync(MIG);
fs.mkdirSync(RB);
Object.assign(process.env, {
	DB_SERVER: process.env.PG_TEST_HOST || '127.0.0.1',
	DB_PORT: process.env.PG_TEST_PORT || '5432',
	DB_DATABASE: process.env.PG_TEST_DATABASE || 'rms_hospital',
	DB_USER: process.env.PG_TEST_USER || 'rms_app',
	DB_PASSWORD: process.env.PG_TEST_PASSWORD || '',
	DB_ENCRYPT: 'false',
	MIGRATIONS_DIR: MIG,
	ROLLBACK_DIR: RB,
});
const migrator = require('../src/database/migrator');
const db = require('../src/config/db');

const A = '2999-12-30_thu_hoan_tac_a.sql';
const B = '2999-12-31_thu_hoan_tac_b.sql';
const C = '2999-12-31_zz_thu_khong_hoan_tac.sql';
// rms_app không có quyền DDL ⇒ file thử ghi / xoá dòng ở job_execution_log (job_name riêng)
const ins = (k) =>
	`INSERT INTO job_execution_log (job_name, dedupe_key) VALUES ('rms_test_down', '${k}');`;
const del = (k) =>
	`DELETE FROM job_execution_log WHERE job_name = 'rms_test_down' AND dedupe_key = '${k}';`;
fs.writeFileSync(path.join(MIG, A), ins('a'));
fs.writeFileSync(path.join(MIG, B), ins('b'));
fs.writeFileSync(path.join(MIG, C), ins('c'));
fs.writeFileSync(path.join(RB, A), del('a'));
fs.writeFileSync(path.join(RB, B), del('b'));

const q = async (text) => (await (await db.getPool()).request().query(text)).recordset;
const recorded = async () =>
	(
		await q("SELECT filename FROM schema_migrations WHERE filename LIKE '2999-12-3%' ORDER BY 1")
	).map((r) => r.filename);
const probes = async () =>
	(
		await q("SELECT dedupe_key FROM job_execution_log WHERE job_name = 'rms_test_down' ORDER BY 1")
	).map((r) => r.dedupe_key);
const cleanup = async () => {
	await q("DELETE FROM job_execution_log WHERE job_name = 'rms_test_down'");
	await q("DELETE FROM schema_migrations WHERE filename LIKE '2999-12-3%'");
};
// Bản ghi thật của DB (ngoài file thử) — --keep phải giữ chúng
let real = [];
// "Đã chạy" các file: chạy nội dung + ghi schema_migrations như migrate() (migrate() cần quyền
// CREATE trên schema, rms_app không có)
const apply = async (...files) => {
	for (const f of files) {
		await q(fs.readFileSync(path.join(MIG, f), 'utf8'));
		await q(`INSERT INTO schema_migrations (filename) VALUES ('${f}')`);
	}
};

test('migrate down: hoàn tác theo thứ tự ngược, bỏ qua file không có bản hoàn tác', async (t) => {
	t.after(async () => {
		await cleanup();
		await (await db.getPool()).close();
		fs.rmSync(dir, { recursive: true, force: true });
	});
	await cleanup();
	real = (
		await q("SELECT filename FROM schema_migrations WHERE filename NOT LIKE '2999-12-3%'")
	).map((r) => r.filename);
	const quiet = () => {};

	await t.test('hoàn tác theo tên file', async () => {
		await apply(A, B, C);
		assert.deepEqual(await recorded(), [A, B, C]);
		const plan = await migrator.down({ names: [A, B, C], dryRun: true, log: quiet });
		assert.deepEqual(plan, { undo: [B, A], skipped: [C] });
		assert.deepEqual(await recorded(), [A, B, C], 'dry-run không ghi gì');
		const r = await migrator.down({ names: [B], log: quiet });
		assert.deepEqual(r.undo, [B]);
		assert.deepEqual(await probes(), ['a', 'c']);
		assert.deepEqual(await recorded(), [A, C]);
		assert.deepEqual((await migrator.status()).pending, [B], 'B lại thành chờ chạy');
		await apply(B);
	});

	await t.test('--keep: hoàn tác file bản đích không có', async () => {
		const r = await migrator.down({ keep: [...real, A], log: quiet });
		assert.deepEqual(r, { undo: [B], skipped: [C] });
		assert.deepEqual(await recorded(), [A, C]);
		const r2 = await migrator.down({ keep: real, log: quiet });
		assert.deepEqual(r2.undo, [A]);
		assert.deepEqual(await probes(), ['c']);
		assert.deepEqual(await recorded(), [C]);
	});

	await t.test('bản hoàn tác lỗi ⇒ không file nào bị hoàn tác (1 transaction)', async () => {
		await apply(A, B);
		fs.writeFileSync(path.join(RB, A), 'DELETE FROM khong_ton_tai_rms;');
		await assert.rejects(migrator.down({ names: [A, B], log: quiet }), /khong_ton_tai_rms/);
		assert.deepEqual(await recorded(), [A, B, C]);
		assert.deepEqual(await probes(), ['a', 'b', 'c'], 'B vẫn còn vì cả lô đã rollback');
	});
});
