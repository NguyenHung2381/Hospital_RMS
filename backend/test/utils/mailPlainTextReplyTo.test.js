// Mọi thư có bản văn bản thuần (dựng từ HTML khi thư không tự viết) và Reply-To theo cấu hình
// SMTP_REPLY_TO — thư chỉ có HTML bị bộ lọc thư rác trừ điểm.
const test = require('node:test');
const assert = require('node:assert/strict');

process.env.LOG_LEVEL = 'silent';
const nodemailer = require('nodemailer');
// Không có DB ⇒ thư gửi thẳng qua SMTP (đường dự phòng của mailService.send)
require('../../src/modules/notifications/mailOutbox').add = async () => {
	throw new Error('test không có DB');
};
const systemSettingService = require('../../src/modules/settings/systemSettingService');
const { htmlToText } = require('../../src/modules/notifications/htmlToText');

const settings = { MAIL_ENABLED: 'true', SMTP_USER: 'main@gmail.com' };
systemSettingService.getValue = async (k) => settings[k];
systemSettingService.smtpConfig = async () => ({
	host: 'smtp.gmail.com',
	port: '587',
	secure: '',
	user: 'main@gmail.com',
	pass: 'p',
});
const mailService = require('../../src/modules/notifications/mailService');

let sent = [];
const realCreate = nodemailer.createTransport;
test.before(() => {
	nodemailer.createTransport = () => ({
		sendMail: async (msg) => {
			sent.push(msg);
		},
	});
});
test.after(() => {
	nodemailer.createTransport = realCreate;
});
test.beforeEach(() => {
	sent = [];
	delete settings.SMTP_REPLY_TO;
});

test('htmlToText: bỏ preheader ẩn, giữ đoạn văn, liên kết kèm địa chỉ, giải mã thực thể', () => {
	const html = `<div style="display:none;max-height:0;">Xem trước${'&#8199;&#847;'.repeat(3)}</div>
		<table><tr><td>
			<h2>Tiêu đề &amp; mục</h2>
			<p>Xin chào   Nguyễn Văn A,</p>
			<p style="white-space: pre-line;">Dòng 1
Dòng 2</p>
			<ul><li>Một</li><li>Hai</li></ul>
			<a href="https://x.vn/a?b=1&amp;c=2">Mở trang</a>
			<a href="https://x.vn/z">https://x.vn/z</a>
		</td></tr></table>`;
	assert.equal(
		htmlToText(html),
		'Tiêu đề & mục\n\nXin chào Nguyễn Văn A,\n\nDòng 1\nDòng 2\n\n- Một\n- Hai\n\nMở trang (https://x.vn/a?b=1&c=2) https://x.vn/z',
	);
	assert.equal(htmlToText(''), undefined);
});

test('mẫu thư thật (renderShell + mã xác thực) ra văn bản đọc được, không còn thẻ', () => {
	const html = mailService.renderRegistrationAmendedEmail({
		fullName: 'Nguyễn Văn A',
		courseName: 'Hồi sức & cấp cứu',
		seq: 2,
		fieldLabels: ['Email', 'Số điện thoại'],
		consentHash: 'f'.repeat(64),
		signedAt: new Date(Date.UTC(2026, 11, 5, 1, 5)),
	});
	const text = htmlToText(html);
	assert.doesNotMatch(text, /[<>]/);
	assert.match(text, /Xin chào Nguyễn Văn A,/);
	assert.match(text, /Bản đăng ký khóa Hồi sức & cấp cứu vừa được sửa lần 2/);
	assert.match(text, /Các mục đã sửa: Email, Số điện thoại\./);
	assert.match(text, new RegExp('f'.repeat(64)));
});

test('htmlToText: chuỗi dị dạng chạy tuyến tính, không sót thẻ (CodeQL)', () => {
	const t0 = Date.now();
	htmlToText('<!--'.repeat(200_000));
	htmlToText('<a href="x">'.repeat(50_000));
	htmlToText('<div style="display:none">'.repeat(50_000));
	assert.ok(Date.now() - t0 < 2000);
	// Thẻ lồng dị dạng: không còn mảnh thẻ nào trong văn bản ra
	assert.doesNotMatch(htmlToText('a<scr<script>alert(1)</script>ipt>b'), /<\s*script/i);
	assert.equal(htmlToText('x<!-- <script>y</script> -->z'), 'xz');
	assert.equal(htmlToText('1 < 2 <b>đậm</b>'), '1 < 2 đậm');
	assert.equal(htmlToText('<style>p{}</style><p>chữ</p>'), 'chữ');
	assert.equal(htmlToText('<div style="display:none"><div>ẩn</div></div>hiện'), 'hiện');
});

test('thư không có text: tự dựng từ HTML; thư có text: giữ nguyên', async () => {
	await mailService.send({ to: 'x@vn.vn', subject: 's', html: '<p>Xin chào</p><p>Bạn</p>' });
	await mailService.send({ to: 'x@vn.vn', subject: 's', html: '<p>a</p>', text: 'riêng' });
	assert.deepEqual(
		sent.map((m) => m.text),
		['Xin chào\n\nBạn', 'riêng'],
	);
	assert.equal(sent[0].replyTo, undefined);
});

test('có SMTP_REPLY_TO: đặt Reply-To và đổi câu "không trả lời" ở cả HTML lẫn văn bản', async () => {
	settings.SMTP_REPLY_TO = 'daotao@bv.vn';
	await mailService.send({
		to: 'x@vn.vn',
		subject: 's',
		html: mailService.renderNotificationEmail({ fullName: 'A', title: 'T', message: 'M' }),
	});
	const [m] = sent;
	assert.equal(m.replyTo, 'daotao@bv.vn');
	assert.doesNotMatch(m.html, /không trả lời/);
	assert.match(m.html, /bạn có thể trả lời thư này/);
	assert.match(m.text, /bạn có thể trả lời thư này/);
	assert.equal(m.headers['Auto-Submitted'], 'auto-generated');
});

test('thư gửi thử cũng có Reply-To theo cấu hình', async () => {
	settings.SMTP_REPLY_TO = 'daotao@bv.vn';
	await mailService.sendTest('x@vn.vn');
	assert.equal(sent[0].replyTo, 'daotao@bv.vn');
	assert.match(sent[0].text, /bạn có thể trả lời thư này/);
});

test('SMTP_REPLY_TO chỉ nhận một địa chỉ email trần', () => {
	assert.equal(systemSettingService.validateSetting('SMTP_REPLY_TO', 'daotao@bv.vn'), null);
	assert.ok(systemSettingService.validateSetting('SMTP_REPLY_TO', 'a@b.vn\r\nBcc: c@d.vn'));
	assert.ok(systemSettingService.validateSetting('SMTP_REPLY_TO', 'Tên <a@b.vn>'));
});
