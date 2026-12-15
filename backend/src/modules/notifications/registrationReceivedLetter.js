// Thư "Xác nhận đã nhận đơn đăng ký" (HTML + văn bản thuần) — tách khỏi mailService.js cho gọn,
// dùng chung khung thư (renderShell) và các mảnh văn phong Trung tâm (letterParts) ở đó.
const { renderShell, escapeHtml, letterParts } = require('./mailService');

const { P: LETTER_P, H: LETTER_H, end: letterEnd } = letterParts;

// ─── Thư xác nhận đã nhận đơn đăng ký khóa đào tạo ──────────────────────────────────────────
// Theo cách các hệ thống tiếp nhận hồ sơ lớn làm (giấy tiếp nhận hồ sơ một cửa, mẫu trang xác
// nhận của GOV.UK Design System, thư xác nhận giao dịch của các dịch vụ thư lớn):
//   - không còn mã đăng ký (bỏ 2026-12): người đăng ký theo dõi đơn bằng số CCCD;
//   - tóm tắt đúng những gì Trung tâm đã nhận: khóa / chương trình, thời điểm nộp, giấy tờ đã
//     nhận — và giấy tờ CHƯA nhận được (lưu lỗi) để người đăng ký nộp lại;
//   - trạng thái hiện tại + các bước tiếp theo (ai làm gì, kết quả báo qua đâu);
//   - cách tự theo dõi / bổ sung / sửa đơn; người liên hệ;
//   - lưu ý chống giả mạo (Trung tâm không xin OTP / mật khẩu, học phí chỉ báo trong thư trúng
//     tuyển) và "không phải bạn đăng ký thì báo ngay";
//   - lý do nhận thư + đường dẫn chính sách dữ liệu cá nhân;
//   - dòng xem trước (preheader) và bản văn bản thuần đi kèm (renderRegistrationReceivedText).
// Không đưa CCCD / ngày sinh / số điện thoại vào thư (thư có thể bị chuyển tiếp).

// "08:05 ngày 05/12/2026" theo giờ Việt Nam
const fmtVnDateTime = (d) => {
	if (!d) return '';
	const p = Object.fromEntries(
		new Intl.DateTimeFormat('en-GB', {
			timeZone: 'Asia/Ho_Chi_Minh',
			hour: '2-digit',
			minute: '2-digit',
			day: '2-digit',
			month: '2-digit',
			year: 'numeric',
			hourCycle: 'h23',
		})
			.formatToParts(new Date(d))
			.map((x) => [x.type, x.value]),
	);
	return `${p.hour}:${p.minute} ngày ${p.day}/${p.month}/${p.year}`;
};

const AUDIENCE_LABEL = { internal: 'Nhân viên Bệnh viện (nội viện)', external: 'Ngoại viện' };

/**
 * Dữ liệu chung cho bản HTML và bản văn bản thuần.
 * @param {{ fullName?: string | null, courseName?: string | null,
 *   programName?: string | null, coursePeriod?: string | null, audience?: 'internal' | 'external' | null,
 *   submittedAt?: Date | string | null, documents?: string[], failedDocuments?: string[],
 *   consentHash?: string | null, signedAt?: Date | string | null, contact?: string | null,
 *   trackUrl?: string | null, privacyUrl?: string | null, maxAmendments?: number | null,
 *   zaloUrl?: string | null }} info
 */
const registrationReceivedModel = (info) => {
	const submittedAt = info.submittedAt ?? new Date();
	return {
		fullName: String(info.fullName ?? '').trim(),
		submitted: fmtVnDateTime(submittedAt),
		rows: [
			['Khóa đào tạo', info.courseName || ''],
			info.programName ? ['Chương trình', info.programName] : null,
			info.coursePeriod ? ['Thời gian khóa học (dự kiến)', info.coursePeriod] : null,
			AUDIENCE_LABEL[info.audience] ? ['Đối tượng', AUDIENCE_LABEL[info.audience]] : null,
			['Thời điểm nộp', fmtVnDateTime(submittedAt)],
			['Trạng thái', 'Đã tiếp nhận – chờ xét duyệt'],
		].filter(Boolean),
		documents: (info.documents ?? []).filter(Boolean),
		failed: (info.failedDocuments ?? []).filter(Boolean),
		consentHash: info.consentHash || null,
		signed: info.consentHash ? fmtVnDateTime(info.signedAt ?? submittedAt) : '',
		contact: info.contact || null,
		trackUrl: info.trackUrl || null,
		privacyUrl: info.privacyUrl || null,
		maxAmendments: Number(info.maxAmendments) > 0 ? Number(info.maxAmendments) : null,
		audience: info.audience ?? null,
		zaloUrl: info.zaloUrl || null,
	};
};

const SAFETY_LINES = [
	'Trung tâm không bao giờ yêu cầu Anh/Chị cung cấp mã xác minh (OTP), mật khẩu hay chuyển tiền qua điện thoại, tin nhắn hoặc tài khoản cá nhân.',
	'Học phí và tài khoản nộp học phí chỉ được thông báo sau khi Anh/Chị trúng tuyển, trong thư "Thông báo trúng tuyển" của Trung tâm.',
	'Nếu Anh/Chị không thực hiện đăng ký này, vui lòng liên hệ Trung tâm ngay theo thông tin bên dưới.',
];

// Bước tiếp theo theo đối tượng: nội viện đã đính kèm đơn đã ký lúc gửi (2026-12-15), ngoại viện
// mang đơn giấy ngày khai giảng. zaloUrl = nhóm Zalo của lớp (có thì nhắc tham gia ngay).
const nextStepsOf = (m) => [
	...(m.zaloUrl
		? [
				[
					'Tham gia nhóm Zalo của lớp ngay',
					'Trung tâm gửi thông báo khai giảng, lịch học và thay đổi của lớp qua nhóm Zalo — chưa vào nhóm sẽ không nhận được.',
					m.zaloUrl,
				],
			]
		: []),
	[
		'Đối chiếu hồ sơ',
		'Trung tâm kiểm tra thông tin và giấy tờ Anh/Chị đã nộp. Nếu cần bổ sung, Trung tâm sẽ gửi yêu cầu qua địa chỉ email này.',
	],
	[
		'Thông báo kết quả',
		'Đơn được duyệt: Anh/Chị nhận thư "Thông báo trúng tuyển" (lịch khai giảng, nhóm Zalo lớp, học phí, tài khoản đăng nhập hệ thống). Trường hợp lớp đã đủ người hoặc đơn chưa được duyệt, Trung tâm cũng báo qua email này.',
	],
	[
		'Khai giảng',
		m.audience === 'internal'
			? 'Theo thời gian và địa điểm ghi trong thư "Thông báo trúng tuyển".'
			: 'Theo thời gian và địa điểm ghi trong thư "Thông báo trúng tuyển". Anh/Chị mang theo Đơn đăng ký học (bản in, đã ký tay) để nộp cho Trung tâm vào ngày khai giảng.',
	],
];

const preheaderOf = () => 'Trung tâm đã nhận đơn và sẽ báo kết quả xét duyệt qua email này.';

const amendSentence = (m) =>
	`Khi đơn chưa được duyệt, Anh/Chị có thể tự sửa thông tin đã khai tại cùng trang${m.maxAmendments ? ` (tối đa ${m.maxAmendments} lần)` : ''}.`;

const RC = {
	label:
		'padding:8px 12px;border-bottom:1px solid #e5e7eb;font-size:14px;line-height:1.5;color:#4b5563;width:40%;vertical-align:top;',
	value:
		'padding:8px 12px;border-bottom:1px solid #e5e7eb;font-size:14px;line-height:1.5;color:#111827;vertical-align:top;',
	step: 'margin:0 0 10px;font-size:14px;line-height:1.6;',
};

// Xác nhận đã nhận đăng ký khóa đào tạo (HTML) — xem đầu mục.
const renderRegistrationReceivedEmail = (info) => {
	const m = registrationReceivedModel(info);
	const link = (url, text) =>
		url
			? `<a href="${escapeHtml(url)}" target="_blank" style="color:#087c3b;word-break:break-all;">${escapeHtml(text)}</a>`
			: `<strong>${escapeHtml(text)}</strong>`;
	const docs = m.documents.length
		? `<ul style="margin:0;padding-left:18px;">${m.documents.map((d) => `<li>${escapeHtml(d)}</li>`).join('')}</ul>`
		: 'Không có';
	const rows = [...m.rows, ['Giấy tờ đã nhận', null]]
		.map(
			([label, value], i, all) =>
				`<tr><td style="${RC.label}${i === all.length - 1 ? 'border-bottom:0;' : ''}">${escapeHtml(label)}</td><td style="${RC.value}${i === all.length - 1 ? 'border-bottom:0;' : ''}">${value === null ? docs : label === 'Trạng thái' ? `<strong style="color:#92400e;">${escapeHtml(value)}</strong>` : escapeHtml(value)}</td></tr>`,
		)
		.join('');
	const failed = m.failed.length
		? `<div style="margin:12px 0 0;padding:12px 14px;background:#fdf2f8;border:1px solid #f9a8d4;border-radius:8px;font-size:14px;line-height:1.6;color:#831843;">
				<strong>Cần Anh/Chị nộp lại:</strong> hệ thống chưa lưu được ${m.failed.map(escapeHtml).join(', ')}. Đơn đăng ký vẫn đã được ghi nhận — vui lòng nộp lại các giấy tờ này tại trang ${link(m.trackUrl, 'Theo dõi đơn đăng ký')}.
			</div>`
		: '';
	const steps = [
		`<p style="${RC.step}"><strong style="color:#087c3b;">&#10003; Nộp đơn đăng ký</strong> — đã hoàn thành lúc ${escapeHtml(m.submitted)}.</p>`,
		...nextStepsOf(m).map(
			([title, text, url], i) =>
				`<p style="${RC.step}"><strong>${i + 2}. ${escapeHtml(title)}:</strong> ${escapeHtml(text)}${url ? ` ${link(url, url)}` : ''}</p>`,
		),
	].join('\n\t\t\t');
	return renderShell(
		'Xác nhận đã nhận đơn đăng ký',
		`<tr><td style="padding:0 32px 16px;">
			<p style="${LETTER_P}"><strong>Kính gửi Anh/Chị ${escapeHtml(m.fullName)},</strong></p>
			<p style="margin:0;font-size:15px;line-height:1.6;">Trung tâm Đào tạo và Chỉ đạo tuyến – BVHNĐK Nghệ An đã tiếp nhận đơn đăng ký khóa đào tạo của Anh/Chị lúc ${escapeHtml(m.submitted)}.</p>
		</td></tr>
		<tr><td style="padding:8px 32px 28px;">
			<p style="${LETTER_H}">1. Thông tin đơn đăng ký</p>
			<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:8px;border-collapse:separate;">${rows}</table>
			${failed}
			<p style="${LETTER_H}">2. Các bước tiếp theo</p>
			${steps}
			<p style="${LETTER_H}">3. Theo dõi, bổ sung hoặc sửa đơn</p>
			<p style="${LETTER_P}">Vào trang ${link(m.trackUrl, 'Theo dõi đơn đăng ký')} và nhập số CCCD đã khai khi đăng ký để xem trạng thái đơn hoặc nộp bổ sung giấy tờ. ${escapeHtml(amendSentence(m))}</p>${
				m.consentHash
					? `
			<p style="${LETTER_H}">4. Xác nhận điện tử</p>
			<p style="margin:0 0 6px;font-size:14px;line-height:1.6;">Anh/Chị đã xác nhận điện tử bản đăng ký này lúc ${escapeHtml(m.signed)}. Mã xác thực bản ghi (giữ lại thư này để đối chiếu khi cần):</p>
			<p style="margin:0 0 12px;font-family:Consolas,monospace;font-size:12px;word-break:break-all;color:#111827;">${escapeHtml(m.consentHash)}</p>`
					: ''
			}
			<div style="margin:20px 0 0;padding:12px 14px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;font-size:13px;line-height:1.6;color:#374151;">
				<strong>Lưu ý an toàn</strong>
				<ul style="margin:6px 0 0;padding-left:18px;">${SAFETY_LINES.map((l) => `<li style="margin:0 0 4px;">${escapeHtml(l)}</li>`).join('')}</ul>
			</div>
			${letterEnd(m.contact)}
			<p style="margin:20px 0 0;font-size:12px;line-height:1.6;color:#6b7280;">Anh/Chị nhận được thư này vì đã gửi đơn đăng ký khóa đào tạo với địa chỉ email này. Cách Trung tâm xử lý dữ liệu cá nhân của Anh/Chị: ${link(m.privacyUrl, 'Chính sách dữ liệu đăng ký')}.</p>
		</td></tr>`,
		preheaderOf(),
	);
};

/** Bản văn bản thuần của thư xác nhận (cùng nội dung bản HTML). */
const renderRegistrationReceivedText = (info) => {
	const m = registrationReceivedModel(info);
	const out = [
		`Kính gửi Anh/Chị ${m.fullName},`,
		'',
		`Trung tâm Đào tạo và Chỉ đạo tuyến – BVHNĐK Nghệ An đã tiếp nhận đơn đăng ký khóa đào tạo của Anh/Chị lúc ${m.submitted}.`,
		'',
		'1. THÔNG TIN ĐƠN ĐĂNG KÝ',
		...m.rows.map(([k, v]) => `- ${k}: ${v}`),
		`- Giấy tờ đã nhận: ${m.documents.length ? m.documents.join('; ') : 'Không có'}`,
	];
	if (m.failed.length)
		out.push(
			'',
			`CẦN ANH/CHỊ NỘP LẠI: hệ thống chưa lưu được ${m.failed.join(', ')}. Đơn đăng ký vẫn đã được ghi nhận — vui lòng nộp lại tại trang Theo dõi đơn đăng ký${m.trackUrl ? `: ${m.trackUrl}` : ''}.`,
		);
	out.push(
		'',
		'2. CÁC BƯỚC TIẾP THEO',
		`[x] Nộp đơn đăng ký — đã hoàn thành lúc ${m.submitted}.`,
		...nextStepsOf(m).map(
			([title, text, url], i) => `${i + 2}. ${title}: ${text}${url ? ` ${url}` : ''}`,
		),
		'',
		'3. THEO DÕI, BỔ SUNG HOẶC SỬA ĐƠN',
		`Vào trang Theo dõi đơn đăng ký${m.trackUrl ? ` (${m.trackUrl})` : ''} và nhập số CCCD đã khai khi đăng ký để xem trạng thái đơn hoặc nộp bổ sung giấy tờ. ${amendSentence(m)}`,
	);
	if (m.consentHash)
		out.push(
			'',
			'4. XÁC NHẬN ĐIỆN TỬ',
			`Anh/Chị đã xác nhận điện tử bản đăng ký này lúc ${m.signed}. Mã xác thực bản ghi:`,
			m.consentHash,
		);
	out.push('', 'LƯU Ý AN TOÀN', ...SAFETY_LINES.map((l) => `- ${l}`), '');
	if (m.contact) out.push(`Liên hệ hỗ trợ: ${m.contact}`);
	out.push(
		'Trân trọng!',
		'',
		'---',
		`Anh/Chị nhận được thư này vì đã gửi đơn đăng ký khóa đào tạo với địa chỉ email này. Chính sách dữ liệu đăng ký${m.privacyUrl ? `: ${m.privacyUrl}` : ''}.`,
		'Đây là email tự động từ Hệ thống Quản lý NCKH & Đào tạo. Vui lòng không trả lời email này.',
	);
	return out.join('\n');
};

module.exports = {
	renderRegistrationReceivedEmail,
	renderRegistrationReceivedText,
	registrationReceivedModel,
	fmtVnDateTime,
};
