// Ngày học hết chương trình (classSql.PROGRAM_END_SQL) trên PostgreSQL thật, chỉ đọc (dữ liệu là VALUES).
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

const { getPool } = require('../src/config/db');
const { PROGRAM_END_SQL } = require('../src/modules/training/courses/classSql');

const BASE = {
	own_end: null,
	class_start: '2026-09-01',
	class_end: null,
	class_no: 1,
	opened: '2026-09-01 08:00+07',
	type: 'TRNTP-DTLT',
	course_start: '2026-09-01',
	course_end: '2027-03-26',
	value: 3,
	unit: 'month',
};

const CASES = [
	['3 tháng từ ngày lớp bắt đầu, không theo ngày cuối khóa', {}, '2026-11-30'],
	['1,5 tháng', { value: 1.5 }, '2026-10-15'],
	['2 tuần', { value: 2, unit: 'week' }, '2026-09-14'],
	['5 ngày', { value: 5, unit: 'day' }, '2026-09-05'],
	['ngày kết thúc lớp đã đặt được ưu tiên', { class_end: '2026-12-20' }, '2026-12-20'],
	['ngày riêng của hồ sơ được ưu tiên', { own_end: '2026-10-10' }, '2026-10-10'],
	['không muộn hơn ngày kết thúc khóa', { value: 12 }, '2027-03-26'],
	['khóa chưa có ngày kết thúc', { course_end: null }, '2026-11-30'],
	[
		'chưa đặt ngày lớp, mở muộn: tính từ ngày mở',
		{ class_start: null, opened: '2026-10-01 08:00+07' },
		'2026-12-31',
	],
	['lớp chưa mở: theo khóa', { opened: null }, '2027-03-26'],
	['lớp 2 chưa đặt ngày bắt đầu: theo khóa', { class_no: 2, class_start: null }, '2027-03-26'],
	['chương trình không có thời lượng: theo khóa', { value: null, unit: null }, '2027-03-26'],
	['thời lượng 0: theo khóa', { value: 0 }, '2027-03-26'],
	['loại hình khác giữ như cũ', { type: 'TRNTP-CTCV' }, '2027-03-26'],
	['không có ngày nào', { type: 'TRNTP-GPHN', course_end: null }, null],
];

test('PROGRAM_END_SQL', async (t) => {
	const pool = await getPool();
	t.after(() => pool.close());
	const lit = (v, type) => `CAST(${v == null ? 'NULL' : `'${v}'`} AS ${type})`;
	for (const [name, over, expected] of CASES) {
		await t.test(name, async () => {
			const x = { ...BASE, ...over };
			const r = await pool.request().query(`
        SELECT to_char(${PROGRAM_END_SQL('e', 'cp', 'c', 'tp')}, 'YYYY-MM-DD') AS d
        FROM (SELECT CAST(NULL AS date) AS start_date, ${lit(x.own_end, 'date')} AS end_date) e,
             (SELECT ${lit(x.class_start, 'date')} AS start_date, ${lit(x.class_end, 'date')} AS end_date,
                     ${x.class_no} AS class_no, ${lit(x.opened, 'timestamptz')} AS opened_at) cp,
             (SELECT ${lit(x.type, 'varchar')} AS training_type_id, ${lit(x.course_start, 'date')} AS start_date,
                     ${lit(x.course_end, 'date')} AS end_date) c,
             (SELECT ${lit(x.value, 'numeric')} AS duration_value, ${lit(x.unit, 'varchar')} AS duration_unit) tp`);
			assert.equal(r.recordset[0].d, expected);
		});
	}
});
