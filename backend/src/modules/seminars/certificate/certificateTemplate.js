/**
 * certificateTemplate.js — chuẩn bị mẫu giấy chứng nhận CME (PDF thiết kế sẵn: trang
 * đầu để điền, trang 2 nếu có là mặt sau giữ nguyên), làm 1 lần lúc tải mẫu lên:
 *
 *  1. Dò từng dãy dấu chấm + chữ đứng trước nó ("Chứng nhận", "Sinh ngày",
 *     "Vai trò:", "Bằng chữ:", "Số: ...../C33.01"...) → biết ô nào điền gì, ở đâu.
 *     Phôi không có dãy chấm: nhận chỗ trống ngay sau nhãn (findBlankSlots).
 *  2. Xoá các dãy chấm đã nhận diện. Mẫu xuất từ phần mềm thiết kế hay có thêm
 *     1 lớp chữ dạng nét vẽ (outline) nằm dưới chữ thật — xoá chữ thôi thì dấu
 *     chấm vẫn hiện, nên xoá cả nét vẽ nằm gọn trong vùng chấm. Ảnh nền giữ nguyên.
 *  3. Thu nhỏ ảnh quá lớn (mẫu thật có ảnh nền 7680px, 14MB) → mỗi file giấy
 *     chứng nhận chỉ còn ~1–2MB thay vì ~15MB.
 *
 * Kết quả (PDF đã làm sạch + toạ độ các ô) được lưu lại; lúc xuất chỉ việc viết
 * chữ vào toạ độ (certificateRender.js) — không phải dò lại cho từng người.
 *
 * mupdf là ESM có top-level await (nạp WASM) → không require() được, phải
 * import() động; chỉ nạp khi có người tải mẫu lên.
 */
const path = require('path');
const zlib = require('zlib');
const { Worker } = require('worker_threads');
const { shrinkFlateImage } = require('./flateImageShrink');
const { readVectorTexts, applyPatches } = require('./certificateVector');
const { hasFullFont, normFontName } = require('./certificateFonts');
const { norm } = require('../../../utils/vietnameseText');
const { httpError } = require('../../../utils/httpError');
const logger = require('../../../config/logger');

/** @type {Promise<typeof import('mupdf')> | undefined} */
let mupdfP;
const loadMupdf = () => (mupdfP ??= import('mupdf'));

// Ô điền trên giấy — thứ tự dùng khi hiển thị
const SLOT_LABELS = {
	so: 'Số giấy (SQĐ)',
	name: 'Chứng nhận (Ông/Bà + họ tên)',
	dob: 'Sinh ngày',
	organization: 'Đơn vị công tác',
	role: 'Vai trò',
	credits: 'Quy đổi tương đương (giờ tín chỉ)',
	credits_text: 'Bằng chữ',
};
const SLOT_KEYS = Object.keys(SLOT_LABELS);

// Ảnh lớn hơn ngưỡng này (cạnh dài, px) thì thu nhỏ về đúng ngưỡng — ~220dpi
// cho ảnh nền trải hết khổ A4, in vẫn nét.
const MAX_IMAGE_SIDE = 2400;
// Ảnh không cần thu nhỏ nhưng lưu kiểu nén không mất dữ liệu quá nặng → đổi sang JPEG
const REENCODE_MIN_BYTES = 300 * 1024;
const MIN_DOTS = 3;

// Nhận diện ô theo chữ đứng trước dãy chấm (đã norm: bỏ dấu, chữ thường)
const classify = (label, after) => {
	const l = label.replace(/\s+/g, ' ').trim();
	if (/(^| )vai tro$/.test(l)) return 'role';
	if (l.includes('bang chu')) return 'credits_text';
	if (l.includes('quy doi') || (!l && /^\s*gio tin chi/.test(after))) return 'credits';
	if (/(^| )(so|so qd|so cn|so giay)$/.test(l) || /(^| )so quyet dinh$/.test(l)) return 'so';
	if (/(chung nhan|ho va ten|ho ten|cap cho)$/.test(l)) return 'name';
	if (/(sinh ngay|ngay sinh|nam sinh|ngay thang nam sinh)$/.test(l)) return 'dob';
	if (/(don vi cong tac|don vi|noi cong tac|co quan)$/.test(l)) return 'organization';
	return null;
};

const isDot = (c) => c === '.' || c === '…';

/**
 * @typedef {{ x0: number, x1: number, y0: number, y1: number }} Box  toạ độ mupdf (gốc trên-trái)
 * @typedef {{
 *   key: string, x: number, x1: number, baseline: number, size: number, textSize: number,
 *   align: 'left'|'center', serif: boolean, italic: boolean, suffix: string, color: number[],
 *   box: Box, suffixBox: Box | null, blank?: boolean, face?: string,
 * }} Slot  blank: chỗ trống sau nhãn — không có gì để xoá;
 *   face: tên font trên mẫu (chữ có chân thì để người dùng chọn qua `serif`)
 */

const unionQuads = (quads) => {
	const xs = quads.flatMap((q) => [q[0], q[2], q[4], q[6]]);
	const ys = quads.flatMap((q) => [q[1], q[3], q[5], q[7]]);
	return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};

// Đọc các dòng chữ của trang kèm toạ độ từng ký tự
const readLines = (page) => {
	/** @type {{ bbox: number[], chars: { c: string, origin: number[], size: number, quad: number[], font: string, color: number[] }[] }[]} */
	const lines = [];
	let cur = null;
	page.toStructuredText('preserve-whitespace').walk({
		beginLine(bbox) {
			cur = { bbox, chars: [] };
			lines.push(cur);
		},
		onChar(c, origin, font, size, quad, color) {
			cur?.chars.push({ c, origin, size, quad, font: font.getName(), color: toRgb(color) });
		},
	});
	return lines.filter((l) => l.chars.length);
};

// Màu ký tự (theo không gian màu của chữ: Gray / RGB / CMYK, 0–1) → [r, g, b]
const toRgb = (color) => {
	const c = Array.isArray(color) ? color : [];
	if (c.length === 1) return [c[0], c[0], c[0]];
	if (c.length === 3) return c.slice();
	if (c.length === 4) return [0, 1, 2].map((i) => (1 - c[i]) * (1 - c[3]));
	return [0, 0, 0];
};

// Chữ đứng ngay bên trái trên cùng hàng (nhãn tách khối, vd "Chứng nhận    : .....")
const labelOnRow = (lines, line, x0) => {
	const y = line.chars[0].origin[1];
	let best = null;
	for (const other of lines) {
		if (other === line) continue;
		const oy = other.chars[0].origin[1];
		if (Math.abs(oy - y) > 3 || other.bbox[2] > x0 + 1) continue;
		if (!best || other.bbox[2] > best.bbox[2]) best = other;
	}
	return best ? best.chars.map((c) => c.c).join('') : '';
};

// Khoảng trắng cần chèn sau ký tự `c` (0 nếu trên mẫu đã có sẵn)
const gapAfter = (c) => (c?.c.trim() ? c.size * 0.25 : 0);

/**
 * Ô điền tại đoạn ký tự `run` (dãy chấm / chữ giữ chỗ). `before`: ký tự liền trước — dãy chấm
 * dính sát nhãn ("Vai trò:.....") thì chữ lùi vào 1 khoảng trắng.
 * @returns {Slot}
 */
const slotAt = (key, run, afterChars, before = null) => {
	const box = unionQuads(run.map((c) => c.quad));
	const first = run[0];
	const after = afterChars.map((c) => c.c).join('');
	// "Số: ...../C33.01": số giấy dài hơn dãy chấm → viết lại phần đuôi ngay sau số;
	// "(bằng chữ:.........)", "(Vai trò:.........)": dấu ")" đi liền sau chữ, không để hở cả dãy chấm;
	// "(bằng chữ:.....giờ tín chỉ)": viết lại cả đuôi để "Bốn phẩy năm" đủ chỗ — chỉ khi có font
	// đầy đủ của mẫu, không thì đuôi thành kiểu chữ khác
	const unitTail =
		key === 'credits_text' &&
		/^\s*giờ tín chỉ\s*\)\s*$/i.test(after.normalize('NFC')) &&
		hasFullFont(normFontName(first.font));
	const closing = unitTail || ((key === 'credits_text' || key === 'role') && /^\)\s*$/.test(after));
	const suffixChars = unitTail
		? afterChars.filter((c) => c.c.trim())
		: key === 'so' || closing
			? afterChars.slice(0, afterChars.findIndex((c) => /\s/.test(c.c)) >>> 0)
			: [];
	const size = Math.round(first.size * 10) / 10;
	const serif = /times|roman|serif|georgia|garamond/i.test(first.font);
	return {
		key,
		x: first.origin[0] + (key !== 'so' ? gapAfter(before) : 0),
		x1: box.x1,
		baseline: first.origin[1],
		size,
		// Cỡ chữ in ra (người dùng chỉnh được): tên / số giấy theo cỡ dãy chấm, ô khác
		// tối đa 12,5 (dãy chấm trên mẫu hay to hơn nhãn)
		textSize: key === 'name' || key === 'so' ? size : Math.min(size, 12.5),
		// Ô giữa câu ("...... giờ tín chỉ") → căn giữa; ô cuối dòng → căn trái
		align: key !== 'so' && !closing && afterChars.some((c) => c.c.trim()) ? 'center' : 'left',
		serif,
		...(serif ? {} : { face: first.font }),
		italic: /italic|oblique/i.test(first.font),
		// Chữ điền vào cùng màu dãy chấm trên mẫu (xanh như nhãn "Chứng nhận", đen ở dòng "Số")
		color: first.color.map((v) => Math.round(v * 1000) / 1000),
		suffix: unitTail ? ` ${after.trim()}` : suffixChars.map((c) => c.c).join(''),
		box,
		suffixBox: suffixChars.length ? unionQuads(suffixChars.map((c) => c.quad)) : null,
	};
};

const lineText = (line) => line.chars.map((c) => c.c).join('');

/**
 * Phôi để trống sau nhãn, không có dãy chấm: "Sinh ngày:", "Chứng nhận: Ông/Bà" (thay chữ
 * "Ông/Bà"), "SỐ:        /GCN/2026". Chỉ thêm ô mà dãy chấm chưa nhận được.
 * @param {ReturnType<typeof readLines>} lines
 * @param {Record<string, Slot>} slots  thêm tại chỗ
 */
const findBlankSlots = (lines, slots) => {
	const right = Math.max(...lines.map((l) => l.bbox[2]));
	for (const line of lines) {
		const { chars } = line;
		const text = lineText(line);
		const gap = /^([^:]*:\s)(\s{2,})(?=\/\S)/.exec(text);
		if (gap && !slots.so && classify(norm(gap[1]), '') === 'so') {
			const i = gap[1].length;
			const j = gap[0].length;
			slots.so = slotAt('so', chars.slice(i, j), chars.slice(j));
			continue;
		}
		const m = /^(.*:)\s*(ông\s*\/\s*bà)?\s*$/i.exec(text);
		const key = m && classify(norm(m[1].replace(/^\s*\d+[.)]\s*/, '')), '');
		if (!key || slots[key]) continue;
		if (m[2]) {
			const i = text.indexOf(m[2], m[1].length);
			slots[key] = slotAt(key, chars.slice(i, i + m[2].length), []);
			continue;
		}
		// Giá trị đã in sẵn ở khối khác cùng hàng → không phải chỗ trống
		const y = chars[0].origin[1];
		const filled = lines.some(
			(o) =>
				o !== line &&
				Math.abs(o.chars[0].origin[1] - y) <= 3 &&
				o.bbox[0] >= line.bbox[2] - 1 &&
				lineText(o).trim(),
		);
		if (filled) continue;
		const slot = slotAt(key, [chars[m[1].length - 1]], []);
		const x0 = slot.box.x1 + slot.size * 0.25;
		const x1 = Math.max(right, x0 + 60);
		slots[key] = { ...slot, x: x0, x1, box: { ...slot.box, x0, x1 }, blank: true };
	}
};

// ─── Dòng thông tin hội nghị ─────────────────────────────────────────────────
// Nhãn có giá trị nằm CÙNG dòng → tách giá trị thành dòng riêng để thay mà không đụng nhãn
/** @type {[string, RegExp][]} */
const INFO_LABELS = [
	['form', /^\s*(\d+\s*[.)]\s*)?Hình thức\s*:/i],
	['content', /^\s*(\d+\s*[.)]\s*)?Nội dung(\s*\/\s*chủ đề)?\s*:/i],
	['organizer', /^\s*(\d+\s*[.)]\s*)?Đơn vị(\s*\/\s*cá nhân)?\s+chịu trách nhiệm\s*:/i],
	['time', /^\s*(\d+\s*[.)]\s*)?Thời gian(\s*:|(?=\s+từ\s))/i],
];
// "Nghệ An, ngày 29 tháng 05 năm 2026" / phôi "Nghệ An, ngày......tháng......năm 20..."
const SIGN_DATE = /,\s*ngày\s*[\d.…]+\s*tháng\s*[\d.…]+\s*năm\s*[\d.…]+/i;
const isInfoLine = (text) => SIGN_DATE.test(text) || INFO_LABELS.some(([, re]) => re.test(text));

// Dòng ngay dưới nhãn, cùng lề trái (dòng đánh số tiếp theo thì không tính)
const lineBelow = (line, lines) => {
	const { origin, size } = line.chars[0];
	return lines.find((o) => {
		const dy = o.chars[0].origin[1] - origin[1];
		return (
			dy > 2 &&
			dy < size * 3 &&
			Math.abs(o.bbox[0] - line.bbox[0]) < 20 &&
			!/^\s*(\d+\s*[.)]|$)/.test(lineText(o))
		);
	});
};
const DOTS_ONLY = /^\s*[.…][.…\s]*$/;
/**
 * "2. Nội dung/chủ đề:........" + 1 dòng chỉ có dấu chấm bên dưới = khung 2 dòng của cùng 1 giá trị.
 * @returns {any} dòng chấm thứ hai, không có → null
 */
const secondDotLine = (line, lines) => {
	const text = lineText(line);
	const label = INFO_LABELS.map(([, re]) => re.exec(text)?.[0]).find(Boolean);
	if (!label || !/^[.…\s]*$/.test(text.slice(label.length))) return null;
	const below = lineBelow(line, lines);
	return below && DOTS_ONLY.test(lineText(below)) ? below : null;
};

/** @returns {{ chars: any[], info?: string, second?: any }[]} [cả dòng] hoặc [nhãn, giá trị] */
const splitInfoLine = (line, lines) => {
	const text = lineText(line);
	for (const [info, re] of INFO_LABELS) {
		const n = re.exec(text)?.[0].length;
		if (!n) continue;
		const value = text.slice(n);
		const second = secondDotLine(line, lines);
		// Nhãn trống mà dòng dưới có chữ: giá trị nằm ở dòng dưới (mẫu chuẩn cũ) — findInfoLines lo
		if (/vai trò/i.test(value) || (!value.trim() && !second && lineBelow(line, lines))) break;
		return [{ chars: line.chars.slice(0, n) }, { chars: line.chars.slice(n), info, second }];
	}
	return [{ chars: line.chars }];
};

// Tìm các dãy chấm trên trang và gán ô
const findSlots = (lines) => {
	/** @type {Record<string, Slot>} */
	const slots = {};
	/** @type {string[]} */
	const unknown = [];
	const seconds = new Set(lines.map((l) => secondDotLine(l, lines)));
	for (const line of lines) {
		const { chars } = line;
		let i = 0;
		while (i < chars.length) {
			if (!isDot(chars[i].c)) {
				i++;
				continue;
			}
			let j = i;
			while (j < chars.length && isDot(chars[j].c)) j++;
			const run = chars.slice(i, j);
			const dotCount = run.reduce((n, ch) => n + (ch.c === '…' ? 3 : 1), 0);
			if (dotCount >= MIN_DOTS) {
				const before = chars
					.slice(0, i)
					.map((c) => c.c)
					.join('');
				// Phần sau dãy chấm tới hết dòng / tới cụm khoảng trắng lớn
				const afterChars = chars.slice(j);
				const after = afterChars.map((c) => c.c).join('');
				let label = norm(before.replace(/^\s*\d+[.)]\s*/, ''));
				// Nhãn nằm ở khối khác cùng hàng ("Chứng nhận" ... ": .....")
				if (!label) label = norm(labelOnRow(lines, line, run[0].quad[0]));
				// classify() so khớp phần CUỐI nhãn — dòng "1. Hình thức: ... Vai trò: ....." vẫn ra role
				const key = classify(label, norm(after));
				if (key && !slots[key]) {
					slots[key] = slotAt(key, run, afterChars, chars[i - 1]);
				} else if (!key && !seconds.has(line) && !isInfoLine(lineText(line))) {
					unknown.push((before + '…').trim().slice(-40));
				}
			}
			i = j;
		}
	}
	findBlankSlots(lines, slots);
	return { slots, unknown };
};

// Word làm chữ đậm bằng viền mảnh, độ dày đặt bằng lệnh "0.36 w" ngay trong khối BT..ET. Bộ xoá chữ
// của mupdf bỏ rơi lệnh w đó (viền thành 1pt, chữ đậm hẳn lên) nhưng giữ lệnh gs → đặt qua ExtGState.
const STROKE_IN_TEXT = /(^|\n)BT\r?\n((?:[^\r\n]*(?:Tf|Tm)\r?\n)*[12] Tr) ([\d.]+) w(?=\s)/g;
const keepTextStrokeWidth = (doc, page) => {
	const contents = page.getObject().get('Contents');
	// Word luôn ghi 1 stream duy nhất
	if (!contents.isStream()) return;
	const src = Buffer.from(contents.readStream().asUint8Array()).toString('latin1');
	const res = page.getObject().getInheritable('Resources');
	if (src.search(STROKE_IN_TEXT) < 0 || !res.isDictionary()) return;
	let states = res.get('ExtGState');
	if (!states.isDictionary()) {
		states = doc.newDictionary();
		res.put('ExtGState', states);
	}
	const out = src.replace(STROKE_IN_TEXT, (_, start, head, width) => {
		const name = `CertW${width.replace('.', '_')}`;
		if (states.get(name).isNull()) {
			const gs = doc.newDictionary();
			gs.put('LW', Number(width));
			states.put(name, gs);
		}
		return `${start}/${name} gs\nBT\n${head}`;
	});
	contents.writeStream(Buffer.from(out, 'latin1'));
};

// ─── Xoá dãy chấm ───────────────────────────────────────────────────────────
const redact = (mupdf, page, boxes, { textPad, artPad, text }) => {
	for (const b of boxes) {
		const annot = page.createAnnotation('Redact');
		annot.setRect([b.x0 + textPad[0], b.y0 - artPad, b.x1 + textPad[1], b.y1 + artPad]);
	}
	page.applyRedactions(
		false,
		mupdf.PDFPage.REDACT_IMAGE_NONE,
		mupdf.PDFPage.REDACT_LINE_ART_REMOVE_IF_COVERED,
		text ? mupdf.PDFPage.REDACT_TEXT_REMOVE : mupdf.PDFPage.REDACT_TEXT_NONE,
	);
};

// ─── Thu nhỏ / nén lại ảnh ──────────────────────────────────────────────────
const shrinkImages = async (mupdf, doc) => {
	const n = doc.countObjects();
	// SMask (độ trong suốt) của ảnh khác: thu nhỏ theo nhưng giữ nén không mất dữ liệu
	const masks = new Set();
	const images = [];
	for (let i = 1; i < n; i++) {
		// Thao tác stream phải qua tham chiếu gián tiếp (pdf_is_stream trên dict đã resolve luôn false)
		const obj = doc.newIndirect(i);
		if (!obj.isStream() || obj.get('Subtype').toString() !== '/Image') continue;
		if (obj.get('ImageMask').valueOf() === true) continue;
		const sm = obj.get('SMask');
		if (sm.isIndirect()) masks.add(sm.asIndirect());
		images.push({ i, obj });
	}
	for (const { i, obj } of images) {
		const w = obj.get('Width').asNumber();
		const h = obj.get('Height').asNumber();
		// Độ dài lấy từ /Length — readRawStream() chép cả stream vào bộ nhớ WASM
		const len = obj.get('Length');
		const before = len.isNumber() ? len.asNumber() : 0;
		const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(w, h));
		const isMask = masks.has(i);
		const filter = obj.get('Filter').toString();
		if (scale === 1 && (isMask || before < REENCODE_MIN_BYTES || filter.includes('DCTDecode'))) {
			continue;
		}
		const nw = Math.max(1, Math.round(w * scale));
		const nh = Math.max(1, Math.round(h * scale));
		const samples = (await streamShrink(obj, w, h, nw, nh)) || smallShrink(mupdf, doc, obj, nw, nh);
		if (!samples) continue; // định dạng không hỗ trợ / quá lớn để giải nén cả ảnh — để nguyên
		const gray = samples.length === nw * nh;
		obj.delete('DecodeParms');
		obj.delete('Decode');
		obj.put('Width', nw);
		obj.put('Height', nh);
		obj.put('BitsPerComponent', 8);
		obj.put('ColorSpace', doc.newName(gray ? 'DeviceGray' : 'DeviceRGB'));
		if (isMask) {
			obj.writeRawStream(zlib.deflateSync(samples));
			obj.put('Filter', doc.newName('FlateDecode'));
		} else {
			const cs = gray ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB;
			const pix = new mupdf.Pixmap(cs, [0, 0, nw, nh], false);
			pix.getPixels().set(samples); // view vào bộ nhớ WASM — ghi ngay, không giữ lại
			obj.writeRawStream(pix.asJPEG(85));
			pix.destroy();
			obj.put('Filter', doc.newName('DCTDecode'));
		}
	}
};

// Số kênh màu: DeviceRGB/DeviceGray hoặc ICCBased N=1/3; còn lại (CMYK, Indexed, Lab...) → 0
const colorComps = (cs) => {
	if (cs.isName()) return { DeviceRGB: 3, DeviceGray: 1 }[cs.asName()] || 0;
	if (cs.isArray() && cs.get(0).isName() && cs.get(0).asName() === 'ICCBased') {
		const n = cs.get(1).get('N').asNumber();
		return n === 1 || n === 3 ? n : 0;
	}
	return 0;
};

// Ảnh Flate 8 bit RGB/Gray (dạng phổ biến nhất của file thiết kế): giải nén dạng
// luồng ngoài WASM — xem flateImageShrink.js. Trả mẫu nw*nh*ncomp hoặc null.
const streamShrink = async (obj, w, h, nw, nh) => {
	const filter = obj.get('Filter');
	const f = filter.isArray() && filter.length === 1 ? filter.get(0) : filter;
	if (!f.isName() || f.asName() !== 'FlateDecode') return null;
	if (obj.get('BitsPerComponent').asNumber() !== 8 || !obj.get('Decode').isNull()) return null;
	const ncomp = colorComps(obj.get('ColorSpace'));
	if (!ncomp) return null;
	let dp = obj.get('DecodeParms');
	if (dp.isArray()) dp = dp.get(0);
	const num = (key, def) =>
		dp.isDictionary() && dp.get(key).isNumber() ? dp.get(key).asNumber() : def;
	const predictor = num('Predictor', 1);
	if (
		predictor >= 10 &&
		(num('Colors', 1) !== ncomp || num('BitsPerComponent', 8) !== 8 || num('Columns', 1) !== w)
	) {
		return null;
	}
	const rawBuf = obj.readRawStream();
	const raw = Buffer.from(rawBuf.asUint8Array()); // chép ra trước khi WASM cấp phát thêm
	rawBuf.destroy();
	return shrinkFlateImage(raw, { w, h, ncomp, predictor, nw, nh });
};

// Ảnh định dạng khác (JPEG, CMYK...): để mupdf giải nén — chỉ khi đủ nhỏ
const SMALL_DECODE_PIXELS = 4_000_000;
const smallShrink = (mupdf, doc, obj, nw, nh) => {
	const w = obj.get('Width').asNumber();
	const h = obj.get('Height').asNumber();
	if (w * h > SMALL_DECODE_PIXELS) return null;
	let pix;
	const swap = (next) => {
		if (next !== pix) pix?.destroy();
		pix = next;
	};
	try {
		const img = doc.loadImage(obj);
		swap(img.toPixmap());
		img.destroy();
		const gray = pix.getNumberOfComponents() - pix.getAlpha() === 1;
		if (pix.getAlpha() || !gray || pix.getColorSpace()?.getType() !== (gray ? 'Gray' : 'RGB')) {
			swap(
				pix.convertToColorSpace(
					gray ? mupdf.ColorSpace.DeviceGray : mupdf.ColorSpace.DeviceRGB,
					false,
				),
			);
		}
		if (nw !== w || nh !== h) {
			const corners = [
				[0, 0],
				[w, 0],
				[w, h],
				[0, h],
			];
			swap(pix.warp(corners, nw, nh));
		}
		return Uint8Array.from(pix.getPixels().subarray(0, nw * nh * (gray ? 1 : 3)));
	} catch {
		return null; // JBIG2, JPX hỏng... — để nguyên
	} finally {
		pix?.destroy();
	}
};

/**
 * @typedef {{ pdf: Buffer, page: { width: number, height: number },
 *   slots: Record<string, Slot>, unknown: string[], missing: string[], preview: Buffer, texts: TemplateText[],
 *   vector: boolean }} PreparedTemplate  vector: mẫu không có lớp chữ (chữ là nét vẽ)
 */

/**
 * Chạy trực tiếp trong tiến trình hiện tại — chỉ dùng trong worker (xem prepareTemplate).
 * @param {Buffer | Uint8Array} buffer  file PDF mẫu người dùng tải lên
 * @returns {Promise<PreparedTemplate>}
 */
const prepareTemplateCore = async (buffer) => {
	const mupdf = await loadMupdf();
	let doc;
	try {
		doc = mupdf.Document.openDocument(buffer, 'application/pdf').asPDF();
	} catch {
		doc = null;
	}
	if (!doc) throw httpError(400, 'Không đọc được file PDF mẫu.');
	try {
		if (doc.needsPassword()) throw httpError(400, 'File PDF mẫu đang đặt mật khẩu.');
		// Trang 2 = mặt sau, giữ nguyên trong mọi giấy xuất ra
		if (![1, 2].includes(doc.countPages())) {
			throw httpError(
				400,
				`Mẫu giấy chứng nhận chỉ được có 1 trang, hoặc 2 trang nếu có mặt sau (file có ${doc.countPages()} trang).`,
			);
		}
		const page = /** @type {import('mupdf').PDFPage} */ (doc.loadPage(0));
		const [bx0, by0, bx1, by1] = page.getBounds();
		const lines = readLines(page);
		// Không còn ký tự nào: chữ đã chuyển thành nét vẽ → người dùng tự đặt ô / sửa chữ
		const vector = !lines.some((l) => l.chars.some((c) => c.c.trim()));
		const { slots, unknown } = findSlots(lines);
		const found = Object.values(slots);
		const vectorTexts = vector ? readVectorTexts(mupdf, page) : [];
		if (!found.length && (vector ? !vectorTexts.length : !lines.length)) {
			throw httpError(
				400,
				'Không tìm thấy chỗ điền nào trong mẫu. Các ô cần điền phải là dãy dấu chấm "....." hoặc chỗ trống ngay sau nhãn có dấu ":" (Chứng nhận, Sinh ngày, Đơn vị công tác, Vai trò, Quy đổi tương đương, Bằng chữ, Số), hoặc mẫu phải có chữ để đặt ô ở màn chỉnh mẫu.',
			);
		}
		keepTextStrokeWidth(doc, page);
		if (found.length) {
			// Lượt 1: xoá chữ (dấu chấm + đuôi "/C33.01" sẽ viết lại) — thu hẹp 0,4pt mỗi
			// bên để không ăn sang ký tự liền kề ("Số:" và "/").
			const textBoxes = found
				.filter((s) => !s.blank)
				.flatMap((s) => [s.box, ...(s.suffixBox ? [s.suffixBox] : [])]);
			redact(mupdf, page, textBoxes, { textPad: [0.4, -0.4], artPad: 0, text: true });
			// Lượt 2: chỉ nét vẽ (lớp outline trùng bên dưới), vùng nới rộng — nét vẽ phải
			// nằm GỌN trong vùng mới bị xoá nên không đụng chữ bên cạnh.
			redact(mupdf, page, textBoxes, { textPad: [-2.5, 2.5], artPad: 1, text: false });
		}
		await shrinkImages(mupdf, doc);
		// File xuất từ Illustrator nhúng kèm bản .ai gốc (PieceInfo/AIPrivateData, mẫu
		// thật ~11MB) để mở lại chỉnh sửa — không cần khi in; garbage=compact dọn object mồ côi.
		for (let i = 0; i < doc.countPages(); i++) doc.findPage(i).delete('PieceInfo');
		doc.getTrailer().get('Root').delete('PieceInfo');
		const pdf = Buffer.from(doc.saveToBuffer('garbage=compact,compress').asUint8Array());
		return {
			pdf,
			preview: await renderPreviewCore(pdf),
			// Thu nhỏ ảnh không đổi toạ độ → dòng nét vẽ dò trên trang gốc vẫn đúng
			texts: vector ? vectorTexts : await extractTextsCore(pdf),
			vector,
			page: { width: bx1 - bx0, height: by1 - by0 },
			slots,
			unknown,
			missing: SLOT_KEYS.filter((k) => !slots[k]),
		};
	} finally {
		doc.destroy?.();
	}
};

// Ảnh JPEG của mẫu ĐÃ làm sạch — nền cho màn chỉnh vị trí các ô (rộng ~PREVIEW_PX)
const PREVIEW_PX = 1240;
/** @param {Buffer | Uint8Array} pdf */
const renderPreviewCore = async (pdf) => {
	const mupdf = await loadMupdf();
	const doc = mupdf.Document.openDocument(pdf, 'application/pdf');
	try {
		const page = doc.loadPage(0);
		const [x0, , x1] = page.getBounds();
		const z = PREVIEW_PX / (x1 - x0);
		const pix = page.toPixmap(mupdf.Matrix.scale(z, z), mupdf.ColorSpace.DeviceRGB, false, true);
		const jpeg = Buffer.from(pix.asJPEG(82));
		pix.destroy();
		return jpeg;
	} finally {
		doc.destroy?.();
	}
};

// Ảnh xám của mẫu ĐÃ làm sạch, INK_SCALE điểm ảnh / pt
const INK_SCALE = 2;
/** @typedef {{ width: number, height: number, scale: number, data: Uint8Array }} Ink */
/** @param {Buffer | Uint8Array} pdf @returns {Promise<Ink>} */
const renderInkCore = async (pdf) => {
	const mupdf = await loadMupdf();
	const doc = mupdf.Document.openDocument(pdf, 'application/pdf');
	try {
		const m = mupdf.Matrix.scale(INK_SCALE, INK_SCALE);
		const pix = doc.loadPage(0).toPixmap(m, mupdf.ColorSpace.DeviceGray, false, true);
		return {
			width: pix.getStride(),
			height: pix.getHeight(),
			scale: INK_SCALE,
			data: Uint8Array.from(pix.getPixels()),
		};
	} finally {
		doc.destroy?.();
	}
};

// ─── Chữ in sẵn trên mẫu (tên hội nghị, ngày tháng...) ───────────────────────
/**
 * @typedef {{ id: string, text: string, x0: number, y0: number, x1: number, y1: number,
 *   baseline: number, size: number, color: number[], font: string, bold: boolean, italic: boolean,
 *   outline: { width: number, color: number[] } | null, vector?: boolean,
 *   info?: string, blank?: boolean,
 *   gap?: number, line2?: { x0: number, y0: number, x1: number, y1: number, baseline: number },
 *   align: 'left' | 'center' }} TemplateText  vector: dòng chữ dạng nét vẽ (text rỗng — không đọc được);
 *   info: giá trị của dòng thông tin hội nghị nào (INFO_LABELS); blank: phôi chưa điền (rỗng, "...", "(**)");
 *   line2: dòng chấm thứ hai của cùng giá trị;
 *   gap: x0 đã lùi bấy nhiêu so với dãy chấm (dính sát nhãn)
 */
const r1 = (v) => Math.round(v * 10) / 10;

// Các nét vẽ mảnh (≤ 1,5pt) trên trang: tâm + độ dày + màu — để nhận lớp viền chữ
const readThinStrokes = (mupdf, page) => {
	/** @type {{ cx: number, cy: number, w: number, color: number[] }[]} */
	const out = [];
	const dev = new mupdf.Device({
		strokePath(path, stroke, ctm, _cs, color) {
			const scale = Math.sqrt(Math.abs(ctm[0] * ctm[3] - ctm[1] * ctm[2])) || 1;
			const w = stroke.getLineWidth() * scale;
			if (!(w > 0 && w <= 1.5)) return;
			const [x0, y0, x1, y1] = path.getBounds(stroke, ctm);
			out.push({ cx: (x0 + x1) / 2, cy: (y0 + y1) / 2, w, color: toRgb(Array.from(color)) });
		},
	});
	try {
		page.run(dev, mupdf.Matrix.identity);
		dev.close();
	} finally {
		dev.destroy?.();
	}
	return out;
};

/**
 * Các dòng chữ của mẫu ĐÃ làm sạch (không còn dãy chấm) — người dùng sửa được ở
 * màn chỉnh vị trí. Dòng nằm giữa trang (±4pt) coi là căn giữa.
 * @param {Buffer | Uint8Array} pdf
 * @returns {Promise<TemplateText[]>}
 */
const extractTextsCore = async (pdf) => {
	const mupdf = await loadMupdf();
	const doc = mupdf.Document.openDocument(pdf, 'application/pdf');
	try {
		const page = doc.loadPage(0);
		const [px0, , px1] = page.getBounds();
		const mid = (px1 - px0) / 2;
		const strokes = readThinStrokes(mupdf, page);
		const lines = readLines(page);
		const right = Math.max(0, ...lines.map((l) => l.bbox[2]));
		const seconds = new Set(lines.map((l) => secondDotLine(l, lines)));
		return lines
			.filter((l) => !seconds.has(l))
			.flatMap((l) => {
				const parts = splitInfoLine(l, lines);
				// Nhãn để trống: giá trị bắt đầu ngay sau ký tự cuối của nhãn, cùng kiểu chữ
				return parts.map((p) => ({ ...p, split: parts.length > 1, label: parts[0].chars }));
			})
			.map((l) => {
				const chars = l.chars.filter((c) => c.c.trim());
				const dots = l.second?.chars.filter((c) => c.c.trim());
				const b2 = dots && unionQuads(dots.map((c) => c.quad));
				const line2 = b2 && {
					x0: r1(b2.x0),
					y0: r1(b2.y0),
					x1: r1(b2.x1),
					y1: r1(b2.y1),
					baseline: r1(dots[0].origin[1]),
				};
				if (l.info && !chars.length) {
					const last = l.label[l.label.length - 1];
					const box = unionQuads([last.quad]);
					const x0 = r1(box.x1 + last.size * 0.25);
					return {
						outline: null,
						text: '',
						x0,
						y0: r1(box.y0),
						x1: r1(Math.max(right, x0 + 60)),
						y1: r1(box.y1),
						baseline: r1(last.origin[1]),
						size: r1(last.size),
						color: last.color.map((v) => Math.round(v * 1000) / 1000),
						font: last.font,
						bold: /bold|black|heavy|semibold/i.test(last.font),
						italic: /italic|oblique/i.test(last.font),
						align: /** @type {'left' | 'center'} */ ('left'),
						info: l.info,
						blank: true,
						...(line2 ? { line2 } : {}),
					};
				}
				if (chars.length < 2) return null;
				const box = unionQuads(chars.map((c) => c.quad));
				const first = chars[0];
				const center = !l.split && Math.abs((box.x0 + box.x1) / 2 - mid) < 4;
				// Lớp viền mảnh cùng màu vẽ chồng lên chữ (mẫu thiết kế hay dùng để chữ dày
				// hơn) — dòng sửa phải vẽ viền y vậy mới cùng độ đậm với dòng gốc
				const inside = strokes.filter(
					(st) =>
						st.cx >= box.x0 - 1 &&
						st.cx <= box.x1 + 1 &&
						st.cy >= box.y0 - 1 &&
						st.cy <= box.y1 + 1,
				);
				const outline =
					inside.length >= Math.max(3, chars.length * 0.3)
						? {
								width:
									r1(inside.map((x) => x.w).sort((a, b) => a - b)[inside.length >> 1] * 100) / 100,
								color: inside[0].color,
							}
						: null;
				const text = lineText(l).replace(/\s+/g, ' ').trim();
				const blank = /\.{3}|…|\(\*+\)/.test(text);
				const lead = l.info && blank && l.chars[0] === first ? l.label[l.label.length - 1] : null;
				const gap = r1(gapAfter(lead));
				return {
					outline,
					text,
					x0: r1(box.x0 + gap),
					y0: r1(box.y0),
					x1: r1(box.x1),
					y1: r1(box.y1),
					baseline: r1(first.origin[1]),
					size: r1(first.size),
					color: first.color.map((v) => Math.round(v * 1000) / 1000),
					// Font gốc của dòng — bản in dòng đã sửa dùng lại font nhúng này
					font: first.font,
					bold: /bold|black|heavy|semibold/i.test(first.font),
					italic: /italic|oblique/i.test(first.font),
					align: /** @type {'left' | 'center'} */ (center ? 'center' : 'left'),
					...(l.info ? { info: l.info } : {}),
					...(blank ? { blank: true } : {}),
					...(gap ? { gap } : {}),
					...(line2 ? { line2 } : {}),
				};
			})
			.filter(Boolean)
			.sort((a, b) => a.baseline - b.baseline || a.x0 - b.x0)
			.map((t, i) => ({ id: `t${i + 1}`, ...t }));
	} finally {
		doc.destroy?.();
	}
};

/**
 * Xoá các dòng chữ người dùng đã sửa khỏi bản gốc (chữ + lớp nét vẽ trùng bên dưới,
 * như với dãy chấm) → mẫu mới + ảnh nền mới. Dòng mới do bản in viết vào.
 * @param {Buffer | Uint8Array} basePdf
 * @param {{ x0: number, y0: number, x1: number, y1: number }[]} boxes
 */
const removeTextsCore = async (basePdf, boxes) => {
	const mupdf = await loadMupdf();
	const doc = mupdf.Document.openDocument(basePdf, 'application/pdf').asPDF();
	try {
		if (boxes.length) {
			const page = /** @type {import('mupdf').PDFPage} */ (doc.loadPage(0));
			redact(mupdf, page, boxes, { textPad: [-0.5, 0.5], artPad: 0.5, text: true });
			// Lớp outline trùng bên dưới: đuôi chữ g/y/p thò xuống quá khung chữ → nới
			// phía dưới nhiều hơn (dòng kế tiếp cách ~24pt nên không bị xoá nhầm)
			const art = boxes.map((b) => ({ x0: b.x0, x1: b.x1, y0: b.y0 - 1, y1: b.y1 + 3 }));
			redact(mupdf, page, art, { textPad: [-2.5, 2.5], artPad: 1.5, text: false });
		}
		const pdf = Buffer.from(doc.saveToBuffer('garbage=compact,compress').asUint8Array());
		return { pdf, preview: await renderPreviewCore(pdf) };
	} finally {
		doc.destroy?.();
	}
};

// ─── Mẫu chữ dạng nét vẽ (certificateVector.js) ──────────────────────────────
/**
 * Xoá các vùng chữ trên mẫu nét vẽ: mỗi vùng dán đè 1 ảnh nền (vẽ lại vùng đó
 * không có chữ). Trả PDF mới + ảnh xem trước.
 * @param {Buffer | Uint8Array} basePdf
 * @param {{ x0: number, y0: number, x1: number, y1: number }[]} rects  toạ độ mupdf (gốc trên-trái)
 */
const patchRegionsCore = async (basePdf, rects) => {
	const mupdf = await loadMupdf();
	const doc = mupdf.Document.openDocument(basePdf, 'application/pdf').asPDF();
	try {
		if (rects.length) {
			const page = /** @type {import('mupdf').PDFPage} */ (doc.loadPage(0));
			applyPatches(mupdf, doc, page, rects);
		}
		const pdf = Buffer.from(doc.saveToBuffer('garbage=compact,compress').asUint8Array());
		return { pdf, preview: await renderPreviewCore(pdf) };
	} finally {
		doc.destroy?.();
	}
};

// ─── Chạy trong worker thread ────────────────────────────────────────────────
// Bộ nhớ WASM của mupdf chỉ tăng không giảm: xử lý mẫu thật (ảnh nền 7680px)
// đẩy RSS lên ~400MB và giữ nguyên tới khi tiến trình chết — trong container
// backend 640MB là đủ làm sập. Worker riêng cho mỗi lần xử lý, xong thì thoát →
// trả lại toàn bộ. Xếp hàng từng mẫu một để 2 người tải cùng lúc không cộng dồn.
const WORKER_FILE = path.join(__dirname, 'certificateTemplateWorker.js');
const WORKER_TIMEOUT_MS = 120_000;
let queue = Promise.resolve();

// Kết quả qua structured clone: Buffer thành Uint8Array → đổi lại Buffer
const toBuffers = (r) => {
	if (r instanceof Uint8Array) return Buffer.from(r);
	if (!r || Array.isArray(r) || typeof r !== 'object') return r;
	const out = { ...r };
	for (const k of ['pdf', 'preview']) if (out[k]) out[k] = Buffer.from(out[k]);
	return out;
};

/**
 * @typedef {'prepare' | 'preview' | 'ink' | 'texts' | 'removeTexts' | 'patchRegions' | 'vectorTexts'} WorkerMode
 * @param {WorkerMode} mode
 * @param {Buffer} buffer
 * @param {any} [extra]  removeTexts: danh sách khung cần xoá
 * @returns {Promise<any>}
 */
const runInWorker = (mode, buffer, extra) =>
	new Promise((resolve, reject) => {
		const worker = new Worker(WORKER_FILE, { workerData: { mode, buffer, extra } });
		const timer = setTimeout(() => {
			worker.terminate();
			reject(httpError(422, 'Xử lý file mẫu quá lâu — file có thể quá phức tạp hoặc hỏng.'));
		}, WORKER_TIMEOUT_MS);
		worker.once('message', (msg) => {
			clearTimeout(timer);
			if (msg.error?.detail) logger.error(`[certificate] Lỗi xử lý mẫu PDF: ${msg.error.detail}`);
			if (msg.error) reject(httpError(msg.error.statusCode || 500, msg.error.message));
			else resolve(toBuffers(msg.result));
		});
		worker.once('error', (err) => {
			clearTimeout(timer);
			reject(err);
		});
		worker.once('exit', (code) => {
			clearTimeout(timer);
			if (code !== 0) reject(new Error(`Worker xử lý mẫu thoát với mã ${code}`));
		});
	});

/**
 * Xếp hàng chạy trong worker thread riêng (từng việc một).
 * @param {WorkerMode} mode
 * @param {Buffer} buffer
 * @param {any} [extra]
 * @returns {Promise<any>}
 */
const enqueue = (mode, buffer, extra) => {
	const run = queue.then(() => runInWorker(mode, buffer, extra));
	queue = run.catch(() => {});
	return run;
};
/** Làm sạch + dò ô + ảnh xem trước + các dòng chữ. @type {(buffer: Buffer) => Promise<PreparedTemplate>} */
const prepareTemplate = (buffer) => enqueue('prepare', buffer);
/** Ảnh nền cho mẫu đã lưu từ trước khi có màn chỉnh vị trí. @type {(pdf: Buffer) => Promise<Buffer>} */
const renderPreview = (pdf) => enqueue('preview', pdf);
/** Ảnh xám của mẫu để dò khoảng trống khi in. @type {(pdf: Buffer) => Promise<Ink>} */
const renderInk = (pdf) => enqueue('ink', pdf);
/** Dòng chữ của mẫu đã lưu từ trước khi sửa được chữ. @type {(pdf: Buffer) => Promise<TemplateText[]>} */
const extractTexts = (pdf) => enqueue('texts', pdf);
/** @type {(basePdf: Buffer, boxes: { x0: number, y0: number, x1: number, y1: number }[]) => Promise<{ pdf: Buffer, preview: Buffer }>} */
const removeTexts = (basePdf, boxes) => enqueue('removeTexts', basePdf, boxes);
/** Mẫu nét vẽ lưu trước khi nhận dấu ":": dò lại dòng. @type {(pdf: Buffer) => Promise<TemplateText[]>} */
const extractVectorTexts = (pdf) => enqueue('vectorTexts', pdf);
/** Mẫu nét vẽ: xoá các vùng bằng miếng vá nền. @type {(basePdf: Buffer, rects: { x0: number, y0: number, x1: number, y1: number }[]) => Promise<{ pdf: Buffer, preview: Buffer }>} */
const patchRegions = (basePdf, rects) => enqueue('patchRegions', basePdf, rects);

module.exports = {
	prepareTemplate,
	prepareTemplateCore,
	renderPreview,
	renderPreviewCore,
	renderInk,
	renderInkCore,
	extractTexts,
	extractTextsCore,
	removeTexts,
	removeTextsCore,
	patchRegions,
	patchRegionsCore,
	extractVectorTexts,
	SLOT_LABELS,
	SLOT_KEYS,
	SIGN_DATE,
	_test: { classify, findSlots },
};
