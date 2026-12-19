// Nguồn giờ tín chỉ CME dùng chung (cme/cmeCreditSource.js): trang ngưỡng, báo cáo Excel, CME
// của tôi và chu kỳ 05 năm đều đọc CÙNG một đoạn SQL + cùng 1 hàm tra ngưỡng — không nơi nào tự
// viết lại UNION 2 nguồn / tra ngưỡng với bộ lọc riêng (trước 19/12/2026 có 4 bản chép).
// Công thức giờ tín chỉ khóa học (courseCreditSql.js) cũng chỉ còn 1 bản.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { install } = require('../auth/fakeDb');
const db = require('../../src/config/db');

let handler = async () => [];
const log = install((text, inputs) => handler(text, inputs));
db.queryAll = async (req, statements) => {
	const out = [];
	for (const s of statements) out.push((await req.query(s)).recordset);
	return out;
};
require('../../src/modules/forms/formCustomValueService').attach = async (_k, rows) => rows;

const {
	CME_CREDIT_ROWS_SQL,
	earnedByUserSql,
	requiredCreditsSql,
} = require('../../src/modules/cme/cmeCreditSource');
const cmeRequirementService = require('../../src/modules/cme/cmeRequirementService');
const cmeUserService = require('../../src/modules/cme/cmeUserService');
const cmeReportService = require('../../src/modules/cme/cmeReportService');
const cmeCycleService = require('../../src/modules/cme/cmeCycleService');

test('bộ lọc chuẩn: hội nghị đã có số CME + có tài khoản + giờ > 0; ghi nhận đã duyệt + giờ > 0', () => {
	const [seminar, record] = CME_CREDIT_ROWS_SQL.split('UNION ALL');
	assert.match(seminar, /p\.cme_seq IS NOT NULL AND p\.user_id IS NOT NULL AND p\.cme_credits > 0/);
	assert.doesNotMatch(seminar, /cme_status/, 'không xét đã trao / ký nhận');
	assert.match(seminar, /p\.cme_year AS year, p\.cme_issued_date AS activity_date/);
	assert.match(record, /r\.approval_status = 'approved' AND r\.credits > 0/);
	assert.match(record, /r\.user_id, r\.year, r\.activity_date/);
});

test('requiredCreditsSql: ngưỡng riêng của khoa trước, không có thì toàn viện', () => {
	const s = requiredCreditsSql('u.department_id', '@year');
	assert.match(
		s,
		/q\.year = @year AND \(q\.department_id = u\.department_id OR q\.department_id IS NULL\)/,
	);
	assert.match(s, /ORDER BY CASE WHEN q\.department_id IS NOT NULL THEN 0 ELSE 1 END/);
	assert.match(s, /FETCH NEXT 1 ROWS ONLY/);
});

test('trang ngưỡng (getComplianceReport): đọc nguồn chung theo năm + hàm tra ngưỡng', async () => {
	log.length = 0;
	await cmeRequirementService.getComplianceReport(2026);
	const { text, inputs } = log[0];
	assert.ok(text.includes(earnedByUserSql('x.year = @year')));
	assert.ok(text.includes(requiredCreditsSql('u.department_id', '@year')));
	assert.match(text, /t\.required_credits IS NOT NULL AND t\.earned_credits < t\.required_credits/);
	assert.equal(inputs.year, 2026);
});

test('CME của tôi (getUserCme): số giờ + ngưỡng lấy từ SQL chung, không cộng lại bằng JS', async () => {
	handler = async (text) =>
		text.includes(CME_CREDIT_ROWS_SQL)
			? [{ required_credits: 24, earned_credits: 12.345 }]
			: // danh sách hiển thị có cả dòng chưa duyệt / chưa có số — không được cộng vào
				text.includes('FROM seminar_participants p')
				? [{ id: 'P1', cme_year: 2026, cme_credits: 99 }]
				: [{ id: 'R1', approval_status: 'pending', credits: 50 }];
	log.length = 0;
	const r = await cmeUserService.getUserCme('U1', 2026);
	assert.equal(r.earned_credits, 12.35);
	assert.equal(r.required_credits, 24);
	const totals = log.find((e) => e.text.includes(CME_CREDIT_ROWS_SQL));
	assert.ok(totals.text.includes(requiredCreditsSql('u.department_id', '@year')));
	assert.match(totals.text, /x\.user_id = @uid AND \(@year IS NULL OR x\.year = @year\)/);
	handler = async () => [];
	const none = await cmeUserService.getUserCme('U1', null);
	assert.equal(none.earned_credits, 0);
	assert.equal(none.required_credits, null);
});

test('báo cáo Excel (getData): tổng theo người, danh sách hoạt động, ngưỡng đều từ nguồn chung', async () => {
	handler = async (text) => {
		if (text.includes('FROM cme_credit_groups')) return [{ id: 'CME_DAOTAO', name: 'Đào tạo' }];
		if (text.includes('AS required_credits'))
			// đã tra sẵn theo (năm × khoa); NULL = năm không có ngưỡng cho khoa đó
			return [
				{ year: 2026, department_id: 'K1', required_credits: 20 },
				{ year: 2026, department_id: null, required_credits: 8 },
				{ year: 2026, department_id: 'K2', required_credits: null },
			];
		if (text.includes('FROM users u'))
			return [
				{
					id: 'U1',
					full_name: 'An',
					department_id: 'K1',
					is_active: true,
					group_id: 'CME_DAOTAO',
					year: 2026,
					credits: 6,
				},
				{
					id: 'U2',
					full_name: 'Bình',
					department_id: null,
					is_active: true,
					group_id: null,
					year: null,
					credits: null,
				},
				{
					id: 'U3',
					full_name: 'Chi',
					department_id: 'K2',
					is_active: true,
					group_id: null,
					year: null,
					credits: null,
				},
			];
		return [];
	};
	log.length = 0;
	const r = await cmeReportService.getData({ year: 2026 });
	const [, credits, activities, reqs] = log.map((e) => e.text);
	assert.ok(credits.includes(CME_CREDIT_ROWS_SQL));
	assert.ok(activities.includes(CME_CREDIT_ROWS_SQL));
	assert.ok(reqs.includes(requiredCreditsSql('dd.department_id', 'y.year')));
	const by = Object.fromEntries(r.people.map((p) => [p.id, p]));
	assert.equal(by.U1.required, 20, 'khoa có ngưỡng riêng');
	assert.equal(by.U2.required, 8, 'không khoa ⇒ toàn viện');
	assert.equal(by.U3.required, null, 'khoa không có ngưỡng áp dụng ⇒ không đánh giá');
	assert.equal(by.U1.total, 6);
	handler = async () => [];
});

test('chu kỳ 05 năm (getUserCycle): cùng nguồn, nhưng theo NGÀY (activity_date) chứ không theo năm', async () => {
	handler = async (text) =>
		text.includes('JOIN staff_practice_licenses sl')
			? [{ id: 'U1', full_name: 'An', license_issued_date: new Date(Date.UTC(2022, 0, 1)) }]
			: [];
	log.length = 0;
	await cmeCycleService.getUserCycle('U1', { today: '2026-12-19' });
	const q = log.find((e) => e.text.includes(CME_CREDIT_ROWS_SQL));
	assert.ok(q, 'tổng giờ chu kỳ đọc nguồn chung');
	assert.match(q.text, /x\.activity_date BETWEEN j\.s AND j\.e/);
	assert.match(q.text, /x\.activity_date IS NULL AND x\.year BETWEEN j\.ys AND j\.ye/);
	handler = async () => [];
});

// Chặn chép lại: chỉ file nguồn chung được viết UNION 2 nguồn / công thức quy đổi khóa học
const MODULES = path.join(__dirname, '../../src/modules');
const walk = (dir) =>
	fs
		.readdirSync(dir, { withFileTypes: true })
		.flatMap((d) => (d.isDirectory() ? walk(path.join(dir, d.name)) : [path.join(dir, d.name)]))
		.filter((f) => f.endsWith('.js'));
const filesMatching = (re) =>
	walk(MODULES)
		.filter((f) => re.test(fs.readFileSync(f, 'utf8')))
		.map((f) => path.relative(MODULES, f).replace(/\\/g, '/'))
		.sort();

test('không nơi nào khác tự tra ngưỡng cme_requirements theo khoa → toàn viện', () => {
	assert.deepEqual(filesMatching(/department_id IS NOT NULL THEN 0 ELSE 1/), [
		'cme/cmeCreditSource.js',
	]);
});

test('công thức giờ tín chỉ khóa học chỉ ở courseCreditSql.js (còn 1 bản chờ chuyển ở sổ CME)', () => {
	assert.deepEqual(filesMatching(/credit_hours,\s*\(COALESCE\(tp\.theory_hours/), [
		// đợt 6 đang sửa file này — chuyển sang courseCreditSql sau
		'cme/cmeCertificateRegisterService.js',
	]);
	const { COURSE_CREDITS_SQL } = require('../../src/modules/training/courses/courseCreditSql');
	assert.match(COURSE_CREDITS_SQL, /COALESCE\(tp\.credit_hours, \(COALESCE\(tp\.theory_hours, 0\)/);
	assert.match(COURSE_CREDITS_SQL, /WHERE id = 'DT_KHOAHOC'\), 1\)\) AS DECIMAL\(6, 2\)\)/);
});
