/**
 * certificateRender.js — viết thông tin từng người vào mẫu giấy chứng nhận CME
 * đã chuẩn bị (certificateTemplate.prepareTemplate) → 1 file PDF / người.
 *
 * Font: máy chủ có bản đầy đủ của font trên mẫu (Barlow đóng kèm, hoặc quản trị đặt vào —
 * certificateFonts) thì dùng font đó. Không có, hoặc font đó thiếu ký tự (vd "β") → Inter
 * đóng kèm (assets/fonts, OFL). Font nhúng trong mẫu chỉ là bản rút gọn (thiếu chữ, không
 * có bảng mã) nên các ô không dùng lại được.
 * Ô có chữ nghiêng trên mẫu (Bằng chữ) → nghiêng Inter bằng phép xiên.
 */
const fs = require('fs');
const path = require('path');
const { lazyRequire } = require('../../../utils/lazyRequire');
const { isBold, isSerif } = require('./certificateLayout');
const { renderInk } = require('./certificateTemplate');
const {
	readEmbeddedFonts,
	splitRuns,
	embeddedWidth,
	toCidHex,
	normFontName,
	fullFontPath,
	familyFont,
	serifFont,
} = require('./certificateFonts');

/** @type {typeof import('pdf-lib')} */
const PDFLib = lazyRequire('pdf-lib');
/** @type {any} */
const fontkit = lazyRequire('@pdf-lib/fontkit');

/** @type {Map<string, { bytes: Buffer, chars: Set<number> }>} */
const fullFontFiles = new Map();
const readFullFont = (file) => {
	if (!fullFontFiles.has(file)) {
		const bytes = fs.readFileSync(file);
		fullFontFiles.set(file, { bytes, chars: new Set(fontkit.create(bytes).characterSet) });
	}
	return fullFontFiles.get(file);
};
// Font thiếu dù chỉ 1 ký tự thì in ra ô vuông → cả đoạn dùng font khác
const covers = (file, text) =>
	[...text].every((c) => !c.trim() || readFullFont(file).chars.has(c.codePointAt(0)));

const FONT_DIR = path.join(__dirname, '../../../assets/fonts');
/** @type {{ regular: Buffer, bold: Buffer } | undefined} */
let fontBytes;
const fonts = () =>
	(fontBytes ??= {
		regular: fs.readFileSync(path.join(FONT_DIR, 'Inter-Regular.ttf')),
		bold: fs.readFileSync(path.join(FONT_DIR, 'Inter-Bold.ttf')),
	});

// Màu chữ điền vào = màu dãy chấm của ô trên mẫu (slot.color). Mẫu lưu trước khi
// có slot.color thì dùng xanh lá của nhãn trên mẫu chuẩn.
const FALLBACK_RGB = [0x04 / 255, 0x92 / 255, 0x40 / 255];
// Cỡ chữ tối đa cho các ô thường (dãy chấm trên mẫu hay to hơn nhãn)
const MAX_FIELD_SIZE = 12.5;
// Dòng chữ thường phải nhỏ hơn cỡ này mới vừa 1 dòng → xuống 2 dòng
const MIN_SIZE = 7;
const RIGHT_MARGIN = 40;
// Phôi chỉ có 1 dòng mà chữ phải nhỏ hơn cỡ này mới vừa → xuống 2 dòng (vừa khoảng cách hàng)
const WRAP_SIZE = 10;

// Khoảng hở tối thiểu (pt) giữa chữ điền vào và chữ / khung in sẵn
const CLEARANCE = 2;
// Khoảng trống hẹp hơn mức này = chỗ đặt chữ nằm trên nền ảnh / đường kẻ, không phải sát chữ khác
const MIN_SPAN = 12;
// Chênh độ sáng (0–255) so với nền tại chỗ thì coi là có mực — nền hoa văn nhạt không tính
const INK_CONTRAST = 60;

/**
 * Khoảng ngang còn trống quanh điểm `x` trên dải [y0, y1] của mẫu (toạ độ pt, gốc trên-trái).
 * @param {import('./certificateTemplate').Ink} ink
 */
const freeSpan = (ink, x, y0, y1) => {
	const { width, height, scale, data } = ink;
	const px = (v, max) => Math.min(max - 1, Math.max(0, Math.round(v * scale)));
	const top = px(y0, height);
	const bottom = px(y1, height);
	const start = px(x, width);
	const column = [];
	for (let r = top; r <= bottom; r++) column.push(data[r * width + start]);
	const paper = column.sort((a, b) => a - b)[column.length >> 1];
	const blank = (c) => {
		for (let r = top; r <= bottom; r++) {
			if (Math.abs(data[r * width + c] - paper) > INK_CONTRAST) return false;
		}
		return true;
	};
	let left = start;
	let right = start;
	while (left > 0 && blank(left - 1)) left--;
	while (right < width - 1 && blank(right + 1)) right++;
	return { left: left / scale + CLEARANCE, right: (right + 1) / scale - CLEARANCE };
};

const { creditsInWords, formatCredits } = require('../../../utils/creditWords');

/**
 * Xếp giá trị vào 1–2 dòng của phôi: vừa 1 dòng thì để 1 dòng; người dùng ngắt sẵn ("\n") thì
 * theo đúng chỗ đó; còn lại tự ngắt. Phôi có dòng chấm thứ hai (t.line2): chữ chảy tiếp xuống
 * đó như đoạn văn, tránh để lẻ 1–2 chữ cuối. Không có: 2 dòng đều nhau, nhỏ lại cho vừa 1 hàng.
 * @param {any} t  dòng gốc của phôi
 * @param {any} o  bản sửa
 * @param {number} right  mép phải còn trống
 * @param {number} wrapSize  không có dòng chấm thứ hai: chữ phải nhỏ hơn cỡ này mới xuống 2 dòng
 * @param {(text: string) => number} unitWidth  bề rộng chữ ở cỡ 1
 * @returns {{ size: number, rows: { text: string, x0: number, x1: number, drop: number }[] }}
 */
const layoutBlank = (t, o, right, unitWidth, wrapSize = WRAP_SIZE) => {
	const x1 = t.line2 ? Math.min(t.line2.x1, right) : right;
	// Người dùng dời dòng đầu thì dòng hai dời theo
	const x2 = t.line2 ? o.x0 + t.line2.x0 - t.x0 : o.x0;
	const max = t.line2 ? o.size : Math.min(o.size, wrapSize);
	const sizeFor = (text, x0) => (x1 - x0) / unitWidth(text);

	const words = o.text.split(' ');
	const manual = o.text.includes('\n');
	const pairs = manual
		? [o.text.split('\n')]
		: words.slice(1).map((_, i) => [words.slice(0, i + 1).join(' '), words.slice(i + 1).join(' ')]);
	const single = manual ? 0 : sizeFor(o.text, o.x0);
	if (single >= max || !pairs.length) {
		return {
			size: Math.min(single, o.size),
			rows: [{ text: o.text, x0: o.x0, x1, drop: 0 }],
		};
	}
	const fits = pairs.map((p) => ({ p, size: Math.min(sizeFor(p[0], o.x0), sizeFor(p[1], x2)) }));
	const flow = t.line2 ? fits.filter((f) => f.size >= max) : [];
	const best =
		flow.filter((f) => f.p[1].split(' ').length >= 3).pop() ??
		flow.pop() ??
		fits.reduce((a, b) => (b.size > a.size ? b : a));
	const size = Math.min(best.size, max);
	// Không có dòng chấm thứ hai: nâng dòng đầu lên chút cho cả cụm cân với nhãn
	const drops = t.line2 ? [0, t.line2.baseline - t.baseline] : [-0.4 * size, 0.75 * size];
	return {
		size,
		rows: best.p.map((text, i) => ({ text, x0: i ? x2 : o.x0, x1, drop: drops[i] })),
	};
};

/**
 * Giá trị từng ô từ dữ liệu 1 người.
 * @param {{ so?: string|null, title_prefix?: string|null, full_name: string, dob?: string|null,
 *   organization?: string|null, role?: string|null, credits?: number|null }} p
 */
const fieldValues = (p) => ({
	so: p.so || '',
	name: [p.title_prefix, p.full_name].filter(Boolean).join(' '),
	dob: p.dob || '',
	organization: p.organization || '',
	role: p.role || '',
	credits: formatCredits(p.credits),
	credits_text: creditsInWords(p.credits),
});

/**
 * Tải mẫu 1 lần, sinh PDF cho từng người.
 * @param {Buffer} templatePdf
 * @param {{ page: { width: number, height: number }, slots: Record<string, any>,
 *   texts?: any[], text_overrides?: Record<string, any> }} meta
 */
const createRenderer = async (templatePdf, meta) => {
	const { PDFDocument, StandardFonts, rgb, degrees } = PDFLib;
	const colorOf = (s) => {
		const [r, g, b] = Array.isArray(s.color) && s.color.length === 3 ? s.color : FALLBACK_RGB;
		return rgb(r, g, b);
	};
	const { regular, bold } = fonts();
	const {
		PDFHexString,
		PDFRef,
		pushGraphicsState,
		popGraphicsState,
		beginText,
		endText,
		setFillingRgbColor,
		setFontAndSize,
		setTextMatrix,
		showText,
		setStrokingRgbColor,
		setLineWidth,
		setTextRenderingMode,
		TextRenderingMode,
	} = PDFLib;
	const rgbOf = (c) =>
		Array.isArray(c) && c.length === 3
			? rgb(c[0], c[1], c[2])
			: rgb(FALLBACK_RGB[0], FALLBACK_RGB[1], FALLBACK_RGB[2]);
	// Font nhúng của mẫu — đọc 1 lần; số object giống nhau ở mọi lần load cùng bytes
	const embFonts = readEmbeddedFonts(await PDFDocument.load(templatePdf));
	const ink = await renderInk(templatePdf);
	const pageW = meta.page.width;

	// Chỗ bắt đầu / kết thúc của các ô và dòng sẽ in — 2 ô cạnh nhau trên 1 hàng không viết lấn sang nhau
	const placed = [
		...Object.values(meta.slots)
			.filter((s) => !s.hidden)
			.map((s) => {
				const { x0, x1 } = s.align === 'center' ? s.box : { x0: s.x, x1: s.x1 };
				return { ref: s, x0, x1, baseline: s.baseline };
			}),
		...Object.values(meta.text_overrides || {})
			.filter((o) => o.text)
			.map((o) => ({ ref: o, x0: o.x0, x1: o.x1, baseline: o.baseline })),
	];
	/**
	 * Khoảng được phép viết của ô / dòng `ref`, không chạm chữ in sẵn, khung và ô khác.
	 * `safe`: khung [x0, x1] là chỗ dò được trên mẫu nên chắc chắn không có chữ — mực gặp trong đó là
	 * hoa văn nền, không thu nhỏ chữ vì nó.
	 * @param {{ ref: any, x0: number, x1: number, center: boolean, baseline: number, size: number, safe: boolean }} a
	 * @param {number} [up]  số hàng nới lên / xuống (bội số cỡ chữ) khi xếp 2 dòng
	 * @param {number} [down]
	 */
	const roomFor = ({ ref, x0, x1, center, baseline, size, safe }, up = 0, down = 0) => {
		const x = center ? (x0 + x1) / 2 : x0;
		const free = freeSpan(ink, x, baseline - (0.8 + up) * size, baseline + (0.25 + down) * size);
		if (safe) {
			free.left = Math.min(free.left, x0 + 2 * CLEARANCE);
			free.right = Math.max(free.right, x1 - 2 * CLEARANCE);
		}
		for (const p of placed) {
			if (p.ref === ref || Math.abs(p.baseline - baseline) > size * 0.8) continue;
			if (p.x0 > x) free.right = Math.min(free.right, p.x0 - CLEARANCE);
			else if (p.x1 < x) free.left = Math.max(free.left, p.x1 + CLEARANCE);
		}
		const left = center ? Math.max(free.left, Math.min(x0, RIGHT_MARGIN)) : x0;
		const right = Math.min(free.right, Math.max(x1, pageW - RIGHT_MARGIN));
		return right - left < MIN_SPAN ? { left: x0, right: x1 } : { left, right };
	};
	/**
	 * Xếp chữ căn trái vào chỗ trống: 1 dòng, hoặc 2 dòng khi phía trên và dưới cũng trống.
	 * @param {any} t  dòng gốc (line2 nếu phôi có dòng chấm thứ hai)
	 */
	const layoutLeft = (t, o, area, unitWidth, wrapSize) => {
		let { right } = roomFor(area);
		if (t.line2) {
			const drop = t.line2.baseline - t.baseline;
			right = Math.min(right, roomFor({ ...area, baseline: area.baseline + drop }).right);
			return layoutBlank(t, o, right, unitWidth);
		}
		const size = Math.min(o.size, wrapSize);
		const canWrap = roomFor({ ...area, size, safe: false }, 0.4, 0.75).right >= right - 1;
		return layoutBlank(t, o, right, unitWidth, canWrap || o.text.includes('\n') ? wrapSize : 0);
	};

	/** @param {ReturnType<typeof fieldValues>} values */
	return async (values) => {
		const doc = await PDFDocument.load(templatePdf);
		doc.registerFontkit(fontkit);
		const fReg = await doc.embedFont(regular, { subset: true });
		const fBold = await doc.embedFont(bold, { subset: true });
		/** @type {Map<string, import('pdf-lib').PDFFont>} */
		const stdFonts = new Map();
		const stdFont = async (name) => {
			if (!stdFonts.has(name)) stdFonts.set(name, await doc.embedFont(name));
			return stdFonts.get(name);
		};
		const page = doc.getPage(0);
		// Gắn font nhúng vào Resources của trang (1 lần / font / tài liệu) → tên dùng trong Tf
		const fontKeys = new Map();
		// Font đầy đủ: nhúng (subset) 1 lần / tài liệu
		const fullEmbeds = new Map();
		const embedFull = async (file) => {
			if (!fullEmbeds.has(file)) {
				fullEmbeds.set(file, await doc.embedFont(readFullFont(file).bytes, { subset: true }));
			}
			return fullEmbeds.get(file);
		};
		const fallbackKey = (f) => {
			if (!fontKeys.has(f)) fontKeys.set(f, page.node.newFontDictionary(f.name, f.ref));
			return fontKeys.get(f);
		};
		const fontKey = (emb) => {
			if (!fontKeys.has(emb.name)) {
				const ref = PDFRef.of(emb.ref.objectNumber, emb.ref.generationNumber);
				fontKeys.set(emb.name, page.node.newFontDictionary('CertTpl', ref));
			}
			return fontKeys.get(emb.name);
		};
		const box = page.getCropBox();
		// Font có chân (Times...) theo kiểu đậm / nghiêng; máy chủ chưa có font → null
		const serifFor = async (bold, italic) => {
			const sf = serifFont(bold, italic);
			return sf ? { font: await embedFull(sf.path), italic: sf.italic } : null;
		};

		for (const [key, s] of Object.entries(meta.slots)) {
			if (s.hidden) continue; // người dùng tắt ô này ở màn chỉnh vị trí
			let text = String(values[key] ?? '')
				.replace(/\s+/g, ' ')
				.trim();
			// Chữ in kèm sau giá trị: đuôi "/C33.01" của số giấy, hoặc người dùng tự đặt. Đuôi vốn in sẵn
			// trên mẫu (")", "giờ tín chỉ)") thì vẫn phải còn khi ô trống
			if (s.suffix)
				text = text ? text + s.suffix : s.suffixBox && key !== 'so' ? s.suffix.trim() : '';
			if (!text) continue;

			const bold = isBold(key, s);
			let font = bold ? fBold : fReg;
			// Inter không có bản nghiêng → xiên
			let skew = !!s.italic;
			if (isSerif(key, s)) {
				const sf = await serifFor(bold, !!s.italic);
				if (sf) {
					font = sf.font;
					skew = !!s.italic && !sf.italic;
				} else if (/^[\x20-\x7e]*$/.test(text)) {
					// Chưa có font Times đầy đủ: chữ ASCII (số giấy...) dùng Times chuẩn của PDF
					font = await stdFont(
						bold && s.italic
							? StandardFonts.TimesRomanBoldItalic
							: bold
								? StandardFonts.TimesRomanBold
								: s.italic
									? StandardFonts.TimesRomanItalic
									: StandardFonts.TimesRoman,
					);
					skew = false;
				}
			} else {
				const own = familyFont(s.face, bold, !!s.italic);
				if (own && covers(own.path, text)) {
					font = await embedFull(own.path);
					skew = !!s.italic && !own.italic;
				}
			}
			// textSize: cỡ đã chỉnh / tính lúc dò; mẫu lưu trước đó thì suy như cũ
			const max =
				s.textSize ?? (key === 'name' || key === 'so' ? s.size : Math.min(s.size, MAX_FIELD_SIZE));
			// Chữ xiên nghiêng đầu ra quá bề rộng tính được một chút
			const unitWidth = (str) => font.widthOfTextAtSize(str, 1) + (skew ? 0.15 : 0);
			const center = s.align === 'center';
			const { x0, x1 } = center ? s.box : { x0: s.x + (key === 'so' ? 0 : 1), x1: s.x1 };
			const safe = !s.edited && !s.added;
			const area = { ref: s, x0, x1, center, baseline: s.baseline, size: max, safe };
			let size;
			let rows;
			if (center) {
				const { left, right } = roomFor(area);
				size = Math.min(max, (right - left) / unitWidth(text));
				const w = unitWidth(text) * size;
				rows = [{ text, x0: Math.min(Math.max((x0 + x1 - w) / 2, left), right - w), drop: 0 }];
			} else {
				// Số giấy, số tín chỉ luôn nằm trên 1 dòng
				const wrapSize = /^(so|credits|credits_text|dob)$/.test(key) ? 0 : WRAP_SIZE;
				({ size, rows } = layoutLeft({}, { text, size: max, x0 }, area, unitWidth, wrapSize));
			}
			for (const row of rows) {
				page.drawText(row.text, {
					x: box.x + row.x0,
					y: box.y + box.height - s.baseline - row.drop,
					size,
					font,
					color: colorOf(s),
					...(skew ? { ySkew: degrees(12) } : {}),
				});
			}
		}

		// Dòng chữ in sẵn người dùng đã sửa (dòng gốc đã bị xoá khỏi mẫu): in bằng CHÍNH
		// font nhúng của dòng gốc (certificateFonts) cho khớp mẫu; ký tự mẫu không có thì
		// đoạn đó dùng Inter. Giữ cỡ, màu, đậm/nghiêng của dòng gốc.
		for (const [id, o] of Object.entries(meta.text_overrides || {})) {
			const t = (meta.texts || []).find((x) => x.id === id);
			if (!t || !o.text) continue;
			// Kiểu chữ: người dùng chọn (dòng nét vẽ) hoặc theo dòng gốc
			const bold = o.bold ?? !!t.bold;
			const italic = o.italic ?? !!t.italic;
			// Ưu tiên font ĐẦY ĐỦ đặt sẵn (in được mọi ký tự) → font nhúng của mẫu → Inter.
			// Dòng nét vẽ không có font gốc: chọn có chân → font Times đặt sẵn (nếu có).
			const ownPath = t.font ? fullFontPath(normFontName(t.font)) : null;
			const fullPath = ownPath && covers(ownPath, o.text) ? ownPath : null;
			const serif = !fullPath && o.serif ? await serifFor(bold, italic) : null;
			const full = fullPath ? await embedFull(fullPath) : (serif?.font ?? null);
			// Phôi chưa điền: font nhúng chỉ có vài chữ của nhãn → in cả đoạn bằng Inter như các ô
			const emb = full || !t.font || t.blank ? undefined : embFonts.get(normFontName(t.font));
			const fallback = full || (bold ? fBold : fReg);
			const widthAt = (text, size) =>
				splitRuns(text, emb).reduce(
					(w, r) =>
						w +
						(r.embedded
							? embeddedWidth(emb, r.text, size)
							: fallback.widthOfTextAtSize(r.text, size)),
					0,
				);
			const center = o.align === 'center';
			const unitWidth = (str) => widthAt(str, 1) + (italic ? 0.15 : 0);
			const { x0: left0, x1: right0, baseline } = o;
			const safe = left0 === t.x0 && right0 <= t.x1 && baseline === t.baseline;
			const area = { ref: o, x0: left0, x1: right0, center, baseline, size: o.size, safe };
			let size;
			let rows;
			if (center && !t.line2) {
				const { left, right } = roomFor(area);
				size = Math.min(o.size, (right - left) / unitWidth(o.text));
				const w = unitWidth(o.text) * size;
				const x0 = Math.min(Math.max((o.x0 + o.x1 - w) / 2, left), right - w);
				rows = [{ text: o.text, x0, x1: x0 + w, drop: 0 }];
			} else {
				({ size, rows } = layoutLeft(t, o, area, unitWidth, t.blank ? WRAP_SIZE : MIN_SIZE));
			}
			const color = colorOf(o.color ? o : t);
			// Viền mảnh cùng màu như dòng gốc (mẫu dùng để chữ dày hơn) — Tr 2 = tô + viền
			const ol = t.outline;
			const olColor = ol ? rgbOf(ol.color) : null;
			for (const row of rows) {
				const w = widthAt(row.text, size);
				let x = box.x + (o.align === 'center' ? (row.x0 + row.x1) / 2 - w / 2 : row.x0);
				const y = box.y + box.height - o.baseline - row.drop;
				for (const r of splitRuns(row.text, emb)) {
					const useEmb = r.embedded;
					const key = useEmb ? fontKey(emb) : fallbackKey(fallback);
					const hex = useEmb ? PDFHexString.of(toCidHex(emb, r.text)) : fallback.encodeText(r.text);
					// Inter / font thiếu bản nghiêng — xiên khi cần chữ nghiêng
					const fakeItalic = full ? !!serif && italic && !serif.italic : italic;
					const skew = !useEmb && fakeItalic ? Math.tan((12 * Math.PI) / 180) : 0;
					page.pushOperators(
						pushGraphicsState(),
						beginText(),
						setFillingRgbColor(color.red, color.green, color.blue),
						...(ol
							? [
									setStrokingRgbColor(olColor.red, olColor.green, olColor.blue),
									setLineWidth(ol.width),
									setTextRenderingMode(TextRenderingMode.FillAndOutline),
								]
							: []),
						setFontAndSize(key, size),
						setTextMatrix(1, 0, skew, 1, x, y),
						showText(hex),
						endText(),
						popGraphicsState(),
					);
					x += useEmb ? embeddedWidth(emb, r.text, size) : fallback.widthOfTextAtSize(r.text, size);
				}
			}
		}
		return Buffer.from(await doc.save());
	};
};

module.exports = {
	createRenderer,
	fieldValues,
	creditsInWords,
	formatCredits,
	_test: { layoutBlank },
};
