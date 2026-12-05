// Thư mã của cổng đăng ký khóa đào tạo viết theo văn phong thư Trung tâm Đào tạo & CĐT: mã xác
// minh email (OTP) và xác nhận đã nhận đơn đăng ký (HTML + văn bản thuần + dữ liệu gom ở
// public/registrationReceivedMail.js).
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

install(async (text) =>
	/FROM training_programs/.test(text) ? [{ name: 'Đào tạo liên tục' }] : [],
);
const systemSettingService = require('../../src/modules/settings/systemSettingService');
systemSettingService.getValue = async (_key, fallback = null) => fallback;
const mailService = require('../../src/modules/notifications/mailService');
const sent = [];
mailService.send = async (m) => sent.push(m);
const mailQueue = require('../../src/modules/notifications/mailQueue');

const { renderRegistrationOtpEmail } = mailService;
const {
	renderRegistrationReceivedEmail,
	renderRegistrationReceivedText,
	fmtVnDateTime,
} = require('../../src/modules/notifications/registrationReceivedLetter');
const { subjectOf, DEFAULT_CONTACT } = require('../../src/modules/training/trainingCenter');
const { notifyReceived } = require('../../src/modules/public/registrationReceivedMail');

const info = {
	fullName: 'Nguyễn Văn <A>',
	code: 'DK2026ABC',
	courseName: 'Hồi sức cấp cứu cơ bản',
	programName: 'Đào tạo liên tục',
	coursePeriod: '11/01/2027 – 09/04/2027',
	audience: 'external',
	submittedAt: new Date(Date.UTC(2026, 11, 5, 1, 5)),
	documents: ['Ảnh chân dung', 'Bằng tốt nghiệp'],
	failedDocuments: [],
	consentHash: 'a'.repeat(64),
	signedAt: new Date(Date.UTC(2026, 11, 5, 1, 5)),
	contact: DEFAULT_CONTACT,
	trackUrl: 'https://rms.example/tra-cuu-don-dang-ky',
	privacyUrl: 'https://rms.example/chinh-sach-du-lieu-dang-ky',
	maxAmendments: 5,
};

test('tiêu đề theo mẫu Trung tâm: tiền tố + in hoa; giờ hiển thị theo giờ Việt Nam', () => {
	assert.equal(
		subjectOf('Mã xác minh email đăng ký khóa đào tạo'),
		'[TRUNG TÂM ĐÀO TẠO & CĐT - BVHNĐK NGHỆ AN] MÃ XÁC MINH EMAIL ĐĂNG KÝ KHÓA ĐÀO TẠO',
	);
	assert.equal(fmtVnDateTime(new Date(Date.UTC(2026, 11, 5, 17, 5))), '00:05 ngày 06/12/2026');
});

test('thư OTP: Kính gửi Anh/Chị, mã, thời hạn, liên hệ hỗ trợ', () => {
	const html = renderRegistrationOtpEmail({ code: '482913', ttlMin: 10, contact: DEFAULT_CONTACT });
	assert.match(html, /Kính gửi Anh\/Chị,/);
	assert.match(html, />482913</);
	assert.match(html, /hiệu lực trong <strong>10 phút<\/strong>/);
	assert.match(html, /Liên hệ hỗ trợ:<\/strong> Nguyễn Tố Mai/);
});

test('thư xác nhận (HTML): mã, tóm tắt đơn, các bước, theo dõi, ký điện tử, an toàn, chính sách', () => {
	const html = renderRegistrationReceivedEmail(info);
	// dòng xem trước ẩn ở đầu thư
	assert.match(html, /^<div style="display:none[^>]*>Mã đăng ký DK2026ABC – Trung tâm đã nhận đơn/);
	assert.match(html, /Kính gửi Anh\/Chị Nguyễn Văn &lt;A&gt;,/);
	assert.match(
		html,
		/đã tiếp nhận đơn đăng ký khóa đào tạo của Anh\/Chị lúc 08:05 ngày 05\/12\/2026/,
	);
	assert.match(html, />DK2026ABC</);
	for (const label of [
		'Khóa đào tạo',
		'Chương trình',
		'Thời gian khóa học (dự kiến)',
		'Đối tượng',
		'Thời điểm nộp',
		'Trạng thái',
		'Giấy tờ đã nhận',
	])
		assert.match(html, new RegExp(`>${label.replace(/[()]/g, '\\$&')}</td>`));
	assert.match(html, /Đã tiếp nhận – chờ xét duyệt/);
	assert.match(html, /<li>Ảnh chân dung<\/li><li>Bằng tốt nghiệp<\/li>/);
	assert.match(html, /2\. Các bước tiếp theo/);
	assert.match(html, /Thông báo trúng tuyển/);
	assert.match(html, /href="https:\/\/rms\.example\/tra-cuu-don-dang-ky"/);
	assert.match(html, /tối đa 5 lần/);
	assert.match(html, /4\. Xác nhận điện tử/);
	assert.match(html, /Lưu ý an toàn/);
	assert.match(html, /không bao giờ yêu cầu Anh\/Chị cung cấp mã xác minh \(OTP\)/);
	assert.match(html, /href="https:\/\/rms\.example\/chinh-sach-du-lieu-dang-ky"/);
	assert.doesNotMatch(html, /Cần Anh\/Chị nộp lại/);
	assert.doesNotMatch(html, /undefined|null/);
});

test('thư xác nhận: giấy tờ lưu lỗi ⇒ khối "Cần Anh/Chị nộp lại"; không ký ⇒ bỏ mục 4', () => {
	const html = renderRegistrationReceivedEmail({
		...info,
		documents: [],
		failedDocuments: ['Bằng tốt nghiệp'],
		consentHash: null,
	});
	assert.match(html, /Cần Anh\/Chị nộp lại:<\/strong> hệ thống chưa lưu được Bằng tốt nghiệp/);
	assert.match(html, /Giấy tờ đã nhận<\/td><td[^>]*>Không có/);
	assert.doesNotMatch(html, /Xác nhận điện tử/);
});

test('bản văn bản thuần: cùng nội dung, không có thẻ HTML', () => {
	const text = renderRegistrationReceivedText({
		...info,
		fullName: 'Nguyễn Văn A',
		failedDocuments: ['Giấy khám sức khỏe'],
	});
	assert.doesNotMatch(text, /<[a-z]/i);
	assert.match(text, /MÃ ĐĂNG KÝ: DK2026ABC/);
	assert.match(text, /- Khóa đào tạo: Hồi sức cấp cứu cơ bản/);
	assert.match(text, /- Giấy tờ đã nhận: Ảnh chân dung; Bằng tốt nghiệp/);
	assert.match(text, /CẦN ANH\/CHỊ NỘP LẠI: hệ thống chưa lưu được Giấy khám sức khỏe/);
	assert.match(text, /https:\/\/rms\.example\/tra-cuu-don-dang-ky/);
	assert.match(text, /LƯU Ý AN TOÀN/);
	assert.match(text, /Liên hệ hỗ trợ: Nguyễn Tố Mai/);
});

test('notifyReceived: gửi HTML + văn bản thuần; giấy tờ lỗi không tính là đã nhận; không email thì không gửi', async () => {
	sent.length = 0;
	notifyReceived(null, { code: 'X', course: {} });
	notifyReceived('a@example.com', {
		fullName: 'Trần B',
		code: 'DK01',
		course: {
			name: 'Khóa K',
			start_date: new Date(Date.UTC(2027, 0, 11)),
			end_date: new Date(Date.UTC(2027, 3, 9)),
		},
		programId: 'CT01',
		source: 'internal',
		kinds: ['national_id', 'degree'],
		failed: [{ kind: 'degree', label: 'Bằng cấp' }],
		consentHash: null,
	});
	await mailQueue.drain();
	assert.equal(sent.length, 1);
	const m = sent[0];
	assert.equal(m.to, 'a@example.com');
	assert.equal(m.event, 'COURSE_ENROLLMENT');
	assert.match(
		m.subject,
		/^\[TRUNG TÂM ĐÀO TẠO & CĐT - BVHNĐK NGHỆ AN\] XÁC NHẬN ĐÃ NHẬN ĐƠN ĐĂNG KÝ – MÃ DK01$/,
	);
	assert.match(m.html, /Đào tạo liên tục/);
	assert.match(m.html, /11\/01\/2027 – 09\/04\/2027/);
	assert.match(m.html, /Nhân viên Bệnh viện \(nội viện\)/);
	assert.match(m.html, /hệ thống chưa lưu được Bằng cấp/);
	assert.match(m.text, /Giấy tờ đã nhận: (?!.*Bằng cấp)/);
	assert.equal(m.attachments[0].cid, 'rms-logo');
});
