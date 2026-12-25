// mailService.send: lưu thư vào bảng chờ rồi gửi từ đó; OTP gửi thẳng, không lưu.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.LOG_LEVEL = 'silent';
const nodemailer = require('nodemailer');
const settings = { MAIL_ENABLED: 'true', SMTP_USER: 'main@example.test' };
const systemSettingService = require('../../src/modules/settings/systemSettingService');
systemSettingService.getValue = async (k) => settings[k];
let host = 'smtp.example.test';
systemSettingService.smtpConfig = async () => ({ host });
const mailOutbox = require('../../src/modules/notifications/mailOutbox');
const queued = [];
mailOutbox.add = async (mail) => void queued.push(mail);
let ran;
mailOutbox.run = (deliver) =>
	(ran = (async () => {
		for (const m of queued.splice(0)) await deliver(m);
	})());
const sent = [];
nodemailer.createTransport = () => ({ sendMail: async (m) => sent.push(m.subject) });
const mailService = require('../../src/modules/notifications/mailService');

test('thư thường đi qua bảng chờ; tắt chức năng trong lúc chờ thì không gửi nữa', async () => {
	await mailService.send({ to: 'a@example.test', subject: 'S1', html: '', event: 'TOPIC_RESULT' });
	await ran;
	assert.deepEqual(sent.splice(0), ['S1']);

	queued.push({ to: 'a@example.test', subject: 'S2', html: '', event: 'TOPIC_RESULT' });
	settings.MAIL_EVENT_TOPIC_RESULT = 'false';
	await mailService.flushOutbox();
	assert.deepEqual(sent, []);
});

test('OTP gửi thẳng, không lưu nội dung', async () => {
	let added = 0;
	mailOutbox.add = async () => void added++;
	await mailService.send({ to: 'a@example.test', subject: 'OTP', html: '', immediate: true });
	assert.equal(added, 0);
	assert.deepEqual(sent.splice(0), ['OTP']);
});

test('email giả *.local không gửi (bị trả lại sẽ hại uy tín tài khoản Gmail)', async () => {
	await mailService.send({ to: 'hv01@trainee.local', subject: 'X', html: '', immediate: true });
	assert.deepEqual(sent, []);
});

test('gửi nền qua Gmail giãn cách 3 giây; OTP không phải chờ', async (t) => {
	t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
	host = 'smtp.gmail.com';
	const settle = () => new Promise((resolve) => setImmediate(resolve));
	queued.push(...['G1', 'G2'].map((subject) => ({ to: 'a@example.test', subject, html: '' })));
	const done = mailService.flushOutbox();
	await settle();
	assert.deepEqual(sent, ['G1']);
	await mailService.send({ to: 'a@example.test', subject: 'OTP', html: '', immediate: true });
	assert.deepEqual(sent, ['G1', 'OTP']);
	t.mock.timers.tick(3000);
	await done;
	assert.deepEqual(sent.splice(0), ['G1', 'OTP', 'G2']);
});
