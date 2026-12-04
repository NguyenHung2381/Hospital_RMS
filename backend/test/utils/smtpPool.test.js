const test = require('node:test');
const assert = require('node:assert/strict');

process.env.LOG_LEVEL = 'silent';
// Redis của bộ test trỏ cổng 1 (package.json) ⇒ smtpPool chạy bằng bộ nhớ dự phòng
const smtpPool = require('../../src/modules/notifications/smtpPool');
const { TASK_KEYS } = require('../../src/modules/notifications/mailTasks');
const { EVENT_DEFAULTS } = require('../../src/modules/notifications/mailService');

const acc = (user, tasks = [], dailyLimit = null) => ({ user, pass: 'p', tasks, dailyLimit });
const A = acc('a@gmail.com');
const B = acc('b@gmail.com');
const C = acc('c@gmail.com');

const smtpErr = (responseCode, response, code = 'EENVELOPE') =>
	Object.assign(new Error(response), { responseCode, response, code });
const users = (list) => list.map((a) => a.user);

test.beforeEach(() => {
	smtpPool._memory.clear();
	smtpPool._resetCursor();
});

test('mailTasks: đủ mọi chức năng gửi email + OTP + NOTIFICATION', () => {
	for (const k of [...Object.keys(EVENT_DEFAULTS), 'OTP', 'NOTIFICATION'])
		assert.ok(TASK_KEYS.includes(k), `thiếu việc ${k} trong mailTasks.TASKS`);
});

test('buildAccounts: tài khoản ở bảng trước, tài khoản SMTP_USER sau (làm việc chung), bỏ trùng', () => {
	const list = smtpPool.buildAccounts({ user: 'A@gmail.com', pass: 'main' }, [
		acc('a@gmail.com', ['OTP']),
		B,
	]);
	assert.deepEqual(users(list), ['a@gmail.com', 'b@gmail.com']);
	assert.deepEqual(list[0].tasks, ['OTP']); // bản ở bảng thắng
	assert.deepEqual(
		smtpPool.buildAccounts({ user: 'm@gmail.com', pass: 'x' }, [B]).map((a) => [a.user, a.tasks]),
		[
			['b@gmail.com', []],
			['m@gmail.com', []],
		],
	);
	// Chưa có mật khẩu chính (vd vừa đổi host) ⇒ chỉ dùng tài khoản ở bảng
	assert.deepEqual(users(smtpPool.buildAccounts({ user: 'x@gmail.com' }, [B])), [B.user]);
});

test('classify: phân loại lỗi Gmail', () => {
	const cases = [
		[smtpErr(550, '550 5.4.5 Daily user sending limit exceeded.'), 'quota'],
		[smtpErr(535, '535-5.7.8 Username and Password not accepted', 'EAUTH'), 'auth'],
		[smtpErr(421, '421 4.7.0 Try again later', 'EPROTOCOL'), 'throttled'],
		[
			smtpErr(550, '550 5.1.1 The email account that you tried to reach does not exist'),
			'recipient',
		],
		[Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }), 'network'],
	];
	for (const [err, kind] of cases) assert.equal(smtpPool.classify(err), kind);
});

test('xoay vòng: mỗi lần gửi bắt đầu từ tài khoản kế tiếp', async () => {
	const used = [];
	for (let i = 0; i < 4; i++) await smtpPool.deliver([A, B, C], 1, async (a) => used.push(a.user));
	assert.deepEqual(used, [A.user, B.user, C.user, A.user]);
});

test('tài khoản hết hạn mức Gmail ⇒ gửi lại ngay bằng tài khoản khác, nghỉ ở các lần sau', async () => {
	const used = [];
	const sendWith = async (a) => {
		used.push(a.user);
		if (a.user === A.user) throw smtpErr(550, '550 5.4.5 Daily user sending limit exceeded.');
	};
	const r = await smtpPool.deliver([A, B], 1, sendWith);
	assert.equal(r.account, B.user);
	assert.deepEqual(used, [A.user, B.user]);
	used.length = 0;
	await smtpPool.deliver([A, B], 1, sendWith);
	await smtpPool.deliver([A, B], 1, sendWith); // lượt này lẽ ra bắt đầu từ A — A đang nghỉ
	assert.deepEqual(used, [B.user, B.user]);
	assert.equal((await smtpPool.statusOf(A)).resting.kind, 'quota');
	await smtpPool.clearRest(A.user);
	assert.equal((await smtpPool.statusOf(A)).resting, null);
});

test('hạn mức riêng từng tài khoản; hết cả bể ⇒ lỗi EPOOLEXHAUSTED', async () => {
	const a = acc('a@gmail.com', [], 1);
	const b = acc('b@gmail.com', [], 2);
	const used = [];
	const sendWith = async (x) => used.push(x.user);
	for (let i = 0; i < 3; i++) await smtpPool.deliver([a, b], 1, sendWith);
	assert.deepEqual(used.sort(), [a.user, b.user, b.user]);
	await assert.rejects(smtpPool.deliver([a, b], 1, sendWith), { code: 'EPOOLEXHAUSTED' });
	assert.deepEqual(await smtpPool.statusOf(b), { sent_24h: 2, daily_limit: 2, resting: null });
	assert.equal(
		(await smtpPool.statusOf(acc('z@gmail.com'))).daily_limit,
		smtpPool.DEFAULT_DAILY_LIMIT,
	);
});

test('tài khoản chính qua dịch vụ khác Gmail (Mailjet) không bị trần 400; qua Gmail thì có', async () => {
	const [mj] = smtpPool.buildAccounts({ user: 'apikey', pass: 'x', host: 'in-v3.mailjet.com' });
	assert.equal(mj.host, 'in-v3.mailjet.com');
	const used = [];
	await smtpPool.deliver([mj], smtpPool.DEFAULT_DAILY_LIMIT + 1, async (x) => used.push(x.user));
	assert.deepEqual(used, ['apikey']);
	assert.equal((await smtpPool.statusOf(mj)).daily_limit, null);
	const [gm] = smtpPool.buildAccounts({ user: 'm@gmail.com', pass: 'x', host: 'smtp.gmail.com' });
	assert.equal((await smtpPool.statusOf(gm)).daily_limit, smtpPool.DEFAULT_DAILY_LIMIT);
	// Tài khoản ở bảng (không phải tài khoản chính) vẫn mặc định 400 dù máy chủ riêng
	assert.equal(
		(await smtpPool.statusOf({ user: 'o@outlook.com', host: 'smtp.office365.com' })).daily_limit,
		smtpPool.DEFAULT_DAILY_LIMIT,
	);
});

test('lần gửi lỗi không tiêu hạn mức', async () => {
	const a = acc('a@gmail.com', [], 1);
	let fail = true;
	const sendWith = async () => {
		if (fail) throw new Error('lỗi lạ');
	};
	await assert.rejects(smtpPool.deliver([a], 1, sendWith), /lỗi lạ/);
	fail = false;
	await smtpPool.deliver([a], 1, sendWith); // vẫn còn 1 suất
});

test('địa chỉ nhận sai / mất mạng ⇒ dừng ngay, không thử tài khoản khác', async () => {
	for (const err of [
		smtpErr(550, '550 5.1.1 does not exist'),
		Object.assign(new Error('x'), { code: 'ECONNECTION' }),
	]) {
		smtpPool._resetCursor();
		const used = [];
		await assert.rejects(
			smtpPool.deliver([A, B], 1, async (a) => {
				used.push(a.user);
				throw err;
			}),
		);
		assert.deepEqual(used, [A.user]);
	}
});

test('countRecipients: đếm địa chỉ phân cách dấu phẩy hoặc mảng', () => {
	assert.equal(smtpPool.countRecipients('a@x.vn'), 1);
	assert.equal(smtpPool.countRecipients('a@x.vn, b@x.vn'), 2);
	assert.equal(smtpPool.countRecipients(['a@x.vn', 'b@x.vn', 'c@x.vn']), 3);
});

// ── Phân công tài khoản theo việc ──
test('resolveRoute: việc được giao dùng tài khoản riêng; việc khác không đụng tới tài khoản đó', () => {
	const otp = acc('otp@gmail.com', ['OTP']);
	const bc1 = acc('bc1@gmail.com', ['BROADCAST']);
	const bc2 = acc('bc2@gmail.com', ['BROADCAST', 'SEMINAR_BADGE']);
	const gen = acc('gen@gmail.com');
	const all = [otp, bc1, bc2, gen];
	const r1 = smtpPool.resolveRoute(all, 'OTP');
	assert.deepEqual(users(r1.primary), [otp.user]);
	assert.deepEqual(users(r1.fallback), [gen.user]); // dự phòng = nhóm việc chung
	assert.deepEqual(users(smtpPool.resolveRoute(all, 'BROADCAST').primary), [bc1.user, bc2.user]);
	assert.deepEqual(users(smtpPool.resolveRoute(all, 'SEMINAR_BADGE').primary), [bc2.user]);
	for (const key of ['COURSE_ENROLLMENT', undefined, 'KHONG_CO']) {
		const r = smtpPool.resolveRoute(all, key);
		assert.deepEqual(users(r.primary), [gen.user]);
		assert.deepEqual(r.fallback, []);
	}
});

test('resolveRoute: tick "Các việc chưa giao riêng" ⇒ vào nhóm việc chung; không ai làm việc chung ⇒ cả bể', () => {
	const otp = acc('otp@gmail.com', ['OTP', 'DEFAULT']);
	const bc = acc('bc@gmail.com', ['BROADCAST']);
	assert.deepEqual(users(smtpPool.resolveRoute([otp, bc], 'COURSE_ENROLLMENT').primary), [
		otp.user,
	]);
	assert.deepEqual(users(smtpPool.resolveRoute([otp, bc], 'BROADCAST').fallback), [otp.user]);
	const only = [acc('x@gmail.com', ['OTP']), acc('y@gmail.com', ['BROADCAST'])];
	assert.deepEqual(users(smtpPool.resolveRoute(only, undefined).primary), [
		'x@gmail.com',
		'y@gmail.com',
	]);
});

test('deliverFor: tài khoản được giao hết hạn mức ⇒ chuyển sang nhóm việc chung; lỗi địa chỉ nhận thì không', async () => {
	const otp = acc('otp@gmail.com', ['OTP']);
	const gen = acc('gen@gmail.com');
	const used = [];
	const r = await smtpPool.deliverFor([otp, gen], 'OTP', 1, async (a) => {
		used.push(a.user);
		if (a === otp) throw smtpErr(550, '550 5.4.5 Daily user sending limit exceeded.');
	});
	assert.equal(r.account, gen.user);
	assert.deepEqual(used, [otp.user, gen.user]);

	smtpPool._memory.clear();
	used.length = 0;
	await assert.rejects(
		smtpPool.deliverFor([otp, gen], 'OTP', 1, async (a) => {
			used.push(a.user);
			throw smtpErr(550, '550 5.1.1 does not exist');
		}),
	);
	assert.deepEqual(used, [otp.user]);
});
