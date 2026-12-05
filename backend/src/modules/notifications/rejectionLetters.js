// Thư báo kết quả KHÔNG thuận lợi của Trung tâm Đào tạo & CĐT, cùng văn phong / khung với thư
// xác nhận đăng ký và thư trúng tuyển ("Kính gửi Anh/Chị", mục đánh số, "Liên hệ hỗ trợ"):
//   - renderEnrollmentRejectedEmail: đơn đăng ký khóa đào tạo không được duyệt (hoặc bị hủy
//     duyệt) — courseEnrollmentService.decideEnrollment;
//   - renderDocumentRejectedEmail: một giấy tờ trong hồ sơ bị từ chối, cần nộp lại —
//     traineeRecordService.reviewDocument.
// Lý do do cán bộ nhập (ghi chú duyệt) in nguyên văn; không có thì nói rõ là liên hệ để biết
// thêm, không để trống. Bản văn bản thuần do mailService dựng từ HTML.
// Không đưa CCCD / ngày sinh vào thư (thư có thể bị chuyển tiếp).
const { renderShell, escapeHtml, letterParts } = require('./mailService');

const { codeBox, P, H, end: letterEnd } = letterParts;

const UL = 'margin:0 0 4px;padding-left:22px;font-size:15px;line-height:1.6;';
const LI = 'margin:0 0 6px;';
const li = (html) => `<li style="${LI}">${html}</li>`;
const REASON_BOX =
	'margin:0 0 4px;padding:12px 14px;background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;font-size:15px;line-height:1.6;white-space:pre-line;';
const NO_REASON =
	'Trung tâm chưa ghi lý do cụ thể. Anh/Chị vui lòng liên hệ Trung tâm theo thông tin bên dưới để được giải thích.';

const reasonBlock = (reason) => {
	const r = String(reason ?? '').trim();
	return `<p style="${REASON_BOX}">${escapeHtml(r || NO_REASON)}</p>`;
};
const link = (url, text) =>
	url
		? `<a href="${escapeHtml(url)}" target="_blank" style="color:#087c3b;word-break:break-all;">${escapeHtml(text)}</a>`
		: `<strong>${escapeHtml(text)}</strong>`;
const courseLabel = (courseName, programName) =>
	`<strong>${escapeHtml(courseName || '')}</strong>${programName ? ` (chương trình ${escapeHtml(programName)})` : ''}`;
const greeting = (fullName) =>
	`<p style="${P}"><strong>Kính gửi Anh/Chị${fullName ? ` ${escapeHtml(String(fullName).trim())}` : ''},</strong></p>`;

/**
 * Đơn đăng ký khóa đào tạo không được duyệt.
 * @param {{ fullName?: string | null, courseName?: string | null, programName?: string | null,
 *   code?: string | null, reason?: string | null, withdrawn?: boolean, contact?: string | null }} info
 *   code = mã đăng ký (đơn nộp qua cổng công khai), không có thì bỏ ô mã;
 *   withdrawn = đơn đã duyệt rồi bị hủy duyệt.
 */
const renderEnrollmentRejectedEmail = (info) => {
	const heading = info.withdrawn
		? 'Thông báo hủy kết quả duyệt đơn đăng ký'
		: 'Thông báo kết quả xét duyệt đơn đăng ký';
	const lead = info.withdrawn
		? `Trung tâm Đào tạo và Chỉ đạo tuyến – BVHNĐK Nghệ An trân trọng thông báo: kết quả duyệt đơn đăng ký khóa đào tạo ${courseLabel(info.courseName, info.programName)} của Anh/Chị đã được <strong>hủy</strong>, Anh/Chị không còn trong danh sách học viên của khóa.`
		: `Trung tâm Đào tạo và Chỉ đạo tuyến – BVHNĐK Nghệ An cảm ơn Anh/Chị đã quan tâm và đăng ký khóa đào tạo ${courseLabel(info.courseName, info.programName)}. Trung tâm rất tiếc phải thông báo: đơn đăng ký của Anh/Chị <strong>chưa được duyệt</strong> trong đợt này.`;
	return renderShell(
		heading,
		`<tr><td style="padding:0 32px ${info.code ? '20px' : '8px'};">
			${greeting(info.fullName)}
			<p style="margin:0;font-size:15px;line-height:1.6;">${lead}</p>
			${info.code ? `<p style="margin:12px 0 0;font-size:15px;line-height:1.6;">Mã đăng ký:</p>` : ''}
		</td></tr>
		${info.code ? codeBox(info.code) : ''}
		<tr><td style="padding:${info.code ? '20px' : '0'} 32px 28px;">
			<p style="${H}">1. Lý do</p>
			${reasonBlock(info.reason)}
			<p style="${H}">2. Anh/Chị có thể</p>
			<ul style="${UL}">
				${li('Liên hệ Trung tâm nếu cần giải thích thêm hoặc cho rằng kết quả chưa đúng (vui lòng nêu mã đăng ký nếu có).')}
				${li('Đăng ký lại ở đợt / khóa sau khi đáp ứng đủ điều kiện.')}
			</ul>
			${letterEnd(info.contact)}
		</td></tr>`,
		info.withdrawn
			? 'Kết quả duyệt đơn đăng ký khóa đào tạo của Anh/Chị đã được hủy.'
			: 'Kết quả xét duyệt đơn đăng ký khóa đào tạo của Anh/Chị.',
	);
};

/**
 * Một giấy tờ trong hồ sơ bị từ chối — cần nộp lại.
 * @param {{ fullName?: string | null, docLabel?: string | null, courseName?: string | null,
 *   code?: string | null, reason?: string | null, resubmitUrl?: string | null,
 *   resubmitText?: string | null, contact?: string | null }} info
 *   code / courseName: giấy tờ thuộc đơn đăng ký khóa (nộp qua cổng công khai), không có thì bỏ;
 *   resubmitUrl / resubmitText: nơi nộp lại (trang Theo dõi đơn đăng ký hoặc Hồ sơ cá nhân).
 */
const renderDocumentRejectedEmail = (info) => {
	const doc = info.docLabel ? `<strong>${escapeHtml(info.docLabel)}</strong>` : 'một giấy tờ';
	const where = info.courseName
		? ` trong đơn đăng ký khóa đào tạo <strong>${escapeHtml(info.courseName)}</strong>`
		: ' trong hồ sơ học viên';
	const page = link(info.resubmitUrl, info.resubmitText || 'Theo dõi đơn đăng ký');
	return renderShell(
		'Yêu cầu nộp lại giấy tờ',
		`<tr><td style="padding:0 32px ${info.code ? '20px' : '8px'};">
			${greeting(info.fullName)}
			<p style="margin:0;font-size:15px;line-height:1.6;">Trung tâm Đào tạo và Chỉ đạo tuyến – BVHNĐK Nghệ An đã kiểm tra hồ sơ của Anh/Chị. Giấy tờ ${doc}${where} <strong>chưa đạt yêu cầu</strong> và cần được nộp lại.</p>
			${info.code ? `<p style="margin:12px 0 0;font-size:15px;line-height:1.6;">Mã đăng ký:</p>` : ''}
		</td></tr>
		${info.code ? codeBox(info.code) : ''}
		<tr><td style="padding:${info.code ? '20px' : '0'} 32px 28px;">
			<p style="${H}">1. Lý do</p>
			${reasonBlock(info.reason)}
			<p style="${H}">2. Cách nộp lại</p>
			<ul style="${UL}">
				${li(`Vào trang ${page}${info.code ? ' và nhập số CCCD đã khai khi đăng ký' : ''}, chọn nộp lại ${doc}.`)}
				${li('File cần rõ nét, đủ trang, đúng loại giấy tờ (PDF hoặc ảnh).')}
				${info.code ? li('Đơn đăng ký của Anh/Chị vẫn được giữ — chỉ cần nộp lại giấy tờ này để Trung tâm tiếp tục xét duyệt.') : ''}
			</ul>
			${letterEnd(info.contact)}
		</td></tr>`,
		`${info.docLabel || 'Giấy tờ'} trong hồ sơ của Anh/Chị cần nộp lại.`,
	);
};

module.exports = { renderEnrollmentRejectedEmail, renderDocumentRejectedEmail, NO_REASON };
