// Hồi quy: lần làm mới phiên đang chạy dở khi người dùng thu hồi phiên (đăng xuất
// mọi thiết bị) KHÔNG được để lại refresh token dùng tiếp được.
// (security-audit run-1 C10 — sessionTokenService.refreshAccessToken:
//  revocation-race-insert-after-delete)
//
// Trước bản sửa: refreshAccessToken nhận token → SELECT users → INSERT dòng mới,
// mỗi câu tự commit; logoutAll DELETE rồi mới tăng token_version. Dòng mới được
// chèn SAU câu DELETE nên sống sót, lần làm mới sau ra access token hợp lệ.
//
// Bảng refresh_tokens + users giả trong bộ nhớ; câu SQL của lần làm mới bị chặn
// lại ở từng điểm dừng trong lúc logoutAll chạy trọn vẹn.
process.env.JWT_SECRET = 'test-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const { install } = require('./fakeDb');

const user = {
	id: 'U1',
	username: 'nva',
	full_name: 'Nguyễn Văn A',
	is_active: true,
	role_id: null,
	department_id: null,
	account_expires_at: null,
	token_version: 0,
	must_change_password: false,
	temp_password_issued_at: null,
	totp_enabled: false,
	twofa_required_since: null,
};
const rows = []; // refresh_tokens
const events = [];

// Điểm dừng: { re, when: 'before' | 'after' } — 'before' chặn trước khi câu SQL
// có tác dụng, 'after' chặn sau khi câu đã đọc / ghi xong nhưng chưa trả kết quả
// cho service (tức là "giữa câu đó và câu kế tiếp").
let gate = null;
const pauseAt = (re, when) => {
	let release;
	let reached;
	const released = new Promise((r) => (release = r));
	const reachedP = new Promise((r) => (reached = r));
	gate = { re, when, released, reached };
	return { reached: reachedP, release };
};
const hitGate = async (text, when) => {
	if (gate && gate.when === when && gate.re.test(text)) {
		const g = gate;
		gate = null;
		g.reached();
		await g.released;
	}
};

const handle = (text, inputs) => {
	if (/INSERT INTO refresh_tokens/.test(text)) {
		rows.push({
			id: inputs.id,
			user_id: inputs.user_id,
			token: inputs.token,
			family_id: inputs.family_id ?? null,
			revoked_at: null,
			remember_me: inputs.remember_me,
			tv: inputs.tv ?? -1, // DEFAULT -1 của cột (migration 2027-02-07)
			expires_at: new Date(Date.now() + 7 * 86400000),
		});
		return [];
	}
	if (/UPDATE refresh_tokens SET revoked_at/.test(text)) {
		const r = rows.find(
			(x) => x.token === inputs.token && !x.revoked_at && x.expires_at > new Date(),
		);
		if (!r) return [];
		r.revoked_at = new Date();
		return [{ ...r }];
	}
	if (/SELECT id, user_id, family_id, revoked_at FROM refresh_tokens/.test(text))
		return rows.filter((x) => x.token === inputs.token);
	if (/DELETE FROM refresh_tokens WHERE user_id = @user_id/.test(text)) {
		for (let i = rows.length - 1; i >= 0; i--)
			if (rows[i].user_id === inputs.user_id) rows.splice(i, 1);
		return [];
	}
	if (/DELETE FROM refresh_tokens WHERE family_id = @family OR id = @family/.test(text)) {
		for (let i = rows.length - 1; i >= 0; i--)
			if (rows[i].family_id === inputs.family || rows[i].id === inputs.family) rows.splice(i, 1);
		return [];
	}
	if (/UPDATE users SET token_version = token_version \+ 1/.test(text)) {
		user.token_version += 1;
		return [{ token_version: user.token_version }];
	}
	if (/SELECT token_version FROM users/.test(text)) return [{ token_version: user.token_version }];
	if (/FROM users u LEFT JOIN roles r ON r\.id=u\.role_id WHERE u\.id=@id/.test(text))
		return inputs.id === user.id ? [{ ...user }] : [];
	if (/SELECT is_active, role_id, department_id, account_expires_at, token_version/.test(text))
		return [{ ...user }];
	return [];
};

const log = install(async (text, inputs) => {
	await hitGate(text, 'before');
	const result = handle(text, inputs);
	await hitGate(text, 'after');
	return result;
});
require('../../src/modules/audit/securityEventService').log = async (e) => events.push(e);
const sessionTokenService = require('../../src/modules/auth/sessionTokenService');
const { verifyAccessToken } = require('../../src/middlewares/auth');
const userStatusCache = require('../../src/permissions/userStatusCache');

const hash = (t) => crypto.createHash('sha256').update(t).digest('hex');

// Refresh token "bị đánh cắp" của 1 phiên đang sống (tv khớp version hiện tại)
const seed = ({ tv = user.token_version } = {}) => {
	const token = jwt.sign(
		{ id: user.id, jti: crypto.randomUUID() },
		process.env.JWT_REFRESH_SECRET,
		{
			algorithm: 'HS256',
			expiresIn: '7d',
		},
	);
	rows.push({
		id: `RTSEED${rows.length}`,
		user_id: user.id,
		token: hash(token),
		family_id: `RTSEED${rows.length}`,
		revoked_at: null,
		remember_me: false,
		tv,
		expires_at: new Date(Date.now() + 7 * 86400000),
	});
	return token;
};

const reset = () => {
	rows.length = 0;
	events.length = 0;
	log.length = 0;
	gate = null;
	user.token_version = 0;
	userStatusCache.clear(user.id);
};

const accepted = async (accessToken) => {
	userStatusCache.clear(user.id);
	return !(await verifyAccessToken(accessToken)).error;
};

test('đối chứng: đăng xuất mọi thiết bị TRƯỚC khi làm mới ⇒ từ chối', async () => {
	reset();
	const stolen = seed();
	await sessionTokenService.logoutAll(user.id);
	await assert.rejects(sessionTokenService.refreshAccessToken(stolen), (e) => e.statusCode === 401);
});

const SCHEDULES = [
	['lúc SELECT users (thu hồi trước khi đọc user)', /FROM users u LEFT JOIN roles/, 'before'],
	['giữa SELECT users và INSERT (đã đọc version cũ)', /FROM users u LEFT JOIN roles/, 'after'],
	['lúc INSERT refresh token mới', /INSERT INTO refresh_tokens/, 'before'],
];

for (const [label, re, when] of SCHEDULES) {
	test(`race: đăng xuất mọi thiết bị khi lần làm mới đang dừng ${label} ⇒ không còn phiên`, async () => {
		reset();
		const stolen = seed();
		const pause = pauseAt(re, when);
		const inflight = sessionTokenService.refreshAccessToken(stolen, '10.0.0.9', 'attacker');
		await pause.reached;
		await sessionTokenService.logoutAll(user.id);
		pause.release();

		const r1 = await inflight.catch((e) => e);
		if (r1 instanceof Error) {
			assert.equal(r1.statusCode, 401);
			return;
		}
		// Lần làm mới chạy dở vẫn trả token: access token phải bị từ chối...
		assert.equal(await accepted(r1.access_token), false, 'access token từ lần làm mới chạy dở');
		// ...và refresh token của nó không đổi được ra phiên mới
		await assert.rejects(
			sessionTokenService.refreshAccessToken(r1.refresh_token, '10.0.0.9', 'attacker'),
			(e) => e.statusCode === 401,
		);
		// Không còn dòng nào dùng được (dòng sót lại đã bị xoá cùng họ)
		assert.equal(rows.filter((r) => !r.revoked_at).length, 0);
		assert.ok(events.some((e) => e.eventType === 'refresh_token_stale'));
	});
}

test('làm mới bình thường: dòng mới và access token mang đúng version đã kiểm, không đọc lại version', async () => {
	reset();
	user.token_version = 3;
	const token = seed();
	log.length = 0;
	const r = await sessionTokenService.refreshAccessToken(token);
	const newRow = rows.find((x) => x.token === hash(r.refresh_token));
	assert.equal(newRow.tv, 3);
	assert.equal(jwt.decode(r.access_token).tv, 3);
	assert.equal(await accepted(r.access_token), true);
	assert.ok(
		!log.some((l) => /SELECT token_version FROM users/.test(l.text)),
		'refreshAccessToken không được đọc lại token_version qua currentTokenVersion',
	);
	// Làm mới tiếp vẫn được (version không đổi)
	const r2 = await sessionTokenService.refreshAccessToken(r.refresh_token);
	assert.ok(r2.access_token);
});

test('dòng cũ trước migration (tv NULL hoặc -1) bị từ chối, không tăng version, không ghi sự kiện', async () => {
	for (const tv of [null, -1]) {
		reset();
		const token = seed({ tv });
		await assert.rejects(
			sessionTokenService.refreshAccessToken(token),
			(e) => e.statusCode === 401,
		);
		assert.equal(rows.length, 0, 'xoá cả họ token');
		assert.equal(user.token_version, 0, 'không đăng xuất các phiên mới của người dùng');
		assert.equal(events.length, 0);
	}
});

test('dòng lệch version: thu hồi cả họ token, không tăng version', async () => {
	reset();
	const stale = seed({ tv: 0 });
	user.token_version = 1;
	const other = seed({ tv: 1 }); // phiên mới hợp lệ ở thiết bị khác
	await assert.rejects(sessionTokenService.refreshAccessToken(stale), (e) => e.statusCode === 401);
	assert.equal(user.token_version, 1);
	assert.equal(rows.length, 1);
	const r = await sessionTokenService.refreshAccessToken(other);
	assert.equal(await accepted(r.access_token), true);
});

test('làm mới phiên: tài khoản dùng được hết ngày hết hạn theo giờ VN, hôm sau bị từ chối', async (t) => {
	reset();
	t.after(() => (user.account_expires_at = null));
	const vnDay = (offset) =>
		new Date(
			`${new Date(Date.now() + 7 * 3600e3 + offset * 86400e3).toISOString().slice(0, 10)}T00:00:00Z`,
		);
	user.account_expires_at = vnDay(0);
	await sessionTokenService.refreshAccessToken(seed());
	user.account_expires_at = vnDay(-1);
	await assert.rejects(sessionTokenService.refreshAccessToken(seed()), /hết hạn sử dụng/);
});
