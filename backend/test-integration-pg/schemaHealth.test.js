// Chặn hồi quy schema trên PostgreSQL THẬT (CI dựng bằng migrate init = baseline +
// mọi migration). Cùng bộ kiểm tra với npm run db:health (scripts/lib/dbHealth.js).
// Chỉ đọc catalog.
//
//   npm run test:pg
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

const { getPool } = require('../src/config/db');
const h = require('../scripts/lib/dbHealth');

let q;
test.before(async () => {
	q = h.makeQuery(await getPool());
});
test.after(async () => (await getPool()).close());

test('khoá ngoại mới phải có index, hoặc ghi lý do vào UNINDEXED_FK_OK', async () => {
	const fks = await h.unindexedForeignKeys(q);
	const missing = fks
		.filter((f) => !h.UNINDEXED_FK_OK[f.key])
		.map((f) => `${f.key} → ${f.references}`);
	assert.deepEqual(
		missing,
		[],
		'Thêm CREATE INDEX trong migration (partial WHERE <cột> IS NOT NULL nếu cột phần lớn NULL), ' +
			'hoặc ghi lý do không cần vào scripts/lib/dbHealth.js',
	);
});

test('UNINDEXED_FK_OK không còn mục thừa (FK đã có index hoặc đã bỏ)', async () => {
	const keys = new Set((await h.unindexedForeignKeys(q)).map((f) => f.key));
	const stale = Object.keys(h.UNINDEXED_FK_OK).filter((k) => !keys.has(k));
	assert.deepEqual(stale, [], 'Xoá các mục này khỏi UNINDEXED_FK_OK');
});

test('không có index trùng (tiền tố của index khác cùng điều kiện)', async () => {
	const rows = await h.redundantIndexes(q);
	assert.deepEqual(
		rows.map((r) => `${r.redundant} ⊂ ${r.covered_by}`),
		[],
		'DROP INDEX IF EXISTS trong migration (bản phát hành sau khi index mới đã chạy)',
	);
});

test('không có index hỏng, mọi bảng có khoá chính', async () => {
	assert.deepEqual(await h.invalidIndexes(q), []);
	assert.deepEqual(await h.tablesWithoutPrimaryKey(q), []);
});

test('không có mặc định cột / hàm nào lấy giờ theo múi giờ phiên', async () => {
	const rows = await h.sessionTimeZoneDependents(q);
	assert.deepEqual(
		rows.map((r) => (r.expr ? `${r.object} = ${r.expr}` : r.object)),
		[],
		"Dùng (now() AT TIME ZONE 'Asia/Ho_Chi_Minh') cho cột giờ VN, (now() AT TIME ZONE 'UTC') " +
			'cho cột giờ UTC, thay LOCALTIMESTAMP / CURRENT_TIMESTAMP / CURRENT_DATE',
	);
});

test('mọi cột timestamp có trong sổ quy ước database/time-columns.json (vn | utc)', async () => {
	const book = require('../database/time-columns.json');
	const inDb = (await h.timeColumns(q)).map((r) => `${r.table}.${r.column}`);
	const inBook = Object.entries(book.columns).flatMap(([t, cols]) =>
		Object.entries(cols).map(([c, conv]) => {
			assert.ok(['vn', 'utc'].includes(conv), `${t}.${c}: "${conv}" phải là vn hoặc utc`);
			return `${t}.${c}`;
		}),
	);
	assert.deepEqual(
		inDb.filter((k) => !inBook.includes(k)),
		[],
		'Cột thời gian mới: khai báo trong database/time-columns.json (vn = ghi bằng nowSql, utc = utcNowSql / thời điểm thật)',
	);
	assert.deepEqual(
		inBook.filter((k) => !inDb.includes(k)),
		[],
		'Cột đã bỏ / đổi tên: xoá khỏi database/time-columns.json',
	);
	for (const k of book.keepTimestamp)
		assert.ok(inBook.includes(k), `keepTimestamp: ${k} không có trong columns`);
});
