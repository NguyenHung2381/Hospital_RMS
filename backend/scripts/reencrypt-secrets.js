#!/usr/bin/env node
// Mã hóa lại mọi bản mã của utils/secretBox sang định dạng v2 (gắn mục đích + id của dòng
// sở hữu bằng AAD — hardening H075):
//   users.totp_secret               (secret TOTP — gắn user id; cả giá trị cũ chưa mã hóa)
//   signing_accounts.secret_enc     (secret VIN-HSM — gắn id tài khoản ký)
//   trainee_fingerprints.template_enc (mẫu vân tay — gắn số ngón)
// Ứng dụng tự mã hóa lại từng dòng ở lần dùng thành công kế tiếp; script này làm hết 1 lần
// để có thể bật SECRETBOX_REQUIRE_AAD=true (từ chối v1 / bản rõ — người ghi được DB không
// hạ cấp về bản không gắn ngữ cảnh). Chạy lại nhiều lần không sao (chỉ đụng dòng chưa v2).
// Dòng không giải mã được (khóa đã đổi) được báo và giữ nguyên.
//
// Mặc định CHỈ XEM (đếm), --apply để ghi. Cần đúng khóa (TOTP_ENC_KEY / secrets/totp.key)
// như backend đang chạy:
//   npm run reencrypt:secrets                 # xem trước
//   npm run reencrypt:secrets -- --apply      # thực hiện
// Image production không có npm — chạy thẳng bằng node trong container:
//   docker compose -f docker-compose.prod.yml exec backend node scripts/reencrypt-secrets.js --apply
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '../.env'), quiet: true });

const { getPool, sql } = require('../src/config/db');
const secretBox = require('../src/utils/secretBox');

const { BOX_PURPOSE } = secretBox;

// Mỗi bảng: cách đọc các dòng chưa v2, ngữ cảnh AAD của dòng và câu ghi có điều kiện
// (chỉ ghi khi cột vẫn là giá trị vừa đọc — không đè dữ liệu ứng dụng vừa đổi).
const TARGETS = [
	{
		label: 'users.totp_secret',
		select: `SELECT id AS k1, NULL AS k2, totp_secret AS val FROM users
			WHERE totp_secret IS NOT NULL AND totp_secret <> '' AND totp_secret NOT LIKE 'v2:%'`,
		ctx: (r) => ({ purpose: BOX_PURPOSE.TOTP, id: r.k1 }),
		update: (req, r) =>
			req
				.input('k1', sql.VarChar(20), r.k1)
				.query('UPDATE users SET totp_secret = @enc WHERE id = @k1 AND totp_secret = @old'),
	},
	{
		label: 'signing_accounts.secret_enc',
		select: `SELECT id AS k1, NULL AS k2, secret_enc AS val FROM signing_accounts
			WHERE secret_enc IS NOT NULL AND secret_enc NOT LIKE 'v2:%'`,
		ctx: (r) => ({ purpose: BOX_PURPOSE.SIGNING_SECRET, id: r.k1 }),
		update: (req, r) =>
			req
				.input('k1', sql.Int, r.k1)
				.query(
					'UPDATE signing_accounts SET secret_enc = @enc WHERE id = @k1 AND secret_enc = @old',
				),
	},
	{
		label: 'trainee_fingerprints.template_enc',
		select: `SELECT trainee_id AS k1, finger_index AS k2, template_enc AS val FROM trainee_fingerprints
			WHERE template_enc IS NOT NULL AND template_enc NOT LIKE 'v2:%'`,
		ctx: (r) => ({ purpose: BOX_PURPOSE.FINGERPRINT, id: r.k2 }),
		update: (req, r) =>
			req
				.input('k1', sql.VarChar(20), r.k1)
				.input('k2', sql.SmallInt, r.k2)
				.query(
					`UPDATE trainee_fingerprints SET template_enc = @enc
					 WHERE trainee_id = @k1 AND finger_index = @k2 AND template_enc = @old`,
				),
	},
];

/**
 * @param {{ request: () => any }} pool
 * @param {{ apply?: boolean, log?: (msg: string) => void }} [opts]
 * @returns {Promise<Record<string, { pending: number, done: number, failed: number }>>}
 */
const run = async (pool, { apply = false, log = console.log } = {}) => {
	const report = {};
	for (const t of TARGETS) {
		const rows = (await pool.request().query(t.select)).recordset;
		const r = { pending: rows.length, done: 0, failed: 0 };
		for (const row of rows) {
			let plain;
			try {
				// v1 / bản rõ: đọc ở chế độ chuyển tiếp (lệnh chạy trực tiếp đã gỡ SECRETBOX_REQUIRE_AAD)
				plain = secretBox.decrypt(row.val, t.ctx(row));
			} catch (err) {
				r.failed += 1;
				log(`  ! ${t.label} [${row.k1}${row.k2 != null ? `/${row.k2}` : ''}]: ${err.message}`);
				continue;
			}
			if (!apply) continue;
			const req = pool
				.request()
				.input('old', sql.NVarChar(sql.MAX), row.val)
				.input('enc', sql.NVarChar(sql.MAX), secretBox.encrypt(plain, t.ctx(row)));
			const res = await t.update(req, row);
			if (res.rowsAffected?.[0]) r.done += 1;
		}
		report[t.label] = r;
		log(
			`${t.label}: ${r.pending} dòng chưa v2${apply ? `, đã mã hóa lại ${r.done}` : ''}${
				r.failed ? `, ${r.failed} dòng không giải mã được` : ''
			}`,
		);
	}
	return report;
};

module.exports = { run, TARGETS };

if (require.main === module) {
	const apply = process.argv.includes('--apply');
	// Script phải đọc được bản cũ dù môi trường đã bật chế độ nghiêm ngặt
	delete process.env.SECRETBOX_REQUIRE_AAD;
	(async () => {
		const report = await run(await getPool(), { apply });
		const failed = Object.values(report).reduce((n, r) => n + r.failed, 0);
		if (!apply) console.log('\nChỉ xem trước — thêm --apply để ghi.');
		else if (!failed)
			console.log('\nXong. Có thể đặt SECRETBOX_REQUIRE_AAD=true để từ chối bản mã cũ.');
		process.exit(failed ? 2 : 0);
	})().catch((err) => {
		console.error('❌', err.message);
		process.exit(1);
	});
}
