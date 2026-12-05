// Bản văn bản thuần (text/plain) dựng từ HTML của thư — gửi kèm multipart/alternative cho thư
// nào không tự viết bản văn bản. Thư chỉ có HTML bị bộ lọc thư rác (Gmail, Outlook) trừ điểm,
// và ứng dụng thư chỉ đọc văn bản / trình đọc màn hình không hiện được.
// Chỉ nhắm các mẫu thư của hệ thống (bảng + style inline), không phải trình chuyển HTML tổng quát.

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

const decodeEntities = (s) =>
	s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
		if (e[0] === '#') {
			const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
			// Ký tự điều khiển / khoảng trắng đặc biệt (đệm preheader &#8199;&#847;) ⇒ bỏ
			if (!Number.isFinite(code) || code < 32 || code === 847 || code === 8199) return ' ';
			try {
				return String.fromCodePoint(code);
			} catch {
				return ' ';
			}
		}
		return NAMED[e.toLowerCase()] ?? m;
	});

// Đoạn văn / tiêu đề cách nhau một dòng trống; khối khác chỉ xuống dòng. </li> không tính:
// <li> kế tiếp đã xuống dòng, </ul> kết thúc danh sách.
const PARA_END = /<\/(p|h[1-6]|table|ul|ol|blockquote)\s*>/gi;
const BLOCK_END = /<\/(div|tr)\s*>/gi;

/**
 * @param {string | null | undefined} html
 * @returns {string | undefined} undefined khi không có HTML
 */
const htmlToText = (html) => {
	if (!html) return undefined;
	let s = String(html)
		.replace(/<!--[\s\S]*?-->/g, '')
		.replace(/<(style|script|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
		// Khối ẩn (dòng xem trước — preheaderHtml): không lồng thẻ cùng loại bên trong
		.replace(/<(div|span)\b[^>]*display\s*:\s*none[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
		// white-space: pre-line / pre-wrap: xuống dòng trong mã nguồn là xuống dòng thật
		.replace(
			/<(p|div|td|span)\b([^>]*white-space\s*:\s*pre-(?:line|wrap)[^>]*)>([\s\S]*?)<\/\1\s*>/gi,
			(_m, tag, attrs, inner) => `<${tag}${attrs}>${inner.replace(/\r?\n/g, '<br>')}</${tag}>`,
		);
	// Liên kết: "chữ (địa chỉ)"; chữ trùng địa chỉ thì chỉ địa chỉ
	s = s.replace(
		/<a\b[^>]*?href\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a\s*>/gi,
		(_m, _q, href, inner) => {
			const url = decodeEntities(href).trim();
			const label = decodeEntities(inner.replace(/<[^>]+>/g, ''))
				.replace(/\s+/g, ' ')
				.trim();
			if (!/^(https?:|mailto:)/i.test(url)) return label;
			const bare = url.replace(/^mailto:/i, '');
			return !label || label === url || label === bare ? bare : `${label} (${bare})`;
		},
	);
	s = s
		// Mã nguồn thụt lề / xuống dòng không mang nghĩa (pre-line đã đổi thành <br> ở trên)
		.replace(/\s+/g, ' ')
		.replace(/<br\s*\/?>/gi, '\n')
		.replace(/<li\b[^>]*>/gi, '\n- ')
		.replace(/<hr\b[^>]*>/gi, '\n')
		// Mở đoạn ngay sau chữ / nút (vd "Đặt lại mật khẩu" rồi <p>Nếu nút…) ⇒ sang dòng mới
		.replace(/<(p|h[1-6])\b[^>]*>/gi, '\n')
		.replace(PARA_END, '\n\n')
		.replace(BLOCK_END, '\n')
		.replace(/<\/t[dh]\s*>/gi, ' ')
		.replace(/<[^>]+>/g, '');
	return decodeEntities(s)
		.split('\n')
		.map((l) => l.replace(/[ \t\u00a0]+/g, ' ').trim())
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
};

module.exports = { htmlToText };
