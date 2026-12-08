const path = require('path');
const { lazyRequire } = require('../../utils/lazyRequire');
/** @type {typeof import('nodemailer')} */
const nodemailer = lazyRequire('nodemailer');
const systemSettingService = require('../settings/systemSettingService');
const logger = require('../../config/logger');
const smtpPool = require('./smtpPool');
const { TASK_KEYS } = require('./mailTasks');
const mailAccountService = require('./mailAccountService');
const { htmlToText } = require('./htmlToText');

// Kênh email tùy chọn (mirror MailHelper.php của hệ thống NCKH bệnh viện):
// mặc định TẮT (MAIL_ENABLED khác 'true') để không phá vỡ môi trường dev/test
// chưa cấu hình SMTP — chỉ log ra console. Bật bằng set SMTP_* + MAIL_ENABLED=true
// trong .env HOẶC qua màn "Cấu hình hệ thống" (system_settings, 2026-09-14) —
// giá trị trong DB ưu tiên hơn nếu admin đã cấu hình qua UI.
// Công tắc email theo từng chức năng (MAIL_EVENT_<KEY>, màn Cấu hình hệ thống →
// Email). Chưa cấu hình = giá trị mặc định dưới đây: các luồng vốn đã gửi email
// giữ nguyên (true), luồng mới thêm email thì mặc định tắt (false) để tránh spam.
// Thêm key = thêm ở đây + KEYS (systemSettingService) + trang cấu hình frontend.
const EVENT_DEFAULTS = {
	TOPIC_RESULT: true, // kết quả duyệt đề tài
	DEADLINE_REMINDER: true, // nhắc mốc deadline đợt
	PASSWORD_EXPIRY: true, // nhắc đổi mật khẩu lâu ngày
	COURSE_ENROLLMENT: true, // kết quả đăng ký khóa học (gửi học viên)
	SEMINAR_BADGE: true, // thẻ đại biểu sau đăng ký hội nghị
	SECURITY_ALERT: true, // cảnh báo bảo mật cho quản trị
	TOPIC_SUBMITTED: false, // có đề tài mới cần duyệt (gửi người duyệt)
	ACCOUNT_GRANTED: false, // cấp tài khoản thành viên đề tài
	BROADCAST: false, // thông báo chung do quản trị gửi
	SIGN_REQUEST: true, // trình ký văn bản: tới lượt ký, bị từ chối, hoàn tất
	PRACTICE_ROTATION: false, // nhắc chuyển khoa / kết thúc khóa thực hành GPHN
};

// Việc giao riêng được cho từng tài khoản gửi (mailTasks.js): mọi chức năng ở trên + OTP
// (quên mật khẩu, xác minh email đăng ký) + NOTIFICATION (thông báo kèm email khác).
const ROUTE_KEYS = TASK_KEYS;

// Không truyền event = chỉ xét công tắc tổng (OTP quên mật khẩu đã có công tắc riêng).
const isEnabled = async (event) => {
	if ((await systemSettingService.getValue('MAIL_ENABLED')) !== 'true') return false;
	if (!event) return true;
	const v = await systemSettingService.getValue(`MAIL_EVENT_${event}`);
	return v === 'true' || v === 'false' ? v === 'true' : !!EVENT_DEFAULTS[event];
};

// Không cache transporter — số lượng email gửi thấp (notification/deadline),
// đổi lấy việc thay đổi cấu hình SMTP qua UI có hiệu lực ngay, không cần restart.
// account: tài khoản ở bảng Tài khoản gửi — dùng máy chủ SMTP RIÊNG của tài khoản đó (để trống =
// Gmail), không dùng SMTP_HOST của cấu hình (máy chủ chính có thể là Mailjet / Brevo…).
// Không truyền, hoặc tài khoản chính (isMain) = máy chủ + tài khoản của cấu hình.
const createTransport = ({ host, port, secure, user, pass }, account = undefined) => {
	if (!account || account.isMain)
		return nodemailer.createTransport({
			host,
			port: Number(port) || 587,
			secure: secure === 'true' || secure === 'ssl',
			auth: user ? { user, pass } : undefined,
		});
	const ssl = account.secure === 'ssl';
	return nodemailer.createTransport({
		host: account.host || 'smtp.gmail.com',
		port: account.port || (ssl ? 465 : 587),
		secure: ssl,
		auth: { user: account.user, pass: account.pass },
	});
};

// Địa chỉ gửi: SMTP_FROM_EMAIL nếu có (Brevo/SendGrid... đăng nhập bằng mã riêng, thư phải đi từ
// địa chỉ đã xác minh), không thì tài khoản đăng nhập SMTP_USER như trước.
const fromHeader = (fromName, fromEmail, fromUser) => {
	if (fromEmail) return fromName ? `"${fromName}" <${fromEmail}>` : fromEmail;
	return fromName && fromUser ? `"${fromName}" <${fromUser}>` : process.env.SMTP_FROM || fromUser;
};

// From của tài khoản trong bể: Gmail luôn ghi đè From thành tài khoản đăng nhập — đặt đúng
// địa chỉ đó cho khỏi lệch (SMTP_FROM_EMAIL không áp dụng cho bể).
const poolFrom = (fromName, acc) => (fromName ? `"${fromName}" <${acc.user}>` : acc.user);

// From theo tài khoản: tài khoản chính theo cấu hình (SMTP_FROM_EMAIL — vd Mailjet đăng nhập bằng
// API key, không phải địa chỉ thư), tài khoản ở bảng thì chính địa chỉ đăng nhập.
const fromFor = async (fromName, acc) => {
	if (!acc.isMain) return poolFrom(fromName, acc);
	const [fromEmail, fromUser] = await Promise.all([
		systemSettingService.getValue('SMTP_FROM_EMAIL'),
		systemSettingService.getValue('SMTP_USER'),
	]);
	return fromHeader(fromName, fromEmail, fromUser);
};

// Gửi 1 thư (route: mã việc để chọn tài khoản gửi). MỘT snapshot cấu hình: host và mật khẩu
// phải cùng thuộc một trạng thái (xem smtpConfig). Có tài khoản gửi đang bật ở bảng
// mail_accounts và công tắc MAIL_MULTI_ACCOUNT bật ⇒ xoay vòng nhiều tài khoản theo việc
// (smtpPool.js); không thì một tài khoản như cũ.
// Thư hệ thống đều là thư tự động: Auto-Submitted (RFC 3834) để máy chủ / hộp thư không gửi
// thư trả lời tự động (vắng mặt, chuyển tiếp…) ngược lại; X-Auto-Response-Suppress cho Outlook /
// Exchange (họ không đọc Auto-Submitted).
const AUTO_HEADERS = { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' };

// Chân thư mẫu ghi "Vui lòng không trả lời email này." — có địa chỉ nhận trả lời (SMTP_REPLY_TO)
// thì đổi thành lời mời trả lời, khỏi mâu thuẫn với nút Trả lời của hộp thư.
const NO_REPLY_RE = /Vui lòng không trả lời email này\./g;
const REPLY_OK = 'Cần hỗ trợ, bạn có thể trả lời thư này.';
const allowReply = (s) => (typeof s === 'string' ? s.replace(NO_REPLY_RE, REPLY_OK) : s);

// Chuẩn hóa mọi thư trước khi gửi:
//  - header thư tự động (AUTO_HEADERS);
//  - Reply-To theo cấu hình (SMTP_REPLY_TO) nếu thư chưa tự đặt;
//  - bản văn bản thuần (multipart/alternative) dựng từ HTML khi thư không tự viết — thư chỉ có
//    HTML bị bộ lọc thư rác trừ điểm.
const prepareMessage = async (message) => {
	const replyTo =
		message.replyTo || (await systemSettingService.getValue('SMTP_REPLY_TO')) || undefined;
	const html = replyTo ? allowReply(message.html) : message.html;
	const text = replyTo ? allowReply(message.text) : message.text;
	return {
		...message,
		html,
		text: text || htmlToText(html),
		...(replyTo ? { replyTo } : {}),
		headers: { ...AUTO_HEADERS, ...(message.headers || {}) },
	};
};

const dispatch = async (rawMessage, route = undefined) => {
	const message = await prepareMessage(rawMessage);
	const cfg = await systemSettingService.smtpConfig();
	const fromName = await systemSettingService.getValue('SMTP_FROM_NAME');
	// Công tắc "Gửi bằng nhiều tài khoản" (MAIL_MULTI_ACCOUNT): tắt thì bảng tài khoản gửi chỉ
	// để chuẩn bị sẵn, mọi thư đi bằng một tài khoản của cấu hình.
	const multi = (await systemSettingService.getValue('MAIL_MULTI_ACCOUNT')) === 'true';
	const extra = multi ? await mailAccountService.loadActive() : [];
	if (!extra.length) {
		const fromEmail = await systemSettingService.getValue('SMTP_FROM_EMAIL');
		const fromUser = await systemSettingService.getValue('SMTP_USER');
		await createTransport(cfg).sendMail({
			from: fromHeader(fromName, fromEmail, fromUser),
			...message,
		});
		return;
	}
	await smtpPool.deliverFor(
		smtpPool.buildAccounts(cfg, extra),
		route,
		smtpPool.countRecipients(message.to),
		async (acc) =>
			createTransport(cfg, acc).sendMail({ from: await fromFor(fromName, acc), ...message }),
	);
};

// Không bao giờ throw ra ngoài — gửi email thất bại không được phép làm hỏng
// luồng chính (duyệt đề tài, nhắc deadline...).
// route: mã việc chọn tài khoản gửi (ROUTE_KEYS) — mặc định theo event.
// text: bản văn bản thuần đi kèm (multipart/alternative) — trình đọc màn hình, ứng dụng thư chỉ
// đọc văn bản và bộ lọc thư rác đều dùng; không truyền = tự dựng từ HTML (prepareMessage).
const send = async ({
	to,
	subject,
	html,
	text = undefined,
	attachments = undefined,
	event = undefined,
	route = undefined,
}) => {
	if (!to) return;
	if (!(await isEnabled(event))) {
		logger.info(
			`[mail] email${event ? ` (${event})` : ''} đang tắt — bỏ qua gửi tới ${to}: "${subject}"`,
		);
		return;
	}
	try {
		await dispatch({ to, subject, html, text, attachments }, route || event);
	} catch (err) {
		logger.error(`❌ Gửi email thất bại tới ${to}:`, err.message);
	}
};

// Thư thử cho trang cấu hình. Thư một dòng chỉ có HTML, tiêu đề "Email thử" bị Gmail xếp vào
// Thư rác ⇒ dùng mẫu thông báo như thư thật, kèm bản văn bản thuần (multipart/alternative).
const testMessage = (to, via = '') => {
	const sentAt = new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' });
	const title = 'Kiểm tra cấu hình email';
	const body =
		`Hệ thống Quản lý NCKH đã gửi thư này lúc ${sentAt}${via ? ` qua tài khoản ${via}` : ''} ` +
		'theo yêu cầu của quản trị viên tại màn Cấu hình hệ thống.\n' +
		'Bạn nhận được thư nghĩa là máy chủ gửi thư đã được cấu hình đúng. Không cần làm gì thêm.';
	return {
		to,
		subject: `${title} - Hệ thống Quản lý NCKH`,
		html: renderNotificationEmail({ fullName: null, title, message: body }),
		text:
			`${title}\n\nXin chào bạn,\n\n${body}\n\n` +
			'Đây là email tự động từ Hệ thống Quản lý NCKH. Vui lòng không trả lời email này.',
	};
};

// Gửi thử bằng tài khoản chính của cấu hình (SMTP_USER): bỏ qua MAIL_ENABLED (admin đang kiểm
// tra SMTP trước khi bật) và throw lỗi thật để UI hiển thị. Không đi qua bể tài khoản gửi —
// từng tài khoản trong bể có nút gửi thử riêng (sendTestVia).
const sendTest = async (to) => {
	const cfg = await systemSettingService.smtpConfig();
	const [fromName, fromEmail, fromUser] = await Promise.all([
		systemSettingService.getValue('SMTP_FROM_NAME'),
		systemSettingService.getValue('SMTP_FROM_EMAIL'),
		systemSettingService.getValue('SMTP_USER'),
	]);
	await createTransport(cfg).sendMail({
		from: fromHeader(fromName, fromEmail, fromUser),
		...(await prepareMessage(testMessage(to))),
	});
};

// Gửi thử qua MỘT tài khoản trong bảng tài khoản gửi (kể cả đang tạm ngưng — kiểm trước khi
// bật). Gửi được thì xóa trạng thái tạm nghỉ (vd vừa sửa app password); lỗi thì throw.
/** @param {number} id @param {string} to */
const sendTestVia = async (id, to) => {
	const acc = await mailAccountService.loadOne(id);
	if (!acc) throw Object.assign(new Error('Không tìm thấy tài khoản gửi'), { status: 404 });
	const cfg = await systemSettingService.smtpConfig();
	const fromName = await systemSettingService.getValue('SMTP_FROM_NAME');
	await createTransport(cfg, acc).sendMail({
		from: poolFrom(fromName, acc),
		...(await prepareMessage(testMessage(to, acc.user))),
	});
	await smtpPool.clearRest(acc.user);
};

// url (tùy chọn): trang của đối tượng thông báo (notificationService.notificationUrl) — nút
// "Mở trong hệ thống"; bản văn bản thuần (htmlToText) thành "Mở trong hệ thống (url)".
const renderNotificationEmail = ({ fullName, title, message, url = null }) => `
	<div style="font-family: Inter, 'Segoe UI', Arial, Helvetica, sans-serif; max-width: 560px; margin: 0 auto; color:#1f2937;">
		<h2 style="color:#1a6abd; margin-bottom: 4px;">${escapeHtml(title)}</h2>
		<p>Xin chào ${escapeHtml(fullName || 'bạn')},</p>
		${message ? `<p style="white-space: pre-line;">${escapeHtml(message)}</p>` : ''}
		${url ? `<p style="margin:20px 0;"><a href="${escapeHtml(url)}" target="_blank" style="display:inline-block;background:#0a9b4a;color:#ffffff;text-decoration:none;font-weight:bold;padding:10px 20px;border-radius:6px;">Mở trong hệ thống</a></p>` : ''}
		<p style="color:#9ca3af; font-size:12px; margin-top:24px; border-top:1px solid #e5e7eb; padding-top:12px;">
			Đây là email tự động từ Hệ thống Quản lý NCKH. Vui lòng không trả lời email này.
		</p>
	</div>
`;

// Logo nhúng trực tiếp (cid) — hiển thị được cả khi mail client chặn ảnh từ xa.
const LOGO_ATTACHMENT = {
	filename: 'logo.png',
	path: path.join(__dirname, '../../assets/mail-logo.png'),
	cid: 'rms-logo',
};

// Email OTP: bố cục bảng + style inline (Outlook/Gmail không đọc <style>/flex),
// rộng 560px, màu theo giao diện hệ thống (#0a9b4a).
const renderOtpEmail = ({ fullName, code, ttlMin, resetUrl }) => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px;">
	<tr><td align="center">
		<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;font-family:Inter,'Segoe UI',Arial,Helvetica,sans-serif;color:#1f2937;">
			<tr><td align="center" style="background:#0a9b4a;padding:24px 16px;">
				<img src="cid:rms-logo" width="64" height="64" alt="Logo" style="display:block;border:0;margin:0 auto 10px;background:#ffffff;border-radius:50%;">
				<div style="color:#ffffff;font-size:18px;font-weight:bold;">Hệ thống Quản lý NCKH &amp; Đào tạo</div>
			</td></tr>
			<tr><td style="padding:32px 32px 8px;">
				<h2 style="margin:0 0 16px;font-size:20px;color:#087c3b;">Đặt lại mật khẩu</h2>
				<p style="margin:0 0 12px;font-size:15px;line-height:1.6;">Xin chào ${escapeHtml(fullName || 'bạn')},</p>
				<p style="margin:0 0 20px;font-size:15px;line-height:1.6;">Chúng tôi nhận được yêu cầu đặt lại mật khẩu cho tài khoản của bạn. Vui lòng bấm nút bên dưới và nhập mã xác nhận này:</p>
			</td></tr>
			<tr><td align="center" style="padding:0 32px;">
				<div style="display:inline-block;background:#ecfdf3;border:1px dashed #0a9b4a;border-radius:10px;padding:16px 28px;font-size:34px;font-weight:bold;letter-spacing:10px;color:#087c3b;font-family:'Courier New',monospace;">${escapeHtml(code)}</div>
			</td></tr>
			<tr><td align="center" style="padding:4px 32px 8px;">
				<a href="${escapeHtml(resetUrl)}" target="_blank" style="display:inline-block;background:#0a9b4a;color:#ffffff;text-decoration:none;font-size:16px;font-weight:bold;padding:14px 32px;border-radius:8px;">Đặt lại mật khẩu</a>
				<p style="margin:12px 0 0;font-size:12px;line-height:1.5;color:#6b7280;word-break:break-all;">Nếu nút không bấm được, mở liên kết:<br><a href="${escapeHtml(resetUrl)}" style="color:#087c3b;">${escapeHtml(resetUrl)}</a></p>
			</td></tr>
			<tr><td style="padding:20px 32px 28px;">
				<p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#4b5563;">Mã có hiệu lực trong <strong>${ttlMin} phút</strong> và chỉ dùng được cho yêu cầu này. Tuyệt đối không chia sẻ mã cho bất kỳ ai.</p>
				<p style="margin:0;font-size:14px;line-height:1.6;color:#4b5563;">Nếu bạn không yêu cầu, hãy bỏ qua email này — mật khẩu của bạn vẫn được giữ nguyên.</p>
			</td></tr>
			<tr><td style="background:#f9fafb;border-top:1px solid #e5e7eb;padding:16px 32px;font-size:12px;line-height:1.6;color:#9ca3af;text-align:center;">
				Đây là email tự động từ Hệ thống Quản lý NCKH &amp; Đào tạo. Vui lòng không trả lời email này.
			</td></tr>
		</table>
	</td></tr>
</table>
`;

// Dòng xem trước (preheader): hộp thư hiện ngay sau tiêu đề trong danh sách thư. Ẩn trong thân
// thư; chuỗi ký tự trắng phía sau để hộp thư không kéo tiếp chữ của thân thư vào dòng xem trước.
const preheaderHtml = (text) =>
	text
		? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#f3f4f6;opacity:0;">${escapeHtml(text)}${'&#8199;&#847;'.repeat(40)}</div>`
		: '';

// Khung chung (logo, tiêu đề, chân thư) cho các email ngắn của cổng đăng ký khóa học —
// cùng bố cục bảng + style inline như renderOtpEmail. preheader: dòng xem trước (tùy chọn).
const renderShell = (heading, body, preheader = null) => `${preheaderHtml(preheader)}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px;">
	<tr><td align="center">
		<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;width:100%;background:#ffffff;border-radius:12px;overflow:hidden;font-family:Inter,'Segoe UI',Arial,Helvetica,sans-serif;color:#1f2937;">
			<tr><td align="center" style="background:#0a9b4a;padding:24px 16px;">
				<img src="cid:rms-logo" width="64" height="64" alt="Logo Bệnh viện Hữu nghị Đa khoa Nghệ An" style="display:block;border:0;margin:0 auto 10px;background:#ffffff;border-radius:50%;">
				<div style="color:#ffffff;font-size:18px;font-weight:bold;">Bệnh viện Hữu nghị Đa khoa Nghệ An</div>
			</td></tr>
			<tr><td style="padding:32px 32px 8px;">
				<h2 style="margin:0 0 16px;font-size:20px;color:#087c3b;">${escapeHtml(heading)}</h2>
			</td></tr>
			${body}
			<tr><td style="background:#f9fafb;border-top:1px solid #e5e7eb;padding:16px 32px;font-size:12px;line-height:1.6;color:#6b7280;text-align:center;">
				Đây là email tự động từ Hệ thống Quản lý NCKH &amp; Đào tạo. Vui lòng không trả lời email này.
			</td></tr>
		</table>
	</td></tr>
</table>
`;

const codeBox = (code) =>
	`<tr><td align="center" style="padding:0 32px;">
		<div style="display:inline-block;background:#ecfdf3;border:1px dashed #0a9b4a;border-radius:10px;padding:16px 28px;font-size:30px;font-weight:bold;letter-spacing:6px;color:#087c3b;font-family:'Courier New',monospace;">${escapeHtml(code)}</div>
	</td></tr>`;

// Thư mã của cổng đăng ký khóa đào tạo viết theo văn phong thư Trung tâm Đào tạo & CĐT (như thư
// trúng tuyển — training/courses/admissionEmail.js): "Kính gửi Anh/Chị", mục đánh số, dòng
// "Liên hệ hỗ trợ" (contact — người gọi đọc từ Cấu hình hệ thống, trainingCenter.contactOf).
const LETTER_P = 'margin:0 0 12px;font-size:15px;line-height:1.6;';
const LETTER_H = 'margin:20px 0 8px;font-size:15px;line-height:1.6;font-weight:bold;color:#087c3b;';
const LETTER_UL = 'margin:0 0 4px;padding-left:22px;font-size:15px;line-height:1.6;';
const LETTER_LI = 'margin:0 0 6px;';
const letterLi = (html) => `<li style="${LETTER_LI}">${html}</li>`;
const letterEnd = (contact) =>
	`${contact ? `<p style="${LETTER_P}margin-top:16px;"><strong>Liên hệ hỗ trợ:</strong> ${escapeHtml(contact)}</p>` : ''}
			<p style="margin:0;font-size:15px;line-height:1.6;">Trân trọng!</p>`;

// OTP xác minh email trước khi gửi form đăng ký khóa đào tạo (không có link — người
// đăng ký đang mở sẵn form, chỉ cần gõ mã). Chưa biết tên người đăng ký ⇒ "Kính gửi Anh/Chị".
const renderRegistrationOtpEmail = ({ code, ttlMin, contact = null }) =>
	renderShell(
		'Mã xác minh email đăng ký khóa đào tạo',
		`<tr><td style="padding:0 32px 20px;">
			<p style="${LETTER_P}"><strong>Kính gửi Anh/Chị,</strong></p>
			<p style="margin:0;font-size:15px;line-height:1.6;">Trung tâm Đào tạo và Chỉ đạo tuyến – BVHNĐK Nghệ An nhận được yêu cầu xác minh địa chỉ email này cho đơn đăng ký khóa đào tạo. Mã xác minh của Anh/Chị:</p>
		</td></tr>
		${codeBox(code)}
		<tr><td style="padding:20px 32px 28px;">
			<p style="margin:0 0 8px;font-size:15px;line-height:1.6;">Vui lòng nhập mã này vào form đăng ký đang mở để tiếp tục.</p>
			<p style="${LETTER_H}">Lưu ý:</p>
			<ul style="${LETTER_UL}">
				${letterLi(`Mã có hiệu lực trong <strong>${Number(ttlMin)} phút</strong> và chỉ dùng cho lần đăng ký này.`)}
				${letterLi('<strong>Tuyệt đối không chia sẻ mã</strong> cho bất kỳ ai, kể cả người tự xưng là cán bộ Trung tâm.')}
				${letterLi('Nếu Anh/Chị không thực hiện đăng ký, vui lòng bỏ qua email này.')}
			</ul>
			${letterEnd(contact)}
		</td></tr>`,
	);

// Thư báo người đăng ký vừa tự sửa bản khai (trang Tra cứu). Chỉ nêu TÊN trường đã sửa, không
// in giá trị (thư có thể bị chuyển tiếp — không đưa CCCD / ngày sinh vào thư).
const renderRegistrationAmendedEmail = ({
	fullName,
	code,
	courseName,
	seq,
	fieldLabels = [],
	consentHash,
	signedAt = new Date(),
}) =>
	renderShell(
		'Đã sửa bản đăng ký khóa đào tạo',
		`<tr><td style="padding:0 32px 20px;">
			<p style="margin:0 0 12px;font-size:15px;line-height:1.6;">Xin chào ${escapeHtml(fullName || 'bạn')},</p>
			<p style="margin:0;font-size:15px;line-height:1.6;">Bản đăng ký khóa <strong>${escapeHtml(courseName || '')}</strong> (mã bên dưới) vừa được sửa lần ${escapeHtml(String(seq))} lúc ${escapeHtml(new Date(signedAt).toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' }))}. Các mục đã sửa: <strong>${escapeHtml(fieldLabels.join(', '))}</strong>.</p>
		</td></tr>
		${codeBox(code)}
		<tr><td style="padding:20px 32px 28px;">
			<p style="margin:0 0 10px;font-size:14px;line-height:1.6;color:#4b5563;">Nếu không phải bạn sửa, hãy liên hệ ngay Trung tâm Đào tạo và Chỉ đạo tuyến.</p>
			<p style="margin:0 0 6px;font-size:13px;line-height:1.6;color:#4b5563;">Mã xác thực bản ghi lần sửa này (giữ lại thư để đối chiếu khi cần):</p>
			<p style="margin:0;font-family:Consolas,monospace;font-size:12px;word-break:break-all;color:#111827;">${escapeHtml(consentHash || '')}</p>
		</td></tr>`,
	);

// Thẻ đại biểu gửi sau khi đăng ký hội nghị công khai: QR (cid:ticket-qr) chứa
// link vé /hoi-nghi/ve/<code> — ban tổ chức quét để điểm danh, người tham dự
// mở để làm bài test. Cùng khung bảng/inline style như renderOtpEmail.
const renderSeminarBadgeEmail = ({
	holder,
	organization,
	seminarTitle,
	when,
	location,
	ticketUrl,
	code,
}) => `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 12px;">
	<tr><td align="center">
		<p style="margin:0 0 16px;max-width:420px;font-family:Inter,'Segoe UI',Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#1f2937;">Xin chào ${escapeHtml(holder)}, bạn đã đăng ký tham dự thành công. Dưới đây là thẻ đại biểu của bạn — khi đến hội nghị, đưa mã QR cho ban tổ chức quét để điểm danh.</p>
		<table role="presentation" width="380" cellpadding="0" cellspacing="0" style="max-width:380px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;font-family:Inter,'Segoe UI',Arial,Helvetica,sans-serif;color:#1f2937;border:1px solid #d1e7da;">
			<tr><td align="center" style="background:#0a9b4a;padding:20px 16px 18px;">
				<img src="cid:rms-logo" width="56" height="56" alt="Logo" style="display:block;border:0;margin:0 auto 8px;background:#ffffff;border-radius:50%;">
				<div style="color:#ffffff;font-size:13px;opacity:.9;">Bệnh viện Hữu nghị Đa khoa Nghệ An</div>
				<div style="color:#ffffff;font-size:22px;font-weight:bold;letter-spacing:4px;margin-top:6px;">THẺ ĐẠI BIỂU</div>
			</td></tr>
			<tr><td align="center" style="padding:20px 24px 4px;">
				<div style="font-size:15px;font-weight:bold;color:#087c3b;line-height:1.4;">${escapeHtml(seminarTitle)}</div>
				<div style="font-size:13px;color:#6b7280;margin-top:6px;line-height:1.5;">${escapeHtml(when)}${location ? `<br>${escapeHtml(location)}` : ''}</div>
			</td></tr>
			<tr><td align="center" style="padding:16px 24px 8px;">
				<img src="cid:ticket-qr" width="200" height="200" alt="Mã QR điểm danh" style="display:block;border:0;">
				<div style="font-family:'Courier New',monospace;font-size:11px;color:#9ca3af;margin-top:4px;">${escapeHtml(code.slice(0, 8).toUpperCase())}</div>
			</td></tr>
			<tr><td align="center" style="padding:8px 24px 24px;border-top:1px dashed #d1e7da;">
				<div style="font-size:20px;font-weight:bold;color:#111827;margin-top:12px;">${escapeHtml(holder)}</div>
				${organization ? `<div style="font-size:14px;color:#4b5563;margin-top:4px;">${escapeHtml(organization)}</div>` : ''}
				<div style="display:inline-block;background:#e7f5ed;color:#087c3b;font-size:12px;font-weight:bold;padding:4px 12px;border-radius:999px;margin-top:10px;">ĐẠI BIỂU</div>
			</td></tr>
		</table>
		<p style="margin:16px 0 0;max-width:420px;font-family:Inter,'Segoe UI',Arial,Helvetica,sans-serif;font-size:13px;line-height:1.6;color:#4b5563;">Cuối buổi, quét lại mã QR hoặc mở <a href="${escapeHtml(ticketUrl)}" style="color:#087c3b;">trang vé của bạn</a> để làm bài kiểm tra và theo dõi chứng nhận CME.</p>
		<p style="margin:12px 0 0;font-family:Inter,'Segoe UI',Arial,Helvetica,sans-serif;font-size:12px;color:#9ca3af;">Đây là email tự động từ Hệ thống Quản lý NCKH &amp; Đào tạo. Vui lòng không trả lời email này.</p>
	</td></tr>
</table>
`;

const escapeHtml = (s) =>
	String(s ?? '').replace(
		/[&<>"']/g,
		(c) =>
			({
				'&': '&amp;',
				'<': '&lt;',
				'>': '&gt;',
				'"': '&quot;',
				"'": '&#39;',
			})[c],
	);

// Nút kiểm tra kết nối chỉ báo LOẠI lỗi chung (rà bảo mật C11): không trả nguyên văn lỗi của
// nodemailer / socket — trong đó có dòng chào của dịch vụ ở xa ("Invalid greeting. response=…")
// hoặc "ECONNREFUSED host:port", biến nút thành công cụ dò cổng + đọc banner dịch vụ nội bộ.
// Chi tiết ghi log phía máy chủ.
const mailTestFailure = (err) => {
	if (err?.code === 'EAUTH' && /gmail/i.test(String(err?.response ?? '')))
		return 'Gmail từ chối đăng nhập — kiểm tra địa chỉ và app password (mật khẩu ứng dụng 16 ký tự, không phải mật khẩu Gmail)';
	if (err?.code === 'EAUTH')
		return 'Máy chủ SMTP từ chối đăng nhập — kiểm tra tài khoản / mật khẩu SMTP';
	if (err?.code === 'EENVELOPE') return 'Máy chủ SMTP từ chối địa chỉ người gửi hoặc người nhận';
	// Không kết nối được, cổng không phải SMTP, lỗi TLS, quá thời gian… gộp chung một loại để
	// không phân biệt được cổng đóng / cổng mở của dịch vụ khác
	return 'Không gửi được qua máy chủ SMTP đã cấu hình (không kết nối được hoặc máy chủ không phản hồi đúng giao thức SMTP)';
};

module.exports = {
	send,
	mailTestFailure,
	sendTest,
	sendTestVia,
	renderNotificationEmail,
	renderOtpEmail,
	renderSeminarBadgeEmail,
	renderRegistrationOtpEmail,
	// Mảnh dùng chung cho các thư theo văn phong Trung tâm ở file khác (registrationReceivedLetter.js)
	letterParts: { codeBox, P: LETTER_P, H: LETTER_H, end: letterEnd },
	renderRegistrationAmendedEmail,
	renderShell,
	escapeHtml,
	LOGO_ATTACHMENT,
	isEnabled,
	EVENT_DEFAULTS,
	ROUTE_KEYS,
};
