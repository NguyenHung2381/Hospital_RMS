// mailService.send: lưu thư vào bảng chờ rồi gửi từ đó; OTP gửi thẳng, không lưu.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.LOG_LEVEL = 'silent';
const nodemailer = require('nodemailer');
const settings = { MAIL_ENABLED: 'true', SMTP_USER: 'main@example.test' };
const systemSettingService = require('../../src/modules/settings/systemSettingService');
systemSettingService.getValue = async (k) => settings[k];
systemSettingService.smtpConfig = async () => ({ host: 'smtp.example.test' });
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
