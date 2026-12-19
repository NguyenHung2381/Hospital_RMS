/**
 * cme-compare-sources.js — chụp số giờ CME (từng người × năm) mà 4 nơi đang tính, để so
 * TRƯỚC / SAU khi gom về nguồn chung cme/cmeCreditSource.js. CHỈ ĐỌC CSDL.
 *
 *   DB_POOL_MAX=1 node scripts/cme-compare-sources.js snapshot <file.json>   chụp số của code
 *     hiện tại (CME_SRC=<thư mục src bản cũ> để chụp bản trước); phiên chạy READ ONLY
 *   node scripts/cme-compare-sources.js diff <truoc.json> <sau.json>   in chênh lệch
 *   CME_SYNTHETIC=1: dữ liệu giả lập trong bảng TEMP (xem seedSynthetic)
 *
 * Mỗi người có dữ liệu CME (seminar_participants.user_id / cme_records.user_id) × mỗi năm có
 * dữ liệu: earned ở trang cá nhân (cmeUserService), báo cáo Excel (cmeReportService), ngưỡng
 * (cmeRequirementService — chỉ người CHƯA đạt khi năm có cấu hình ngưỡng) và chu kỳ 5 năm
 * (cmeCycleService, theo ngày — 1 số/người). Chạy từ máy host cần biến môi trường DB_*.
 */
const fs = require('fs');
const path = require('path');

// CME_SRC: thư mục src của bản code cần chụp (vd. bản HEAD giải nén ra chỗ khác để chụp "trước")
const SRC = process.env.CME_SRC || path.join(__dirname, '..', 'src');
const src = (p) => path.join(SRC, p);

/**
 * CME_SYNTHETIC=1 (bắt buộc DB_POOL_MAX=1): che 3 bảng nguồn bằng bảng TEMP cùng tên (pg_temp
 * đứng đầu search_path) rồi nạp tình huống biên — chỉ sống trong phiên, không ghi dữ liệu thật.
 * Người dùng / khoa / hội thảo vẫn là bản thật (chỉ đọc).
 */
const seedSynthetic = async (pool) => {
	const q = (text) => pool.request().query(text);
	const users = (
		await q(`SELECT u.id, u.department_id FROM users u
      WHERE u.is_active = 'true' AND u.department_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM departments d WHERE d.dept_account_id = u.id) AND u.id NOT LIKE 'NV%0000'
      ORDER BY u.id LIMIT 3`)
	).recordset;
	const [sem] = (await q('SELECT id FROM seminars ORDER BY id LIMIT 1')).recordset;
	const [cat] = (await q('SELECT id FROM cme_credit_categories ORDER BY id LIMIT 1')).recordset;
	if (users.length < 3 || !sem)
		throw new Error('Thiếu người dùng / hội thảo để dựng dữ liệu giả lập');
	const [u1, u2, u3] = users;
	for (const t of ['seminar_participants', 'cme_records', 'cme_requirements'])
		await q(`CREATE TEMP TABLE ${t} (LIKE public.${t} INCLUDING DEFAULTS INCLUDING GENERATED)`);
	// (id, user, năm sổ, seq, giờ, trạng thái, ngày cấp) — dòng không có số / 0 giờ / NULL giờ /
	// không tài khoản / cấp cuối năm trước cho sổ năm sau / issued vs signed vs pending có số
	const sp = [
		['SP1', u1.id, 2025, 1, 4, 'issued', '2025-03-01'],
		['SP2', u1.id, 2025, 2, null, 'issued', '2025-04-01'],
		['SP3', u1.id, 2025, 3, 0, 'signed', '2025-05-01'],
		['SP4', u1.id, null, null, 3, 'none', null],
		['SP5', u1.id, 2025, 4, 2.5, 'pending', '2025-06-01'],
		['SP6', null, 2025, 5, 6, 'issued', '2025-06-01'],
		['SP7', u2.id, 2026, 1, 8, 'signed', '2025-12-20'],
		['SP8', u3.id, 2026, 2, 1.5, 'issued', null],
	];
	for (const [id, uid, y, seq, cr, st, d] of sp)
		await pool
			.request()
			.input('id', id)
			.input('uid', uid)
			.input('y', y)
			.input('seq', seq)
			.input('cr', cr)
			.input('st', st)
			.input('d', d)
			.input('sid', sem.id)
			.query(`INSERT INTO seminar_participants (id, seminar_id, full_name, user_id, cme_year, cme_seq,
        cme_credits, cme_status, cme_issued_date, participation_type, source)
        VALUES (@id, @sid, 'Giả lập', @uid, CAST(@y AS INT), CAST(@seq AS INT), CAST(@cr AS NUMERIC),
          @st, CAST(@d AS DATE), 'attendee', 'internal')`);
	// (id, user, năm, giờ, duyệt, ngày)
	const rec = [
		['R1', u1.id, 2025, 10, 'approved', '2025-02-01'],
		['R2', u1.id, 2025, 0, 'approved', '2025-02-02'],
		['R3', u1.id, 2025, 5, 'pending', '2025-02-03'],
		['R4', u1.id, 2025, 7, 'rejected', '2025-02-04'],
		['R5', u2.id, 2026, 6, 'approved', null],
		['R6', u2.id, 2025, 3, 'approved', '2024-12-31'],
		['R7', u3.id, 2026, 20, 'approved', '2026-03-01'],
	];
	for (const [id, uid, y, cr, st, d] of rec)
		await pool
			.request()
			.input('id', id)
			.input('uid', uid)
			.input('y', y)
			.input('cr', cr)
			.input('st', st)
			.input('d', d)
			.input('cat', cat?.id ?? null)
			.query(`INSERT INTO cme_records (id, user_id, title, year, credits, approval_status,
        activity_date, category_id)
        VALUES (@id, @uid, 'Giả lập', CAST(@y AS INT), CAST(@cr AS NUMERIC), @st, CAST(@d AS DATE), @cat)`);
	// Ngưỡng: 2025 toàn viện 8 + riêng khoa của u1 là 20; 2026 toàn viện 15
	await pool.request().input('dept', u1.department_id).query(`INSERT INTO cme_requirements
      (id, year, required_credits, department_id) VALUES
      ('Q1', 2025, 8, NULL), ('Q2', 2025, 20, @dept), ('Q3', 2026, 15, NULL)`);
	console.log(`Giả lập: u1=${u1.id} u2=${u2.id} u3=${u3.id}`);
};

const snapshot = async (outFile) => {
	const { getPool } = require(src('config/db'));
	const cmeUserService = require(src('modules/cme/cmeUserService'));
	const cmeReportService = require(src('modules/cme/cmeReportService'));
	const cmeRequirementService = require(src('modules/cme/cmeRequirementService'));
	const cmeCycleService = require(src('modules/cme/cmeCycleService'));

	// DB_POOL_MAX=1 ⇒ mọi câu đi qua 1 kết nối, khoá được cả phiên ở chế độ chỉ đọc
	if (process.env.DB_POOL_MAX !== '1') throw new Error('Cần DB_POOL_MAX=1');
	const pool = await getPool();
	if (process.env.CME_SYNTHETIC === '1') await seedSynthetic(pool);
	// Sau bước giả lập (CREATE TEMP bị chặn trong giao dịch chỉ đọc): từ đây không ghi được gì
	await pool.request().query('SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY');
	const base = await pool.request().query(`
    SELECT DISTINCT user_id, year FROM (
      SELECT user_id, cme_year AS year FROM seminar_participants
      WHERE user_id IS NOT NULL AND cme_year IS NOT NULL
      UNION SELECT user_id, year FROM cme_records
      UNION SELECT u.id, q.year FROM cme_requirements q CROSS JOIN users u
      WHERE u.is_active = 'true' AND u.id IN (SELECT user_id FROM cme_records
        UNION SELECT user_id FROM seminar_participants WHERE user_id IS NOT NULL)
    ) x ORDER BY 1, 2`);
	const pairs = base.recordset;
	const users = [...new Set(pairs.map((p) => p.user_id))];
	const years = [...new Set(pairs.map((p) => p.year))].sort();

	const out = { users: {}, years };
	const cell = (uid, y) => {
		out.users[uid] ??= { cycle: null, years: {} };
		return (out.users[uid].years[y] ??= {});
	};
	for (const { user_id: uid, year: y } of pairs) {
		const u = await cmeUserService.getUserCme(uid, y);
		Object.assign(cell(uid, y), { user: u.earned_credits, user_required: u.required_credits });
	}
	for (const y of years) {
		const rep = await cmeReportService.getData({ year: y });
		for (const p of rep.people) {
			if (!users.includes(p.id)) continue;
			Object.assign(cell(p.id, y), { report: p.total, report_required: p.required });
		}
		const nonCompliant = await cmeRequirementService.getComplianceReport(y);
		for (const r of nonCompliant)
			Object.assign(cell(r.id, y), {
				compliance: Number(r.earned_credits),
				compliance_required: Number(r.required_credits),
			});
	}
	for (const uid of users) {
		const c = await cmeCycleService.getUserCycle(uid);
		out.users[uid] ??= { cycle: null, years: {} };
		out.users[uid].cycle = c ? { start: c.cycle_start, end: c.cycle_end, earned: c.earned } : null;
	}
	fs.writeFileSync(outFile, JSON.stringify(out, null, 1));
	console.log(
		`Đã chụp ${users.length} người × ${years.length} năm (${pairs.length} cặp) → ${outFile}`,
	);
	process.exit(0);
};

const diff = (beforeFile, afterFile) => {
	const a = JSON.parse(fs.readFileSync(beforeFile, 'utf8'));
	const b = JSON.parse(fs.readFileSync(afterFile, 'utf8'));
	const rows = [];
	const ids = [...new Set([...Object.keys(a.users), ...Object.keys(b.users)])].sort();
	let same = 0;
	for (const id of ids) {
		const ua = a.users[id] ?? { years: {} };
		const ub = b.users[id] ?? { years: {} };
		const ys = [...new Set([...Object.keys(ua.years), ...Object.keys(ub.years)])].sort();
		for (const y of ys) {
			const ca = ua.years[y] ?? {};
			const cb = ub.years[y] ?? {};
			for (const k of new Set([...Object.keys(ca), ...Object.keys(cb)])) {
				if (JSON.stringify(ca[k] ?? null) === JSON.stringify(cb[k] ?? null)) same++;
				else rows.push(`${id}\t${y}\t${k}\t${ca[k] ?? '—'}\t${cb[k] ?? '—'}`);
			}
			// Trong cùng bản: các nơi có ra cùng số không
			const vals = [cb.user, cb.report, cb.compliance].filter((v) => v != null);
			if (new Set(vals).size > 1) rows.push(`${id}\t${y}\tLỆCH GIỮA CÁC NƠI (sau)\t\t${vals}`);
		}
		const ea = ua.cycle?.earned ?? null;
		const eb = ub.cycle?.earned ?? null;
		if (ea === eb) same++;
		else rows.push(`${id}\tchu kỳ\tcycle\t${ea ?? '—'}\t${eb ?? '—'}`);
	}
	console.log(`So ${ids.length} người: ${same} ô trùng khớp, ${rows.length} dòng khác.`);
	if (rows.length) console.log(['user\tnăm\tchỉ số\ttrước\tsau', ...rows].join('\n'));
};

const [cmd, f1, f2] = process.argv.slice(2);
if (cmd === 'snapshot' && f1) snapshot(f1);
else if (cmd === 'diff' && f1 && f2) diff(f1, f2);
else {
	console.error('Dùng: snapshot <file.json> | diff <truoc.json> <sau.json>');
	process.exit(1);
}
