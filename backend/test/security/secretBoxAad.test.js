// Hardening H075 (security-audit run-1): bản mã của utils/secretBox gắn mục đích + dòng sở
// hữu bằng AAD (định dạng v2). Người ghi được DB không chép bản mã sang dòng / mục đích
// khác: secret TOTP giữa 2 tài khoản, secret ký số giữa 2 tài khoản ký, vân tay sang ngón
// khác. Bản cũ (v1 / TOTP chưa mã hóa) vẫn đọc được và được mã hóa lại; bật
// SECRETBOX_REQUIRE_AAD=true thì bản cũ bị từ chối.
const os = require('os');
const path = require('path');
const fs = require('fs');
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rms-h075-'));
process.env.LOG_LEVEL = 'silent';
delete process.env.TOTP_ENC_KEY;
// Chế độ chuyển tiếp — đặt rõ 'false' (không xoá): dotenv không ghi đè biến đã có, nên
// backend/.env của máy dev có SECRETBOX_REQUIRE_AAD=true không làm đổi kết quả test.
process.env.SECRETBOX_REQUIRE_AAD = 'false';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const otplib = require('otplib');
const { install } = require('../auth/fakeDb');

// ── CSDL giả: users (TOTP), trainee_fingerprints, signing_accounts ──
const user = {
	id: 'U1',
	username: 'nva',
	is_active: 1,
	role_id: null,
	totp_enabled: 1,
	totp_secret: null,
	totp_last_step: null,
	failed_login_count: 0,
	locked_until: null,
	token_version: 0,
};
const fingers = new Map(); // `${trainee}|${finger}` → template_enc
const accounts = new Map(); // id → secret_enc
const log = install(async (text, inputs) => {
	if (/WHERE u\.id = @id/.test(text) && /totp_secret/.test(text)) return [user];
	if (/SET totp_last_step = @step/.test(text)) {
		const ok = user.totp_last_step === null || user.totp_last_step < inputs.step;
		if (ok) user.totp_last_step = inputs.step;
		return ok ? [{ id: user.id }] : [];
	}
	if (/UPDATE users SET totp_secret = @secret WHERE id = @id AND totp_secret = @old/.test(text)) {
		if (user.totp_secret === inputs.old) user.totp_secret = inputs.secret;
		return [];
	}
	if (/COUNT\(\*\) AS locks/.test(text)) return [{ locks: 0 }];
	if (/old\.failed_login_count/.test(text)) return [{ prev_count: 0, locked_until: null }];
	if (/SELECT token_version FROM users/.test(text)) return [{ token_version: 0 }];
	if (/FROM trainee_fingerprints f/.test(text) && /@keys/.test(text)) {
		return JSON.parse(inputs.keys).flatMap((k) => {
			const enc = fingers.get(`${k.trainee_id}|${k.finger}`);
			return enc
				? [
						{
							trainee_id: k.trainee_id,
							finger_index: k.finger,
							template_enc: enc,
							size: 10,
							valid: 1,
						},
					]
				: [];
		});
	}
	if (/UPDATE trainee_fingerprints SET template_enc = @enc/.test(text)) {
		const k = `${inputs.trainee_id}|${inputs.finger}`;
		if (fingers.get(k) === inputs.old) fingers.set(k, inputs.enc);
		return [];
	}
	return [];
});
require('../../src/modules/audit/securityEventService').log = async () => {};

const secretBox = require('../../src/utils/secretBox');
const { BOX_PURPOSE } = secretBox;
const twoFactorService = require('../../src/modules/auth/twoFactorService');
const fingerprints = require('../../src/modules/attendanceDevices/fingerprintService');
const repo = require('../../src/modules/signing/signingRepository');
const signingAccounts = require('../../src/modules/signing/signingAccountService');
const { signToken } = require('../../src/utils/keys');
const { getPool } = require('../../src/config/db');

const totp = (id) => ({ purpose: BOX_PURPOSE.TOTP, id });
const signing = (id) => ({ purpose: BOX_PURPOSE.SIGNING_SECRET, id });
const fp = (id) => ({ purpose: BOX_PURPOSE.FINGERPRINT, id });

// Bản v1 (không AAD) như dữ liệu đã lưu trước bản sửa — dựng tay bằng cùng khóa
const legacyV1 = (plain) => {
	const enc = secretBox.encrypt('x', totp('seed')); // nạp / sinh file khóa
	assert.ok(enc);
	const key = Buffer.from(
		fs.readFileSync(path.join(process.env.SECRETS_DIR, 'totp.key'), 'utf8').trim(),
		'hex',
	);
	const iv = crypto.randomBytes(12);
	const c = crypto.createCipheriv('aes-256-gcm', key, iv);
	const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
	return 'v1:' + Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64');
};

const withStrict = async (fn) => {
	process.env.SECRETBOX_REQUIRE_AAD = 'true';
	try {
		return await fn();
	} finally {
		process.env.SECRETBOX_REQUIRE_AAD = 'false';
	}
};

const preAuth = () =>
	signToken('pre-auth-2fa', { id: 'U1', rm: 0, jti: crypto.randomUUID() }, '5m');

test('H075: bản mã gắn mục đích + id — sai id / sai mục đích / thiếu ngữ cảnh đều bị từ chối', () => {
	const enc = secretBox.encrypt('BI-MAT', totp('U1'));
	assert.ok(enc.startsWith('v2:'));
	assert.equal(secretBox.decrypt(enc, totp('U1')), 'BI-MAT');
	assert.throws(() => secretBox.decrypt(enc, totp('U2')), 'chép sang tài khoản khác');
	assert.throws(() => secretBox.decrypt(enc, signing('U1')), 'dùng cho mục đích khác');
	assert.throws(() => secretBox.decrypt(enc));
	assert.throws(() => secretBox.encrypt('BI-MAT'), 'mã hóa phải có ngữ cảnh');
	assert.throws(() => secretBox.encrypt('BI-MAT', { purpose: 'go-nham', id: 1 }));
	assert.throws(() => secretBox.encrypt('BI-MAT', { purpose: BOX_PURPOSE.TOTP, id: '' }));
});

test('H075: bản cũ (v1, chưa mã hóa) đọc được khi chuyển tiếp, bị từ chối khi bật SECRETBOX_REQUIRE_AAD', async () => {
	const v1 = legacyV1('CU');
	assert.equal(secretBox.decrypt(v1, totp('U1')), 'CU');
	assert.equal(secretBox.decrypt('PLAIN', totp('U1')), 'PLAIN');
	assert.equal(secretBox.isCurrent(v1), false);
	await withStrict(() => {
		assert.throws(() => secretBox.decrypt(v1, totp('U1')));
		assert.throws(() => secretBox.decrypt('PLAIN', totp('U1')));
		const v2 = secretBox.encrypt('MOI', totp('U1'));
		assert.equal(secretBox.decrypt(v2, totp('U1')), 'MOI');
	});
});

test('H075: secret TOTP chép từ tài khoản khác không dùng được để đăng nhập', async () => {
	const secret = await otplib.generateSecret();
	user.totp_secret = secretBox.encrypt(secret, totp('U2')); // của U2, bị chép vào U1
	user.totp_last_step = null;
	await assert.rejects(
		twoFactorService.verify2FALogin(preAuth(), await otplib.generate({ secret, type: 'totp' })),
		(e) => e.statusCode === 409,
	);
});

test('H075: secret TOTP v1 — đăng nhập được rồi tự mã hóa lại sang v2 gắn đúng tài khoản', async () => {
	const secret = await otplib.generateSecret();
	user.totp_secret = legacyV1(secret);
	user.totp_last_step = null;
	await twoFactorService.verify2FALogin(preAuth(), await otplib.generate({ secret, type: 'totp' }));
	assert.ok(secretBox.isCurrent(user.totp_secret));
	assert.equal(secretBox.decrypt(user.totp_secret, totp('U1')), secret);
});

test('H075: mẫu vân tay — chép sang ngón khác không giải mã được; bản v1 được mã hóa lại', async () => {
	const pool = await getPool();
	const loadTemplate = async (traineeId, fingerIndex) =>
		(await fingerprints.loadTemplates(pool, [{ traineeId, fingerIndex }])).get(
			traineeId,
			fingerIndex,
		);
	fingers.set('HV1|2', secretBox.encrypt('TPL-NGON-1', fp(1))); // bản mã của ngón 1 đặt vào ngón 2
	assert.equal(await loadTemplate('HV1', 2), null);

	fingers.set('HV1|3', legacyV1('TPL-NGON-3'));
	const t = await loadTemplate('HV1', 3);
	assert.equal(t.template, 'TPL-NGON-3');
	assert.ok(secretBox.isCurrent(fingers.get('HV1|3')));
	assert.equal(secretBox.decrypt(fingers.get('HV1|3'), fp(3)), 'TPL-NGON-3');
	// Gộp hồ sơ / ghép lại mã máy chuyển dòng sang học viên khác (cùng ngón) vẫn dùng được
	fingers.set('HV2|3', fingers.get('HV1|3'));
	assert.equal((await loadTemplate('HV2', 3)).template, 'TPL-NGON-3');
});

test('H075: secret ký số chép từ tài khoản khác ⇒ lỗi; bản v1 dùng được rồi được mã hóa lại', async () => {
	const base = { region: 'hn10', api_key: 'KEY', is_active: true, cert_serial: null };
	repo.findCredential = async (id) => ({ ...base, id, secret_enc: accounts.get(id) });
	const rewrites = [];
	repo.updateSecretEnc = async (id, enc, expected) => {
		rewrites.push({ id, expected });
		if (accounts.get(id) === expected) accounts.set(id, enc);
		return 1;
	};
	accounts.set(7, secretBox.encrypt('SECRET-CUA-8', signing(8))); // của tài khoản 8
	await assert.rejects(signingAccounts.credentialOf(7), (e) => e.statusCode === 500);

	const v1 = legacyV1('SECRET-CU');
	accounts.set(9, v1);
	assert.equal((await signingAccounts.credentialOf(9)).secret, 'SECRET-CU');
	assert.deepEqual(rewrites, [{ id: 9, expected: v1 }]);
	assert.equal(secretBox.decrypt(accounts.get(9), signing(9)), 'SECRET-CU');
});

test('H075: scripts/reencrypt-secrets — chỉ xem thì không ghi; --apply chuyển v1 / bản rõ sang v2', async () => {
	const { run } = require('../../scripts/reencrypt-secrets');
	const rows = {
		users: [{ k1: 'U5', k2: null, val: 'PLAINTOTP' }],
		signing_accounts: [{ k1: 3, k2: null, val: legacyV1('S3') }],
		trainee_fingerprints: [
			{ k1: 'HV9', k2: 4, val: legacyV1('T4') },
			{ k1: 'HV9', k2: 5, val: 'v2:hong' }, // khóa đổi / hỏng ⇒ báo, giữ nguyên
		],
	};
	const writes = [];
	const pool = {
		request() {
			const inputs = {};
			const req = {
				input(name, _t, v) {
					inputs[name] = v;
					return req;
				},
				async query(text) {
					if (/^SELECT/.test(text.trim())) {
						const table = Object.keys(rows).find((t) => text.includes(`FROM ${t}`));
						// Như NOT LIKE 'v2:%' — trừ dòng hỏng cố ý để thử nhánh lỗi
						return { recordset: rows[table].filter((r) => r.val !== 'v2:ok') };
					}
					writes.push({ text, ...inputs });
					return { rowsAffected: [1] };
				},
			};
			return req;
		},
	};
	const quiet = () => {};
	let report = await run(pool, { apply: false, log: quiet });
	assert.equal(writes.length, 0);
	assert.equal(report['trainee_fingerprints.template_enc'].failed, 1);

	// Công cụ vẫn đọc được bản cũ khi môi trường đã bật chế độ nghiêm ngặt
	report = await withStrict(() => run(pool, { apply: true, log: quiet }));
	assert.equal(report['signing_accounts.secret_enc'].done, 1);
	assert.equal(writes.length, 3);
	const byOld = Object.fromEntries(writes.map((w) => [w.old, w]));
	assert.equal(secretBox.decrypt(byOld.PLAINTOTP.enc, totp('U5')), 'PLAINTOTP');
	assert.equal(secretBox.decrypt(byOld[rows.signing_accounts[0].val].enc, signing(3)), 'S3');
	assert.equal(secretBox.decrypt(byOld[rows.trainee_fingerprints[0].val].enc, fp(4)), 'T4');
	assert.ok(
		writes.every((w) => /= @old/.test(w.text)),
		'chỉ ghi khi cột chưa bị đổi',
	);
	assert.ok(log); // giữ tham chiếu (fakeDb)
});
