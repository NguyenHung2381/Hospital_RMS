const systemSettingService = require('../settings/systemSettingService');
const { getPool, sql, nowSql, dateAdd } = require('../../config/db');
const mailService = require('../notifications/mailService');
const { consumeOnce } = require('../../utils/oneTimeToken');
const logger = require('../../config/logger');

// Gửi email cảnh báo cho quản trị khi có sự kiện bảo mật quan trọng — trước đây
// chỉ ghi vào bảng security_events, không ai biết cho tới khi tự mở màn Nhật ký
// bảo mật. Người nhận: ALERT_EMAILS (phân cách dấu phẩy) nếu đặt, không thì email
// của mọi tài khoản superuser đang hoạt động. Dùng kênh email chung
// (mailService — bật bằng MAIL_ENABLED + SMTP_*).
//
// Chống spam: mỗi loại sự kiện (+ đối tượng) gửi tối đa 1 email / 30 phút.
// Không bao giờ throw — cảnh báo lỗi không được làm hỏng luồng chính.
const THROTTLE_SEC = 30 * 60;

// Sự kiện gửi ngay (mỗi lần xảy ra, sau chống spam)
const IMMEDIATE = {
	refresh_token_reuse: 'Phiên đăng nhập có dấu hiệu bị đánh cắp (refresh token bị dùng lại)',
	upload_malware_blocked: 'Chặn file tải lên chứa mã độc',
	role_permissions_changed: 'Thay đổi phân quyền của vai trò',
	role_cloned: 'Tạo vai trò mới bằng sao chép quyền',
	'2fa_disabled': 'Tắt xác thực 2 lớp',
	device_untrusted: 'Thu hồi thiết bị quen do nhập sai nhiều lần',
	password_reset_by_admin: 'Quản trị đặt lại mật khẩu người dùng',
	login_attack_mode:
		'Phát hiện đăng nhập dồn dập — bật chế độ chống tấn công (utils/loginShield.js)',
	iclock_serial_conflict:
		'Tạm khoá máy chấm công: một số serial gửi từ hai nơi (có thể bị giả máy)',
};

// Sự kiện chỉ cảnh báo khi xảy ra DỒN DẬP (dấu hiệu dò mật khẩu hàng loạt):
// ≥ threshold lần trong windowMin phút gần nhất, trên mọi tài khoản.
const BURST = {
	login_locked: {
		threshold: 5,
		windowMin: 15,
		title: 'Nhiều tài khoản bị khóa do sai mật khẩu liên tục',
	},
	login_2fa_failed: { threshold: 10, windowMin: 15, title: 'Nhiều lần nhập sai mã xác thực 2 lớp' },
	password_reset_failed: {
		threshold: 10,
		windowMin: 15,
		title: 'Nhiều lần nhập sai mã OTP đặt lại mật khẩu',
	},
	// Mỗi IP chỉ ghi 1 lần / 10 phút (iclockGuard) ⇒ 5 lần = nhiều IP lạ dò /iclock, hoặc
	// proxy chưa chuyển IP thật của máy chấm công (mọi máy đều bị chặn).
	iclock_ip_blocked: {
		threshold: 5,
		windowMin: 15,
		title: 'Chặn nhiều request tới máy chấm công (/iclock) từ IP ngoài dải cho phép',
	},
	// Đúng mật khẩu tạm (thường = tên đăng nhập) của tài khoản bỏ quên — nhiều lượt
	// liền nhau là dấu hiệu dò mật khẩu mặc định hàng loạt.
	login_temp_password_expired: {
		threshold: 3,
		windowMin: 15,
		title: 'Nhiều lượt đăng nhập bằng mật khẩu tạm đã hết hạn (nghi dò mật khẩu mặc định)',
	},
};

// Sự kiện BURST đã cảnh báo (ở tiến trình này hoặc instance khác — consumeOnce trả false) ⇒
// trong THROTTLE_SEC không đếm lại cửa sổ nữa (rà bảo mật NV03): trước đây mỗi sự kiện chạy
// COUNT(*) trên security_events rồi mới thấy đang bị chặn spam ⇒ dội sự kiện (vd /iclock từ
// nhiều IP) thành K lần đếm, mỗi lần quét K dòng.
const burstQuietUntil = new Map(); // eventType → hết hạn (ms)

const escapeHtml = (s) =>
	String(s ?? '').replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
	);

const recipients = async () => {
	const configured = await systemSettingService.getValue('ALERT_EMAILS');
	if (configured) {
		return configured
			.split(',')
			.map((e) => e.trim())
			.filter(Boolean);
	}
	const pool = await getPool();
	const rows = (
		await pool.request().query(`
			SELECT DISTINCT u.email FROM users u
			JOIN roles r ON r.id = u.role_id
			WHERE r.is_superuser = 'true' AND u.is_active = 'true'
			  AND u.email IS NOT NULL AND u.email NOT LIKE '%.local'
		`)
	).recordset;
	return rows.map((r) => r.email);
};

const countRecent = async (eventType, windowMin) => {
	const pool = await getPool();
	return (
		await pool.request().input('type', sql.VarChar(50), eventType).input('min', sql.Int, windowMin)
			.query(`
				SELECT COUNT(*) AS n FROM security_events
				WHERE event_type = @type AND created_at > ${dateAdd('MINUTE', '-@min', nowSql)}
			`)
	).recordset[0].n;
};

const render = (title, rows) => `
	<div style="font-family: Inter, 'Segoe UI', Arial, Helvetica, sans-serif; max-width: 600px; margin: 0 auto; color:#1f2937;">
		<h2 style="color:#b91c1c; margin-bottom: 4px;">⚠️ ${escapeHtml(title)}</h2>
		<table style="border-collapse: collapse; font-size: 14px; margin-top: 12px;">
			${rows
				.filter(([, v]) => v !== null && v !== undefined && v !== '')
				.map(
					([k, v]) =>
						`<tr><td style="padding:4px 12px 4px 0; color:#6b7280;">${escapeHtml(k)}</td><td style="padding:4px 0;">${escapeHtml(v)}</td></tr>`,
				)
				.join('')}
		</table>
		<p style="margin-top: 16px;">Kiểm tra chi tiết tại màn <strong>Nhật ký bảo mật</strong> của hệ thống.
		Nếu không phải thao tác của quản trị, hãy khóa tài khoản liên quan và đổi mật khẩu ngay.</p>
		<p style="color:#9ca3af; font-size:12px; margin-top:24px; border-top:1px solid #e5e7eb; padding-top:12px;">
			Email cảnh báo tự động — mỗi loại sự kiện gửi tối đa 1 lần / 30 phút.
		</p>
	</div>
`;

// Gọi sau khi sự kiện đã được ghi (securityEventService.log)
const notify = async (event) => {
	try {
		const { eventType } = event;
		let title = IMMEDIATE[eventType];
		let throttleKey = `${eventType}:${event.targetId ?? ''}`;
		let extra = [];

		if (!title && BURST[eventType]) {
			const rule = BURST[eventType];
			if ((burstQuietUntil.get(eventType) ?? 0) > Date.now()) return;
			const n = await countRecent(eventType, rule.windowMin);
			if (n < rule.threshold) return;
			title = rule.title;
			throttleKey = eventType; // gộp mọi tài khoản thành 1 cảnh báo
			extra = [['Số lần trong ' + rule.windowMin + ' phút', n]];
		}
		if (!title) return;
		const first = await consumeOnce('security-alert', throttleKey, THROTTLE_SEC);
		if (BURST[eventType]) burstQuietUntil.set(eventType, Date.now() + THROTTLE_SEC * 1000);
		if (!first) return;

		const to = await recipients();
		if (!to.length) {
			logger.warn(
				`[security-alert] Không có người nhận (ALERT_EMAILS / superuser có email) — bỏ qua: ${title}`,
			);
			return;
		}
		await mailService.send({
			event: 'SECURITY_ALERT',
			to: to.join(', '),
			subject: `[RMS - Cảnh báo bảo mật] ${title}`,
			html: render(title, [
				['Sự kiện', eventType],
				['Thời điểm', new Date().toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh' })],
				['Người thực hiện', event.actorId],
				['Đối tượng', event.targetId ? `${event.targetType ?? ''} ${event.targetId}`.trim() : null],
				['Địa chỉ IP', event.ip],
				['Chi tiết', event.detail],
				...extra,
			]),
		});
	} catch (err) {
		logger.error('❌ security alert failed:', err.message);
	}
};

module.exports = { notify };
