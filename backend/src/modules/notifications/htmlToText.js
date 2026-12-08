// Bản văn bản thuần (text/plain) dựng từ HTML của thư — gửi kèm multipart/alternative cho thư
// nào không tự viết bản văn bản. Thư chỉ có HTML bị bộ lọc thư rác (Gmail, Outlook) trừ điểm,
// và ứng dụng thư chỉ đọc văn bản / trình đọc màn hình không hiện được.
// Chỉ nhắm các mẫu thư của hệ thống (bảng + style inline), không phải trình chuyển HTML tổng quát.
//
// Quét tuần tự một lượt (tìm '<' / '>' bằng indexOf), không xoá thẻ bằng chuỗi replace(regex):
// thời gian tuyến tính theo độ dài thư (CodeQL: regex đa thức, lọc thẻ nhiều ký tự không trọn).
// Kết quả là văn bản thuần, không bao giờ được hiển thị như HTML.

const NBSP = String.fromCharCode(0xa0);
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: NBSP };

const decodeEntities = (s) =>
	s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,8});/gi, (m, e) => {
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

// Nội dung bỏ hẳn (không phải chữ của thư)
const SKIP_CONTENT = new Set(['style', 'script', 'head', 'title']);
// Đóng đoạn văn / tiêu đề / bảng / danh sách ⇒ một dòng trống; khối khác chỉ xuống dòng.
// </li> không tính: <li> kế tiếp đã xuống dòng, </ul> kết thúc danh sách.
const PARA = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'table', 'ul', 'ol', 'blockquote']);
const BLOCK = new Set(['div', 'tr']);
const VOID = new Set(['br', 'hr', 'img', 'meta', 'link', 'input', 'col', 'wbr']);
const LIST = new Set(['ul', 'ol']);
// Dấu thụt đầu dòng của mục danh sách con: ký tự riêng (vùng dùng riêng Unicode) để bước gọn
// khoảng trắng / trim cuối hàm không xoá; đổi thành 2 dấu cách sau cùng.
const INDENT = String.fromCharCode(0xe000);

const isLetter = (c) => (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z');

/** "<tên thuộc tính…>" ⇒ { name, closing, attrs, selfClosing } */
const parseTag = (raw) => {
	const closing = raw[0] === '/';
	const i = closing ? 1 : 0;
	let j = i;
	while (j < raw.length && /[a-zA-Z0-9]/.test(raw[j])) j++;
	return {
		name: raw.slice(i, j).toLowerCase(),
		closing,
		attrs: raw.slice(j),
		selfClosing: raw.endsWith('/'),
	};
};

// Giá trị thuộc tính (nháy kép / nháy đơn / không nháy) — chỉ 2 thuộc tính cần đọc
const ATTR_RE = {
	href: /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i,
	style: /(?:^|\s)style\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i,
};
const attrOf = (attrs, name) => {
	const m = ATTR_RE[name].exec(attrs);
	return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
};
const styleHas = (attrs, re) => re.test(attrOf(attrs, 'style') ?? '');
const HIDDEN_RE = /display\s*:\s*none/i;
const PRE_RE = /white-space\s*:\s*pre-(?:line|wrap)/i;

/** Liên kết: "chữ (địa chỉ)"; chữ trùng địa chỉ thì chỉ địa chỉ; không phải http/mailto thì chỉ chữ. */
const linkText = (href, label) => {
	const url = decodeEntities(href).trim();
	const text = label.replace(/\s+/g, ' ').trim();
	if (!/^(https?:|mailto:)/i.test(url)) return text;
	const bare = url.replace(/^mailto:/i, '');
	return !text || text === url || text === bare ? bare : `${text} (${bare})`;
};

/**
 * @param {string | null | undefined} html
 * @returns {string | undefined} undefined khi không có HTML
 */
const htmlToText = (html) => {
	if (!html) return undefined;
	const s = String(html);
	const lower = s.toLowerCase();
	const out = [];
	/** Phần tử đang mở: pre = trong vùng white-space: pre-line / pre-wrap */
	const stack = [];
	/** Đang trong khối ẩn (dòng xem trước — preheaderHtml): tên thẻ + độ lồng */
	let hidden = null;
	/** Đang trong <a href>: địa chỉ + vị trí bắt đầu chữ của liên kết trong out */
	let link = null;
	const pre = () => stack.length > 0 && stack[stack.length - 1].pre;

	const emitText = (text) => {
		if (!text || hidden) return;
		const t = pre()
			? text.replace(/\r?\n/g, '\n').replace(/[ \t\f\r]+/g, ' ')
			: text.replace(/\s+/g, ' ');
		out.push(decodeEntities(t));
	};

	let i = 0;
	while (i < s.length) {
		const lt = s.indexOf('<', i);
		if (lt < 0) {
			emitText(s.slice(i));
			break;
		}
		emitText(s.slice(i, lt));
		if (s.startsWith('<!--', lt)) {
			const end = s.indexOf('-->', lt + 4);
			i = end < 0 ? s.length : end + 3;
			continue;
		}
		const next = s[lt + 1] ?? '';
		if (next !== '/' && next !== '!' && next !== '?' && !isLetter(next)) {
			emitText('<');
			i = lt + 1;
			continue;
		}
		const gt = s.indexOf('>', lt + 1);
		if (gt < 0) break; // thẻ hở cuối chuỗi: bỏ
		i = gt + 1;
		if (next === '!' || next === '?') continue; // <!DOCTYPE>, <?xml?>
		const tag = parseTag(s.slice(lt + 1, gt).trim());
		if (!tag.name) continue;

		if (hidden) {
			if (tag.name === hidden.name && !VOID.has(tag.name) && !tag.selfClosing)
				hidden.depth += tag.closing ? -1 : 1;
			if (hidden.depth === 0) hidden = null;
			continue;
		}

		if (tag.closing) {
			// Danh sách con (trong <li>) đóng: chỉ xuống dòng, không chen dòng trống giữa danh sách cha
			if (LIST.has(tag.name) && stack.some((e, k) => e.name === 'li' && k < stack.length - 1))
				out.push('\n');
			else if (PARA.has(tag.name)) out.push('\n\n');
			else if (BLOCK.has(tag.name)) out.push('\n');
			else if (tag.name === 'td' || tag.name === 'th') out.push(' ');
			else if (tag.name === 'a' && link) {
				const label = out.splice(link.start).join('');
				out.push(linkText(link.href, label));
				link = null;
			}
			const at = stack.map((e) => e.name).lastIndexOf(tag.name);
			if (at >= 0) stack.length = at;
			continue;
		}

		if (SKIP_CONTENT.has(tag.name)) {
			const end = lower.indexOf(`</${tag.name}`, i);
			const close = end < 0 ? -1 : s.indexOf('>', end);
			i = close < 0 ? s.length : close + 1;
			continue;
		}
		const isVoid = VOID.has(tag.name) || tag.selfClosing;
		if (!isVoid && styleHas(tag.attrs, HIDDEN_RE)) {
			hidden = { name: tag.name, depth: 1 };
			continue;
		}
		if (tag.name === 'br' || tag.name === 'hr') out.push('\n');
		// Mục của danh sách con thụt vào theo cấp (trước in "- Ngày khai giảng:" rồi "- Học viên…"
		// ngang hàng, đọc như mục cha bỏ trống)
		else if (tag.name === 'li') {
			const level = stack.filter((e) => LIST.has(e.name)).length;
			out.push(`\n${INDENT.repeat(Math.max(0, level - 1))}- `);
		}
		// Mở đoạn ngay sau chữ / nút (vd "Đặt lại mật khẩu" rồi <p>Nếu nút…) ⇒ sang dòng mới
		else if (tag.name === 'p' || /^h[1-6]$/.test(tag.name)) out.push('\n');
		else if (tag.name === 'a' && !link) {
			const href = attrOf(tag.attrs, 'href');
			if (href !== null) link = { href, start: out.length };
		}
		if (!isVoid) stack.push({ name: tag.name, pre: pre() || styleHas(tag.attrs, PRE_RE) });
	}
	// <a> không đóng: giữ chữ như thường
	return out
		.join('')
		.split('\n')
		.map((l) =>
			l
				.split(NBSP)
				.join(' ')
				.replace(/[ \t]+/g, ' ')
				.trim()
				.split(INDENT)
				.join('  '),
		)
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
};

module.exports = { htmlToText };
