// Hardening H7 — tài khoản ký số: ký thử (H072), tự xoá tài khoản bị treo (H073), cảnh báo tên
// hiển thị trên chữ ký (H074). Repository + client VIN-HSM giả, không cần DB, không gọi mạng.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.SECRETS_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rms-signing-h7-'));
delete process.env.TOTP_ENC_KEY;

const logger = require('../../src/config/logger');
logger.error = () => {};
/** @type {string[]} */
const warned = [];
logger.warn = (m) => {
	warned.push(String(m));
};
const secretBox = require('../../src/utils/secretBox');
const settingsStore = new Map();
require('../../src/modules/settings/systemSettingService').getValue = async (k, fb) =>
	settingsStore.get(k) ?? fb;
const repo = require('../../src/modules/signing/signingRepository');
const client = require('../../src/modules/signing/vinHsmClient');
const accounts = require('../../src/modules/signing/signingAccountService');
const service = require('../../src/modules/signing/signingService');
const ctrl = require('../../src/modules/signing/signingController');

repo.insertLog = async () => {};

const PERSONAL = {
	id: 7,
	kind: 'personal',
	user_id: 'U1',
	region: 'hn10',
	api_key: 'APIKEY123456',
	is_active: true,
	cert_serial: 'ABC',
	cert_subject: 'CN=NGUYỄN VĂN AN, O=Bệnh viện Thử',
	label: 'Chứng thư cá nhân — A',
	user_name: 'Nguyễn Văn An',
	signature_display_name: null,
};
const ORG = {
	id: 9,
	kind: 'organization',
	user_id: null,
	region: 'hn10',
	api_key: 'ORGKEY123456',
	is_active: true,
	cert_serial: 'ORG',
	label: 'Bệnh viện',
};

/** @type {any[]} */
let rows = [];
const useRows = (...list) => {
	rows = list.map((r) => ({ ...r }));
	repo.findById = async (id) => rows.find((r) => r.id === id) ?? null;
	repo.findPersonalByUser = async (uid) =>
		rows.find((r) => r.kind === 'personal' && r.user_id === uid) ?? null;
	repo.findCertificateDefault = async () => null;
	repo.findCredential = async (id) => {
		const a = rows.find((r) => r.id === id);
		return a
			? {
					...a,
					secret_enc: secretBox.encrypt('s3cret', {
						purpose: secretBox.BOX_PURPOSE.SIGNING_SECRET,
						id: a.id,
					}),
				}
			: null;
	};
};

let signCalls = 0;
client.signPdf = async (_c, pdf) => {
	signCalls++;
	return Buffer.concat([pdf, Buffer.from('-signed')]);
};
test.beforeEach(() => {
	signCalls = 0;
	warned.length = 0;
	settingsStore.clear();
});

const ADMIN = { id: 'ADMIN', full_name: 'Quản trị' };
const U1 = { id: 'U1', full_name: 'Nguyễn Văn An' };

// ─── H072: ký thử ────────────────────────────────────────────────────────────
test('H072: quản trị không ký thử được bằng tài khoản CÁ NHÂN của người khác', async () => {
	useRows(PERSONAL, ORG);
	await assert.rejects(service.testSign(PERSONAL.id, ADMIN), (e) => e.statusCode === 403);
	assert.equal(signCalls, 0);
});

test('H072: quản trị ký thử được tài khoản tổ chức, kể cả đang tạm ngưng (kiểm trước khi bật)', async () => {
	useRows(PERSONAL, { ...ORG, is_active: false });
	const out = await service.testSign(ORG.id, ADMIN);
	assert.ok(Buffer.isBuffer(out));
	assert.equal(signCalls, 1);
});

test('H072: tự ký thử khi tài khoản cá nhân bị quản trị tạm ngưng ⇒ 409, không gọi VIN-HSM', async () => {
	useRows({ ...PERSONAL, is_active: false });
	await assert.rejects(
		service.testSign(PERSONAL.id, U1, { self: true }),
		(e) => e.statusCode === 409 && /tạm ngưng/.test(e.message),
	);
	assert.equal(signCalls, 0);
});

test('H072: tự ký thử bằng tài khoản cá nhân đang bật ⇒ được', async () => {
	useRows(PERSONAL);
	await service.testSign(PERSONAL.id, U1, { self: true });
	assert.equal(signCalls, 1);
});

test('H072: tự ký thử không dùng được tài khoản không phải của mình', async () => {
	useRows(PERSONAL, ORG);
	await assert.rejects(service.testSign(ORG.id, U1, { self: true }), (e) => e.statusCode === 403);
	await assert.rejects(
		service.testSign(PERSONAL.id, { id: 'U2' }, { self: true }),
		(e) => e.statusCode === 403,
	);
	assert.equal(signCalls, 0);
});

test('H072: route /me/test-sign đi đường "self" (tôn trọng is_active)', async () => {
	useRows({ ...PERSONAL, is_active: false });
	/** @type {any} */
	let failure = null;
	const res = {
		setHeader() {},
		end() {},
		status() {
			return this;
		},
		json() {
			return this;
		},
	};
	await ctrl.testSignMine(/** @type {any} */ ({ user: U1 }), res, (e) => {
		failure = e;
	});
	assert.equal(failure?.statusCode, 409);
	assert.equal(signCalls, 0);
});

// ─── H073: tự xoá tài khoản bị treo ──────────────────────────────────────────
test('H073: tài khoản cá nhân bị tạm ngưng ⇒ không tự xoá được (chặn xoá rồi khai lại)', async () => {
	useRows({ ...PERSONAL, is_active: false });
	let deleted = false;
	repo.deleteAccount = async () => {
		deleted = true;
		return true;
	};
	await assert.rejects(accounts.removeMine('U1'), (e) => e.statusCode === 409);
	assert.equal(deleted, false);
});

test('H073: tài khoản đang bật ⇒ tự xoá được như cũ', async () => {
	useRows(PERSONAL);
	let deleted = null;
	repo.deleteAccount = async (id) => {
		deleted = id;
		return true;
	};
	await accounts.removeMine('U1');
	assert.equal(deleted, PERSONAL.id);
});

// ─── H074: tên hiển thị trên chữ ký ─────────────────────────────────────────
test('H074: displayNameMismatch — trùng họ tên hoặc CN chứng thư (bỏ dấu, hoa thường) thì không cảnh báo', () => {
	const m = accounts.displayNameMismatch;
	assert.equal(m({ ...PERSONAL, signature_display_name: null }), false);
	assert.equal(m({ ...PERSONAL, signature_display_name: '  nguyen van  AN ' }), false);
	assert.equal(m({ ...PERSONAL, user_name: 'An', signature_display_name: 'Nguyễn Văn An' }), false);
	assert.equal(m({ ...PERSONAL, signature_display_name: 'Trần Thị Bình' }), true);
	assert.equal(m({ ...PERSONAL, signature_display_name: 'ThS. BS. Nguyễn Văn An' }), true);
});

test('H074: lưu tên hiển thị khác họ tên / chứng thư ⇒ vẫn lưu (không chặn), trả cờ + ghi log cảnh báo', async () => {
	useRows(PERSONAL);
	repo.updateSignatureImage = async (id, patch) => {
		const r = rows.find((x) => x.id === id);
		if (patch.displayName !== undefined) r.signature_display_name = patch.displayName;
	};
	const acc = await accounts.saveMySignatureImage('U1', { display_name: 'Trần Thị Bình' });
	assert.equal(acc.signature_display_name, 'Trần Thị Bình');
	assert.equal(acc.display_name_mismatch, true);
	assert.ok(warned.some((w) => /tên hiển thị/.test(w)));

	/** @type {any} */
	let body = null;
	await ctrl.saveMySignatureImage(
		/** @type {any} */ ({ user: U1, body: { display_name: 'Trần Thị Bình' } }),
		/** @type {any} */ ({
			status() {
				return this;
			},
			json(b) {
				body = b;
				return this;
			},
		}),
		(e) => {
			throw e;
		},
	);
	assert.match(body.message, /khác họ tên/);

	warned.length = 0;
	const ok = await accounts.saveMySignatureImage('U1', { display_name: 'NGUYEN VAN AN' });
	assert.equal(ok.display_name_mismatch, false);
	assert.equal(warned.length, 0);
});
