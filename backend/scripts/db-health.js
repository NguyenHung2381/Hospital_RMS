#!/usr/bin/env node
// Báo cáo sức khoẻ CSDL — chạy hằng tháng trên production (backend/README.md, mục
// Tăng trưởng dữ liệu) hoặc khi thấy chậm. Chỉ đọc, chạy được bằng rms_app.
//
//   npm run db:health                     (theo backend/.env)
//   docker exec hospital_rms_dev-backend-1 npm run db:health
//
// Phần 1 — lỗi schema (thoát mã 1 nếu có): khoá ngoại thiếu index chưa ghi lý do,
//   index trùng, index hỏng, bảng không khoá chính. test:pg kiểm cùng các mục này.
// Phần 2 — số liệu để quyết định: dòng chưa gắn persons, bảng lớn nhất, index phình, index không dùng,
//   partition theo tháng, tỉ lệ trúng cache, truy vấn tốn thời gian nhất.
//
// node scripts/db-health.js --setup-status
//   Chỉ kiểm tra nhanh cho scripts/setup-dev.js ở thư mục gốc (quyết định tạo DB,
//   `migrate init` hay `migrate up`): in 1 dòng JSON, bắt đầu bằng @@db-check:
//     { ok: true, tracked, empty, pending }   kết nối được
//     { ok: false, code, message }            không kết nối được (code = SQLSTATE / lỗi mạng)
//   Luôn thoát mã 0 (kết quả nằm trong JSON).
require('../src/config/loadEnv');
const { getPool } = require('../src/config/db');
const h = require('./lib/dbHealth');

const setupStatus = async () => {
	const print = (obj) => console.log(`@@db-check ${JSON.stringify(obj)}`);
	let pool;
	try {
		pool = await getPool();
	} catch (err) {
		return print({ ok: false, code: err.code || null, message: err.message });
	}
	try {
		const migrator = require('../src/database/migrator');
		const { recordset } = await pool.request().query(
			`SELECT count(*)::int AS n FROM pg_class
			 WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')
			   AND relname <> 'schema_migrations'`,
		);
		const s = await migrator.status();
		print({ ok: true, tracked: s.tracked, empty: recordset[0].n === 0, pending: s.pending.length });
	} catch (err) {
		print({ ok: false, code: err.code || null, message: err.message });
	}
};

const section = (title, rows, empty = 'không có') => {
	console.log(`\n== ${title}`);
	if (rows === null) console.log('  (không đọc được)');
	else if (!rows.length) console.log(`  ✓ ${empty}`);
	else console.table(rows);
};

const main = async () => {
	const pool = await getPool();
	const q = h.makeQuery(pool);

	const fks = await h.unindexedForeignKeys(q);
	const newFks = fks.filter((f) => !h.UNINDEXED_FK_OK[f.key]);
	const redundant = await h.redundantIndexes(q);
	const invalid = await h.invalidIndexes(q);
	const noPk = await h.tablesWithoutPrimaryKey(q);
	const sessionTz = await h.sessionTimeZoneDependents(q);

	console.log('### Phần 1 — lỗi schema');
	section(
		'Khoá ngoại thiếu index (chưa có lý do trong scripts/lib/dbHealth.js UNINDEXED_FK_OK)',
		newFks.map(({ table, columns, references, constraint }) => ({
			table,
			columns,
			references,
			constraint,
		})),
	);
	console.log(`  (${fks.length - newFks.length} khoá ngoại khác không index đã ghi lý do)`);
	section(
		'Index trùng (bỏ được — index kia đã phủ)',
		redundant.map(({ definition: _d, ...r }) => r),
	);
	section('Index hỏng (DROP INDEX rồi tạo lại)', invalid);
	section('Bảng không có khoá chính', noPk);
	section(
		"Giờ theo múi giờ phiên (LOCALTIMESTAMP, CURRENT_DATE...) — viết now() AT TIME ZONE '...' tường minh",
		sessionTz,
	);

	console.log('\n### Phần 2 — số liệu');
	section(
		'Dòng chưa gắn persons (bước 2 person_id NOT NULL cần recent_missing = 0 suốt ≥ 1 tuần; seminar_participants được thiếu)',
		await h.personLinkGaps(q),
	);
	section('Bảng lớn nhất', await h.largestTables(q));
	section(
		'Index phình > 4 lần heap (REINDEX TABLE CONCURRENTLY <bảng>)',
		await h.bloatedIndexes(q),
	);
	const unused = await h.unusedIndexes(q);
	section(
		`Index chưa được dùng (từ ${unused[0]?.stats_since ?? 'lần reset thống kê'}) — ứng viên bỏ nếu production chạy ≥ 1 tháng`,
		unused.slice(0, 30).map(({ stats_since: _s, ...r }) => r),
	);
	if (unused.length > 30) console.log(`  … và ${unused.length - 30} index nhỏ hơn`);
	section(
		'Partition theo tháng (default_rows > 0: job tạo partition ngừng chạy)',
		await h.partitionStatus(q),
	);
	const hit = await h.cacheHitRatio(q);
	console.log(`\n== Tỉ lệ đọc trúng cache: ${hit ?? '?'}% (production nên ≥ 99%)`);
	const top = await h.topStatements(q);
	section('Truy vấn tốn thời gian nhất (pg_stat_statements)', top, 'chưa có dữ liệu');
	if (top === null)
		console.log(
			'  pg_stat_statements chưa nạp: shared_preload_libraries (infra/postgresql/rms.conf)',
		);

	await pool.close();
	return newFks.length + redundant.length + invalid.length + noPk.length + sessionTz.length;
};

if (process.argv.includes('--setup-status')) {
	setupStatus().then(() => process.exit(0));
} else
	main()
		.then((problems) => {
			if (problems) console.log(`\n✗ ${problems} lỗi schema ở phần 1`);
			process.exit(problems ? 1 : 0);
		})
		.catch((err) => {
			console.error(err.message);
			process.exit(2);
		});
