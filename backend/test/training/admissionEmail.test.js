// Thư "Thông báo trúng tuyển khóa đào tạo" (training/courses/admissionEmail.js) gửi học viên khi
// đăng ký được duyệt — nội dung theo mẫu Word của Trung tâm Đào tạo & CĐT.
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let row = null;
let rows = [];
let failLoad = false;
const settings = {};
const log = install(async (text) => {
	if (/FROM course_enrollments e/.test(text) && /class_sessions cs/.test(text)) {
		if (failLoad) throw new Error('db down');
		if (/e\.id = @id/.test(text)) return row ? [row] : [];
		return rows;
	}
	return [];
});
const systemSettingService = require('../../src/modules/settings/systemSettingService');
systemSettingService.getValue = async (key, fallback = null) => settings[key] ?? fallback;
const sent = [];
const mailService = require('../../src/modules/notifications/mailService');
mailService.send = async (m) => sent.push(m);
const mailQueue = require('../../src/modules/notifications/mailQueue');

const {
	composeAdmissionEmail,
	sendAdmissionEmails,
	buildAdmission,
	renderAdmissionEmail,
	subjectOf,
	DEFAULT_ADDRESS,
	DEFAULT_CONTACT,
} = require('../../src/modules/training/courses/admissionEmail');

const base = {
	full_name: 'Nguyễn Văn A',
	email: 'a@example.com',
	staff_user_id: null,
	course_name: 'Hồi sức cấp cứu cơ bản',
	start_date: new Date(Date.UTC(2027, 2, 2)),
	end_date: new Date(Date.UTC(2027, 4, 28)),
	location: 'Hội trường B',
	zalo_group_url: 'https://zalo.me/g/abc123',
	base_amount: '3500000',
	discount_amount: '500000',
	session_date: new Date(Date.UTC(2027, 2, 3)),
	start_time: '07:30',
	room: 'Phòng 301',
};

test('điền đủ mẫu từ buổi học đầu tiên, học phí còn phải nộp và nhóm Zalo của lớp', () => {
	const d = buildAdmission(base);
	assert.equal(d.openWhen, '07:30, ngày 03/03/2027');
	assert.equal(d.period, '02/03 – 28/05/2027');
	assert.equal(d.place, `Phòng 301, ${DEFAULT_ADDRESS}`);
	assert.equal(d.fee, (3000000).toLocaleString('vi-VN'));
	assert.equal(d.feeDue, '03/03/2027');
	assert.equal(d.contact, DEFAULT_CONTACT);
	assert.equal(
		subjectOf(d),
		'Thông báo trúng tuyển khóa đào tạo Hồi sức cấp cứu cơ bản – TT Đào tạo & CĐT, BVHNĐK Nghệ An',
	);

	const html = renderAdmissionEmail(d);
	assert.match(html, /Kính gửi Anh\/Chị Nguyễn Văn A,/);
	assert.match(html, /trúng tuyển khóa đào tạo <strong>Hồi sức cấp cứu cơ bản<\/strong>/);
	assert.match(html, /07:30, ngày 03\/03\/2027 \(Thời gian học: 02\/03 – 28\/05\/2027\)\./);
	assert.match(html, /href="https:\/\/zalo\.me\/g\/abc123"/);
	assert.match(html, /Học phí \(3\.000\.000 VNĐ\):<\/strong> Hoàn thành trước ngày 03\/03\/2027/);
	assert.match(html, /Học viên ngoại viện:/);
	assert.doesNotMatch(html, /Học viên nội viện:/);
	assert.match(html, /Liên hệ hỗ trợ:<\/strong> Nguyễn Tố Mai/);
	assert.match(html, /Trân trọng!/);
	assert.match(html, /nhận được thư này vì đã đăng ký khóa đào tạo/);
});

test('nội viện: dòng ký hợp đồng học tập thay cho ảnh 3x4', () => {
	const html = renderAdmissionEmail(buildAdmission({ ...base, staff_user_id: 'NV01' }));
	assert.match(html, /Học viên nội viện: Ký <strong>Hợp đồng học tập<\/strong> trực tiếp\./);
	assert.doesNotMatch(html, /ảnh 3x4/);
});

test('tài khoản ngoại viện (tên đăng nhập = CCCD): chỉ in 4 số cuối, có mật khẩu mặc định', () => {
	const d = buildAdmission({
		...base,
		national_id: '038090001234',
		account_username: '038090001234',
		account_active: true,
		default_password: true,
	});
	const html = renderAdmissionEmail(d);
	assert.match(html, /3\. Tài khoản đăng nhập hệ thống:/);
	assert.match(html, /href="http[^"]*\/login"/);
	assert.match(
		html,
		/Số CCCD của Anh\/Chị \(số đã khai khi đăng ký, kết thúc bằng <strong>1234<\/strong>\)/,
	);
	assert.doesNotMatch(html, /038090001234/);
	assert.match(
		html,
		/Mật khẩu:<\/strong> <strong>CDT@2026<\/strong> — hệ thống sẽ yêu cầu đổi mật khẩu/,
	);
});

test('tài khoản đã đổi mật khẩu / tên đăng nhập cũ: in tên đăng nhập, không in mật khẩu', () => {
	const html = renderAdmissionEmail(
		buildAdmission({
			...base,
			national_id: '038090001234',
			account_username: 'NVA_0001',
			account_active: true,
			default_password: false,
		}),
	);
	assert.match(html, /Tên đăng nhập:<\/strong> NVA_0001\./);
	assert.doesNotMatch(html, /CDT@2026/);
	assert.match(html, /Quên mật khẩu/);
});

test('nội viện: đăng nhập bằng tài khoản nhân viên; chưa cấp / bị khóa ⇒ thông báo sau', () => {
	const staff = renderAdmissionEmail(
		buildAdmission({ ...base, staff_user_id: 'U01', staff_username: 'NV0101' }),
	);
	assert.match(staff, /Tên đăng nhập:<\/strong> NV0101 \(tài khoản nhân viên bệnh viện/);
	assert.doesNotMatch(staff, /CDT@2026/);
	for (const extra of [{}, { account_username: '038090001234', account_active: false }]) {
		const html = renderAdmissionEmail(buildAdmission({ ...base, ...extra }));
		assert.match(html, /Tên đăng nhập, mật khẩu:<\/strong> Trung tâm sẽ thông báo sau\./);
	}
});

test('composeAdmissionEmail: so mã băm với mật khẩu mặc định, mã băm không lọt vào thư', async () => {
	const bcrypt = require('bcrypt');
	const acc = {
		national_id: '038090001234',
		account_username: '038090001234',
		account_active: true,
		account_must_change: true,
	};
	log.length = 0;
	row = { ...base, ...acc, ready: 1, account_hash: await bcrypt.hash('CDT@2026', 4) };
	const first = await composeAdmissionEmail('DK01');
	assert.match(first.html, /<strong>CDT@2026<\/strong>/);
	assert.doesNotMatch(first.html, /\$2[aby]\$/);
	// Hạn mật khẩu mặc định tính lúc đăng nhập (tempPasswordPolicy) — gửi thư không ghi gì vào users
	assert.ok(!log.some((q) => /UPDATE users/.test(q.text)));

	row = { ...base, ...acc, ready: 1, account_hash: await bcrypt.hash('Mat-khau-moi-1', 4) };
	assert.doesNotMatch((await composeAdmissionEmail('DK01')).html, /CDT@2026/);

	// Đã tự đổi mật khẩu (must_change_password = false) ⇒ không in mật khẩu mặc định
	row = {
		...base,
		...acc,
		account_must_change: false,
		ready: 1,
		account_hash: await bcrypt.hash('CDT@2026', 4),
	};
	assert.doesNotMatch((await composeAdmissionEmail('DK01')).html, /CDT@2026/);
});

test('thiếu dữ liệu: không để chỗ trống, bỏ dòng học phí khi không thu', () => {
	const d = buildAdmission({
		...base,
		session_date: null,
		start_time: null,
		room: null,
		location: null,
		start_date: null,
		end_date: null,
		zalo_group_url: null,
		base_amount: null,
		discount_amount: 0,
	});
	assert.equal(d.openWhen, null);
	assert.equal(d.place, DEFAULT_ADDRESS);
	assert.equal(d.fee, null);
	const html = renderAdmissionEmail(d);
	assert.match(html, /Thời gian:<\/strong> Trung tâm sẽ thông báo sau\./);
	assert.match(html, /nhóm Zalo lớp:<\/strong> Trung tâm sẽ thông báo sau/);
	assert.doesNotMatch(html, /Học phí/);
	assert.doesNotMatch(html, /undefined|null/);
});

test('chưa xếp lịch: ngày khai giảng theo ngày bắt đầu lớp, không ghi giờ; khác năm ghi đủ năm', () => {
	const d = buildAdmission({
		...base,
		session_date: null,
		start_time: null,
		room: null,
		start_date: new Date(Date.UTC(2026, 11, 28)),
		end_date: new Date(Date.UTC(2027, 1, 20)),
	});
	assert.equal(d.openWhen, 'ngày 28/12/2026');
	assert.equal(d.period, '28/12/2026 – 20/02/2027');
	assert.equal(d.place, `Hội trường B, ${DEFAULT_ADDRESS}`);
});

test('giá trị người dùng nhập được thoát HTML; ghi chú của người duyệt thành dòng "Ghi chú"', () => {
	const html = renderAdmissionEmail(
		buildAdmission({ ...base, full_name: '<b>X</b>', zalo_group_url: 'https://zalo.me/g/"x' }),
		'Mang theo <CCCD>',
	);
	assert.match(html, /&lt;b&gt;X&lt;\/b&gt;/);
	assert.match(html, /href="https:\/\/zalo\.me\/g\/&quot;x"/);
	assert.match(html, /Ghi chú:<\/strong> <span[^>]*>Mang theo &lt;CCCD&gt;/);
});

test('composeAdmissionEmail: dùng địa chỉ / người liên hệ trong Cấu hình hệ thống', async () => {
	row = { ...base, ready: 1 };
	settings.TRAINING_ADMISSION_ADDRESS = 'Tòa nhà Đào tạo';
	settings.TRAINING_ADMISSION_CONTACT = 'Phòng Đào tạo – 0238 000 000';
	const mail = await composeAdmissionEmail('DK01', 'Đến sớm 15 phút');
	assert.equal(mail.ready, true);
	assert.equal(mail.to, 'a@example.com');
	assert.match(mail.subject, /Thông báo trúng tuyển khóa đào tạo Hồi sức/);
	assert.match(mail.html, /Phòng 301, Tòa nhà Đào tạo\./);
	assert.match(mail.html, /Liên hệ hỗ trợ:<\/strong> Phòng Đào tạo – 0238 000 000/);
	assert.match(mail.html, /Đến sớm 15 phút/);

	row = { ...base, email: null };
	assert.equal(await composeAdmissionEmail('DK01'), null);
});

test('composeAdmissionEmail: lớp chưa mở ⇒ ready = false (người gọi chỉ báo đã duyệt)', async () => {
	row = { ...base, ready: 0 };
	assert.equal((await composeAdmissionEmail('DK01')).ready, false);
});

test('sendAdmissionEmails (mở lớp / xếp vào lớp): lớp đã mở nhận thư trúng tuyển, còn lại nhận thư cũ', async () => {
	sent.length = 0;
	rows = [
		{ ...base, id: 'DK01', ready: 1 },
		{ ...base, id: 'DK02', ready: 0 },
		{ ...base, id: 'DK03', ready: 1, email: null }, // không có email: không gửi gì
	];
	let fallback = null;
	await sendAdmissionEmails(['DK01', 'DK02', 'DK03', 'DK04'], {
		otherwise: (ids) => {
			fallback = ids;
		},
	});
	await mailQueue.drain();
	assert.deepEqual(fallback, ['DK02', 'DK04']);
	assert.equal(sent.length, 1);
	assert.equal(sent[0].to, 'a@example.com');
	assert.equal(sent[0].event, 'COURSE_ENROLLMENT');
	assert.match(sent[0].subject, /Thông báo trúng tuyển/);
	assert.equal(sent[0].attachments[0].cid, 'rms-logo');
});

test('sendAdmissionEmails: không đọc được dữ liệu ⇒ cả danh sách nhận thư cũ', async () => {
	sent.length = 0;
	failLoad = true;
	let fallback = null;
	await sendAdmissionEmails(['DK01', 'DK02'], { otherwise: (ids) => (fallback = ids) });
	failLoad = false;
	assert.deepEqual(fallback, ['DK01', 'DK02']);
	assert.equal(sent.length, 0);
});

test('bản văn bản thuần: mục con của "Ngày khai giảng" thụt vào, không thành dòng trống', () => {
	const { htmlToText } = require('../../src/modules/notifications/htmlToText');
	const text = htmlToText(renderAdmissionEmail(buildAdmission(base)));
	assert.match(
		text,
		/\n- Ngày khai giảng:\n {2}- Nộp Đơn đăng ký học \(bản in, đã ký tay — file tải ở bước cuối khi gửi đăng ký\)\.\n {2}- Học viên ngoại viện: Nộp 01 ảnh 3x4/,
	);
	// Danh sách con đóng không chen dòng trống vào giữa danh sách cha
	assert.doesNotMatch(text, /thẻ học viên\.\n\n\n/);
	assert.match(text, /\n- Tên đăng nhập, mật khẩu: Trung tâm sẽ thông báo sau\./);
});
