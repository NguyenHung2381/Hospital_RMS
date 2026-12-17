// Thông báo trong ứng dụng + email kèm theo (notificationService):
//  - DB chưa chạy migration 2027-02-28_thong_bao_thoi_chep_noi_dung (production) còn
//    notifications.title NOT NULL ⇒ câu INSERT phải ghi cả title / message (lỗi QA 2026-12-08:
//    mọi thông báo lỗi "null value in column title", gửi thông báo thủ công trả 500).
//  - Email có nút "Mở trong hệ thống" tới trang của đối tượng (đề tài, hồ sơ trình ký…).
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');
const db = require('../../src/config/db');

const USERS = [
	{
		id: 'U1',
		is_active: true,
		email: 'u1@example.test',
		full_name: 'Người <Một>',
		role_id: 'R_STAFF',
	},
	{ id: 'U2', is_active: true, email: 'u2@example.test', full_name: 'Học viên', role_id: 'R_HV' },
	{ id: 'U3', is_active: true, email: 'u3@example.test', full_name: 'Phòng ĐT', role_id: 'R_DT' },
];

const log = install(async (text, inputs) => {
	if (/FROM users/.test(text)) {
		const ids = inputs.user_ids
			? JSON.parse(inputs.user_ids)
			: Object.keys(inputs)
					.filter((k) => k !== 'active')
					.map((k) => inputs[k]);
		return USERS.filter((u) => ids.includes(u.id));
	}
	return [];
});
db.nextSequenceValues = async (_pool, _name, n) => Array.from({ length: n }, (_, i) => i + 1);

const mailService = require('../../src/modules/notifications/mailService');
const { htmlToText } = require('../../src/modules/notifications/htmlToText');
const sent = [];
mailService.isEnabled = async () => true;
mailService.send = async (m) => {
	sent.push(m);
};
const mailQueue = require('../../src/modules/notifications/mailQueue');
// Vai trò / quyền của người nhận — đường dẫn khóa học, thực hành tuỳ từng người
require('../../src/modules/access/roleCodes').roleIdOf = async (code) =>
	code === 'trainee' ? 'R_HV' : null;
require('../../src/permissions/permissionCache').load = async (roleId) => ({
	keys: new Set(roleId === 'R_DT' ? ['courses:read'] : []),
	scopes: new Map(),
});
const notificationService = require('../../src/modules/notifications/notificationService');

process.env.APP_URL = 'https://rms.example.test/';

test('INSERT notifications ghi cả title / message (DB chưa bỏ NOT NULL vẫn chạy)', async () => {
	const from = log.length;
	const r = await notificationService.sendBroadcast({
		type: 'system',
		title: 'Bảo trì hệ thống',
		message: 'Tối nay 22h',
		targetType: 'users',
		targetIds: ['U1'],
	});
	assert.equal(r.sent, 1);
	const insert = log.slice(from).find((l) => /INSERT INTO notifications\s*\(/.test(l.text));
	assert.ok(insert);
	assert.match(insert.text, /\(id, user_id, type, title, message, ref_id, ref_type, batch_id\)/);
	assert.match(insert.text, /\(@i0, @u0, @type, @title, @message, @ref_id, @ref_type, @batch_id\)/);
	assert.equal(insert.inputs.title, 'Bảo trì hệ thống');
	assert.equal(insert.inputs.message, 'Tối nay 22h');
	await mailQueue.drain();
});

test('notificationUrl: đề tài / hồ sơ trình ký / khóa học mở thẳng trang; loại khác về trang chủ', () => {
	const url = notificationService.notificationUrl;
	assert.equal(url('topic', 'DT0001'), 'https://rms.example.test/user/my-topics/DT0001');
	assert.equal(url('sign_request', 42), 'https://rms.example.test/user/trinh-ky/42');
	assert.equal(url('topic', 'a/b?c'), 'https://rms.example.test/user/my-topics/a%2Fb%3Fc');
	assert.equal(url('topic', null), 'https://rms.example.test/');
	assert.equal(url('course', 'KH1'), 'https://rms.example.test/user/khoa-hoc/KH1');
	assert.equal(
		url('course', 'KH1', { trainee: true }),
		'https://rms.example.test/hoc-vien/khoa-hoc/KH1',
	);
	assert.equal(url('practice_record', 'HS1'), 'https://rms.example.test/');
	assert.equal(url('leave_request', 'LR1'), 'https://rms.example.test/');
	assert.equal(url(null, null), 'https://rms.example.test/');
	// Tên thuộc tính có sẵn của object không được coi là loại thông báo
	assert.equal(url('toString', 'X'), 'https://rms.example.test/');
	assert.equal(url('constructor', 'X'), 'https://rms.example.test/');
});

test('email thông báo có nút "Mở trong hệ thống" (HTML đã escape, bản văn bản có địa chỉ)', async () => {
	sent.length = 0;
	await notificationService.pushWithEmail(
		'topic_supplement_requested',
		'Đề tài của bạn cần bổ sung thông tin: "A & B"',
		['U1'],
		{ message: 'Bổ sung <dự toán>', refId: 'DT0001', refType: 'topic', mailEvent: 'TOPIC_RESULT' },
	);
	await mailQueue.drain();
	assert.equal(sent.length, 1);
	const { html } = sent[0];
	assert.match(
		html,
		/<a href="https:\/\/rms\.example\.test\/user\/my-topics\/DT0001"[^>]*>Mở trong hệ thống<\/a>/,
	);
	assert.match(html, /cần bổ sung thông tin: &quot;A &amp; B&quot;/);
	assert.match(html, /Bổ sung &lt;dự toán&gt;/);
	assert.match(html, /Người &lt;Một&gt;/);
	assert.match(
		htmlToText(html),
		/Mở trong hệ thống \(https:\/\/rms\.example\.test\/user\/my-topics\/DT0001\)/,
	);
});

test('renderNotificationEmail không có url ⇒ không có nút (thư thử cấu hình)', () => {
	const html = mailService.renderNotificationEmail({ fullName: null, title: 'T', message: 'M' });
	assert.doesNotMatch(html, /Mở trong hệ thống/);
});

test('email khóa học / thực hành: đường dẫn theo cổng và quyền của từng người nhận', async () => {
	sent.length = 0;
	const ids = ['U1', 'U2', 'U3'];
	await notificationService.pushWithEmail('course_update', 'Khóa học thay đổi', ids, {
		refId: 'KH1',
		refType: 'course',
	});
	await notificationService.pushWithEmail('practice_switch', 'Sắp chuyển khoa', ids, {
		refId: 'HS9',
		refType: 'practice_record',
	});
	await mailQueue.drain();
	const linkOf = (to, subject) => {
		const m = sent.find((x) => x.to === to && x.subject === subject);
		return m.html.match(/<a href="([^"]+)"[^>]*>Mở trong hệ thống/)[1];
	};
	const base = 'https://rms.example.test';
	assert.equal(linkOf('u1@example.test', 'Khóa học thay đổi'), `${base}/user/khoa-hoc/KH1`);
	assert.equal(linkOf('u2@example.test', 'Khóa học thay đổi'), `${base}/hoc-vien/khoa-hoc/KH1`);
	assert.equal(linkOf('u3@example.test', 'Sắp chuyển khoa'), `${base}/admin/practice-records/HS9`);
	// Không có quyền xem khóa học ⇒ không mở được trang quản lý, về trang chủ
	assert.equal(linkOf('u1@example.test', 'Sắp chuyển khoa'), `${base}/`);
	assert.equal(linkOf('u2@example.test', 'Sắp chuyển khoa'), `${base}/`);
});
