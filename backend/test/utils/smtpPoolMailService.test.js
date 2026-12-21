const test = require('node:test');
const assert = require('node:assert/strict');

process.env.LOG_LEVEL = 'silent';
const nodemailer = require('nodemailer');
// Không có DB ⇒ thư gửi thẳng qua SMTP (đường dự phòng của mailService.send)
require('../../src/modules/notifications/mailOutbox').add = async () => {
	throw new Error('test không có DB');
};
const systemSettingService = require('../../src/modules/settings/systemSettingService');
const mailAccountService = require('../../src/modules/notifications/mailAccountService');
const smtpPool = require('../../src/modules/notifications/smtpPool');

const settings = {
	MAIL_ENABLED: 'true',
	MAIL_MULTI_ACCOUNT: 'true',
	SMTP_FROM_NAME: 'RMS',
	SMTP_USER: 'main@gmail.com',
};
systemSettingService.getValue = async (k) => settings[k];
systemSettingService.smtpConfig = async () => ({
	host: '',
	port: '587',
	secure: '',
	user: 'main@gmail.com',
	pass: 'pmain',
});
// Bảng mail_accounts giả
let rows = [];
mailAccountService.loadActive = async () => rows.filter((r) => r.isActive);
mailAccountService.loadOne = async (id) => rows.find((r) => r.id === id) ?? null;
const mailService = require('../../src/modules/notifications/mailService');

let sent = [];
let failFor = new Set();
const realCreate = nodemailer.createTransport;
test.before(() => {
	nodemailer.createTransport = (opts) => ({
		sendMail: async (msg) => {
			if (failFor.has(opts.auth?.user))
				throw Object.assign(new Error('535 bad'), { code: 'EAUTH', responseCode: 535 });
			sent.push({
				host: opts.host,
				port: opts.port,
				secure: opts.secure,
				auth: opts.auth?.user,
				from: msg.from,
				subject: msg.subject,
				text: msg.text,
				headers: msg.headers,
			});
		},
	});
});
test.after(() => {
	nodemailer.createTransport = realCreate;
});
test.beforeEach(() => {
	sent = [];
	failFor = new Set();
	smtpPool._memory.clear();
	smtpPool._resetCursor();
	rows = [{ id: 1, user: 'b@gmail.com', pass: 'pb', tasks: [], dailyLimit: null, isActive: true }];
});

const auths = () => sent.map((m) => m.auth);

test('có tài khoản gửi: From là tài khoản đăng nhập, host mặc định Gmail, xoay vòng cùng SMTP_USER', async () => {
	await mailService.send({ to: 'x@vn.vn', subject: 's1', html: '' });
	await mailService.send({ to: 'x@vn.vn', subject: 's2', html: '' });
	assert.deepEqual(
		sent.map((m) => [m.auth, m.from, m.host]),
		[
			['b@gmail.com', '"RMS" <b@gmail.com>', 'smtp.gmail.com'],
			['main@gmail.com', '"RMS" <main@gmail.com>', ''],
		],
	);
});

test('mọi thư: header thư tự động (RFC 3834 + Outlook) và bản văn bản thuần nếu có', async () => {
	await mailService.send({ to: 'x@vn.vn', subject: 's', html: '<p>a</p>', text: 'a' });
	assert.equal(sent[0].headers['Auto-Submitted'], 'auto-generated');
	assert.equal(sent[0].headers['X-Auto-Response-Suppress'], 'All');
	assert.equal(sent[0].text, 'a');
});

test('tài khoản sai app password ⇒ email vẫn đi bằng tài khoản còn lại', async () => {
	failFor.add('b@gmail.com');
	await mailService.send({ to: 'x@vn.vn', subject: 's', html: '' });
	assert.deepEqual(auths(), ['main@gmail.com']);
});

test('giao việc: OTP đi qua tài khoản được giao, việc khác không dùng tài khoản đó', async () => {
	rows[0].tasks = ['OTP'];
	await mailService.send({ to: 'x@vn.vn', subject: 'otp', html: '', route: 'OTP' });
	await mailService.send({ to: 'x@vn.vn', subject: 'tb', html: '', event: 'COURSE_ENROLLMENT' });
	await mailService.send({ to: 'x@vn.vn', subject: 'tb2', html: '' });
	assert.deepEqual(
		sent.map((m) => [m.subject, m.auth]),
		[
			['otp', 'b@gmail.com'],
			['tb', 'main@gmail.com'],
			['tb2', 'main@gmail.com'],
		],
	);
});

test('tài khoản tạm ngưng không được dùng; không còn tài khoản nào ⇒ gửi một tài khoản như cũ', async () => {
	rows[0].isActive = false;
	await mailService.send({ to: 'x@vn.vn', subject: 's', html: '' });
	await mailService.send({ to: 'x@vn.vn', subject: 's', html: '' });
	assert.deepEqual(auths(), ['main@gmail.com', 'main@gmail.com']);
});

test('gửi thử chung dùng SMTP_USER; gửi thử từng tài khoản dùng đúng tài khoản đó (kể cả đang tạm ngưng)', async () => {
	await mailService.sendTest('x@vn.vn');
	rows[0].isActive = false;
	await mailService.sendTestVia(1, 'x@vn.vn');
	assert.deepEqual(auths(), ['main@gmail.com', 'b@gmail.com']);
	failFor.add('b@gmail.com');
	await assert.rejects(mailService.sendTestVia(1, 'x@vn.vn'), { code: 'EAUTH' });
	await assert.rejects(mailService.sendTestVia(99, 'x@vn.vn'), { status: 404 });
});

test('máy chủ chính không phải Gmail (Mailjet): tài khoản ở bảng vẫn gửi qua Gmail / máy chủ riêng, From tài khoản chính theo SMTP_FROM_EMAIL', async () => {
	const realCfg = systemSettingService.smtpConfig;
	systemSettingService.smtpConfig = async () => ({
		host: 'in-v3.mailjet.com',
		port: '587',
		secure: '',
		user: 'f820db2f66148f6fb291e2fa55ae2f36',
		pass: 'secret',
	});
	settings.SMTP_FROM_EMAIL = 'no-reply@bv.vn';
	settings.SMTP_USER = 'f820db2f66148f6fb291e2fa55ae2f36';
	rows.push({
		id: 2,
		user: 'c@outlook.com',
		pass: 'pc',
		tasks: [],
		dailyLimit: null,
		isActive: true,
		host: 'smtp.office365.com',
		port: null,
		secure: 'ssl',
	});
	try {
		for (let i = 0; i < 3; i++)
			await mailService.send({ to: 'x@vn.vn', subject: `s${i}`, html: '' });
		assert.deepEqual(
			sent.map((m) => [m.auth, m.host, m.port, m.secure, m.from]),
			[
				['b@gmail.com', 'smtp.gmail.com', 587, false, '"RMS" <b@gmail.com>'],
				['c@outlook.com', 'smtp.office365.com', 465, true, '"RMS" <c@outlook.com>'],
				[
					'f820db2f66148f6fb291e2fa55ae2f36',
					'in-v3.mailjet.com',
					587,
					false,
					'"RMS" <no-reply@bv.vn>',
				],
			],
		);
	} finally {
		systemSettingService.smtpConfig = realCfg;
		delete settings.SMTP_FROM_EMAIL;
		settings.SMTP_USER = 'main@gmail.com';
	}
});

test('công tắc "Gửi bằng nhiều tài khoản" tắt ⇒ bỏ qua bảng tài khoản, gửi một tài khoản như cũ', async () => {
	settings.MAIL_MULTI_ACCOUNT = 'false';
	rows[0].tasks = ['OTP'];
	try {
		await mailService.send({ to: 'x@vn.vn', subject: 'otp', html: '', route: 'OTP' });
		await mailService.send({ to: 'x@vn.vn', subject: 's', html: '' });
		assert.deepEqual(auths(), ['main@gmail.com', 'main@gmail.com']);
		// Gửi thử từng tài khoản vẫn được (kiểm trước khi bật)
		await mailService.sendTestVia(1, 'x@vn.vn');
		assert.equal(sent.at(-1).auth, 'b@gmail.com');
	} finally {
		settings.MAIL_MULTI_ACCOUNT = 'true';
	}
});
