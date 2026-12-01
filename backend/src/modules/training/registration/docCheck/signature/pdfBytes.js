// Bộ đọc byte nhỏ cho chữ ký số trong PDF: tìm từ điển chữ ký qua /ByteRange, lấy /Contents ở
// đúng khe ByteRange chừa ra, phân loại phần nối thêm sau khi ký, đọc /DSS (pdf-lib).
// Từ điển chữ ký không thể nằm trong object stream nén (khe /Contents phải là byte thô trong file),
// nên quét byte là đủ để tìm hết chữ ký.
const MAX_SIGNATURES = 20;
const MAX_CONTENTS_BYTES = 2 * 1024 * 1024;
const MAX_DSS_ITEMS = 200;
const DICT_WINDOW = 64 * 1024;

/** File có phải PDF không (header %PDF- trong 1 KB đầu, như trình đọc PDF thường chấp nhận). */
const isPdf = (/** @type {Buffer} */ buf) => buf.subarray(0, 1024).includes('%PDF-');

/** PDF có mã hóa (/Encrypt trong trailer). */
const isEncrypted = (/** @type {string} */ s) => /\/Encrypt\s+(\d+\s+\d+\s+R|<<)/.test(s);

/** Độ dài phần tử DER ở đầu buf (bỏ phần đệm 0 phía sau). null nếu không đọc được. */
function derLength(/** @type {Buffer} */ buf) {
	if (buf.length < 2 || buf[0] !== 0x30) return null;
	const b = buf[1];
	if (b < 0x80) return 2 + b;
	const n = b & 0x7f;
	if (n === 0 || n > 4 || buf.length < 2 + n) return null; // 0x80 = độ dài bất định (BER) — không hỗ trợ
	let len = 0;
	for (let i = 0; i < n; i++) len = len * 256 + buf[2 + i];
	return 2 + n + len <= buf.length ? 2 + n + len : null;
}

/** Tên sau một khóa trong đoạn chữ của từ điển, vd /SubFilter /adbe.pkcs7.detached → 'adbe.pkcs7.detached'. */
const nameAfter = (/** @type {string} */ dict, key) =>
	dict.match(new RegExp(`/${key}\\s*/([A-Za-z0-9.#_+-]+)`))?.[1] ?? null;

/** Ngày PDF D:YYYYMMDDHHmmSS+07'00' → Date (null nếu không đọc được). */
function parsePdfDate(/** @type {string | null} */ s) {
	const m = s?.match(
		/^D?:?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?([Zz+-])?(\d{2})?'?(\d{2})?/,
	);
	if (!m) return null;
	const [, y, mo = '01', d = '01', h = '00', mi = '00', se = '00', sign, oh = '00', om = '00'] = m;
	let t = Date.UTC(+y, +mo - 1, +d, +h, +mi, +se);
	if (sign === '+' || sign === '-') t -= (sign === '+' ? 1 : -1) * (+oh * 60 + +om) * 60000;
	return Number.isNaN(t) ? null : new Date(t);
}

/**
 * @typedef {object} SignatureField
 * @property {number[]} byteRange [a, b, c, d]
 * @property {Buffer | null} contents DER của CMS (đã bỏ phần đệm), null nếu khe ByteRange hỏng
 * @property {Buffer | null} signedData nối 2 vùng ByteRange, null nếu ByteRange vượt quá file
 * @property {string | null} subFilter
 * @property {boolean} docTimeStamp /Type /DocTimeStamp (dấu thời gian tài liệu, ETSI.RFC3161)
 * @property {Date | null} pdfTime /M trong từ điển chữ ký (người ký tự khai)
 * @property {boolean} coversToEnd vùng ký phủ từ byte 0 tới hết file (cho phép khoảng trắng cuối)
 */

/**
 * Tìm mọi chữ ký trong file.
 * @param {Buffer} buf
 * @returns {{ fields: SignatureField[], malformed: number }} malformed = số /ByteRange không đọc được
 */
function findSignatureFields(buf) {
	const s = buf.toString('latin1');
	const re = /\/ByteRange\s*\[\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*\]/g;
	const total = (s.match(/\/ByteRange\b/g) ?? []).length;
	const seen = new Set();
	/** @type {SignatureField[]} */
	const fields = [];
	let parsed = 0;
	for (const m of s.matchAll(re)) {
		parsed++;
		const br = m.slice(1, 5).map(Number);
		const key = br.join(' ');
		if (seen.has(key)) continue; // cùng chữ ký được ghi lại ở bản cập nhật sau
		seen.add(key);
		if (fields.length >= MAX_SIGNATURES) break;
		fields.push(readField(buf, s, br, m.index));
	}
	return { fields, malformed: total - parsed };
}

/**
 * @param {Buffer} buf
 * @param {string} s buf ở dạng latin1
 * @param {number[]} br
 * @param {number} at vị trí /ByteRange
 * @returns {SignatureField}
 */
function readField(buf, s, br, at) {
	const [a, b, c, d] = br;
	const inFile = a >= 0 && b >= 0 && c >= a + b && d >= 0 && c + d <= buf.length;
	const signedData = inFile
		? Buffer.concat([buf.subarray(a, a + b), buf.subarray(c, c + d)])
		: null;
	let contents = null;
	if (
		inFile &&
		buf[a + b] === 0x3c &&
		buf[c - 1] === 0x3e &&
		c - a - b - 2 <= MAX_CONTENTS_BYTES * 2
	) {
		const hex = s.slice(a + b + 1, c - 1).replace(/\s+/g, '');
		if (/^[0-9a-fA-F]*$/.test(hex) && hex.length % 2 === 0) {
			const raw = Buffer.from(hex, 'hex');
			const len = derLength(raw);
			contents = len ? raw.subarray(0, len) : null;
		}
	}
	// Đoạn chữ của từ điển quanh /ByteRange, bỏ khe /Contents (hex dài) cho nhẹ
	const start = Math.max(0, s.lastIndexOf('obj', at), at - DICT_WINDOW);
	let end = s.indexOf('endobj', at);
	if (end < 0 || end - at > DICT_WINDOW + (c - a - b)) end = Math.min(s.length, at + DICT_WINDOW);
	const dict =
		inFile && a + b > start && c < end
			? s.slice(start, a + b) + s.slice(c, end)
			: s.slice(start, Math.min(end, at + DICT_WINDOW));
	const tail = buf.subarray(inFile ? c + d : buf.length).toString('latin1');
	return {
		byteRange: br,
		contents,
		signedData,
		subFilter: nameAfter(dict, 'SubFilter'),
		docTimeStamp: /\/Type\s*\/DocTimeStamp\b/.test(dict),
		pdfTime: parsePdfDate(dict.match(/\/M\s*\((D:[^)]*)\)/)?.[1] ?? null),
		coversToEnd: inFile && a === 0 && /^[\s\0]*$/.test(tail),
	};
}

// ─── Phân loại bản cập nhật nối sau chữ ký ────────────────────────────────────
// Trình đọc PDF (mupdf, Acrobat...) tìm đối tượng qua bảng xref ở `startxref` cuối file; pdf-lib
// quét tuần tự cả file và lấy bản xuất hiện sau cùng. Bản cập nhật chỉ được coi là "chỉ thêm /DSS"
// khi hai cách đọc ra CÙNG một tập đối tượng và tập đó khác bản đã ký đúng ở /DSS (/Extensions)
// của catalog. Không chắc ⇒ 'other' (fail closed).
const MAX_XREF_SECTIONS = 32;
const MAX_XREF_ENTRIES = 100_000;
const MAX_REF_WALK = 500_000;
const WS = '[\\0\\t\\n\\f\\r ]';
const DELIM = '[\\0\\t\\n\\f\\r ()<>\\[\\]{}/%]';

/** Giải mã #xx trong tên PDF (vd /P#61ge ⇒ /Page) — chỉ để dò từ khóa. */
const decodeNames = (/** @type {string} */ s) =>
	s.replace(/#([0-9A-Fa-f]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

/** Giá trị `startxref` cuối cùng trong chuỗi (trình đọc PDF dò ngược từ cuối file). */
const lastStartxref = (/** @type {string} */ s) => {
	const all = [...s.matchAll(new RegExp(`startxref${WS}+(\\d+)`, 'g'))];
	return all.length ? Number(all[all.length - 1][1]) : null;
};

/**
 * Đọc bảng xref cổ điển bắt đầu ở `at` (từ khóa `xref`). Mỗi mục đúng 20 byte như đặc tả —
 * khác dạng ⇒ null (trình đọc có thể hiểu khác bộ kiểm này).
 * @param {string} s cả file ở dạng latin1
 * @param {number} at
 * @returns {{ entries: Array<{ num: number, gen: number, off: number, used: boolean }>,
 *   trailerAt: number } | null}
 */
function readXrefTable(s, at) {
	const head = new RegExp(`${WS}*xref${WS}*?(?:\\r\\n|\\r|\\n)`, 'y');
	head.lastIndex = at;
	if (!head.exec(s)) return null;
	let i = head.lastIndex;
	const sub = /[\0\t\f ]*(\d+) (\d+)[\0\t\f ]*(?:\r\n|\r|\n)/y;
	const entry = /(\d{10}) (\d{5}) ([nf])(?: \r| \n|\r\n)/y;
	const trailer = new RegExp(`${WS}*trailer`, 'y');
	/** @type {Array<{ num: number, gen: number, off: number, used: boolean }>} */
	const entries = [];
	for (;;) {
		trailer.lastIndex = i;
		if (trailer.exec(s)) return { entries, trailerAt: trailer.lastIndex };
		sub.lastIndex = i;
		const m = sub.exec(s);
		if (!m) return null;
		i = sub.lastIndex;
		const first = Number(m[1]);
		const count = Number(m[2]);
		if (count > MAX_XREF_ENTRIES - entries.length) return null;
		for (let k = 0; k < count; k++) {
			entry.lastIndex = i;
			const e = entry.exec(s);
			if (!e) return null;
			i = entry.lastIndex;
			entries.push({ num: first + k, gen: Number(e[2]), off: Number(e[1]), used: e[3] === 'n' });
		}
	}
}

/**
 * Mọi tham chiếu gián tiếp (chuỗi "N G R") nằm trong các đối tượng cho trước.
 * @param {Iterable<any>} objects
 * @returns {Set<string> | null} null = quá nhiều để duyệt
 */
function collectRefs(objects) {
	const { PDFRef, PDFDict, PDFArray, PDFStream } = require('pdf-lib');
	/** @type {Set<string>} */
	const refs = new Set();
	const stack = [...objects];
	let steps = 0;
	while (stack.length) {
		if (++steps > MAX_REF_WALK) return null;
		const o = stack.pop();
		if (o instanceof PDFRef) refs.add(String(o));
		else if (o instanceof PDFStream) stack.push(o.dict);
		else if (o instanceof PDFDict) for (const [, v] of o.entries()) stack.push(v);
		else if (o instanceof PDFArray) stack.push(...o.asArray());
	}
	return refs;
}

/**
 * Kiểm bản cập nhật theo cấu trúc. true = chỉ thêm /DSS (/Extensions) vào catalog cùng các đối
 * tượng mới mà chỉ chúng trỏ tới; mọi đối tượng của bản đã ký giữ nguyên với CẢ cách đọc theo
 * xref lẫn cách quét tuần tự.
 * @param {Buffer} buf
 * @param {number} signedEnd
 * @param {string} t phần nối thêm (latin1)
 * @returns {Promise<boolean>}
 */
async function isDssOnlyUpdate(buf, signedEnd, t) {
	// 1. Chặn nhanh theo chữ (tên đã giải #xx): xref stream / object stream (đối tượng nén chỉ đọc
	//    được qua xref stream — bộ kiểm này chỉ hỗ trợ bảng xref cổ điển), và "N G obj" giấu trong
	//    thân stream (đích để trỏ xref vào giữa một đối tượng khác).
	const named = decodeNames(t);
	if (!/\/DSS\b/.test(named)) return false;
	if (/\/Type\s*\/(XRef|ObjStm)\b/.test(named) || /\/XRefStm\b/.test(named)) return false;
	for (const m of t.matchAll(/\bstream\r?\n([\s\S]*?)endstream/g))
		if (/(?:^|[^0-9])\d+\s+\d+\s+obj\b/.test(m[1])) return false;

	const {
		PDFDocument,
		PDFName,
		PDFDict,
		PDFRef,
		PDFNumber,
		PDFRawStream,
		PDFContext,
		PDFObjectParser,
	} = require('pdf-lib');
	const load = (/** @type {Uint8Array} */ b) =>
		PDFDocument.load(b, {
			ignoreEncryption: true,
			updateMetadata: false,
			throwOnInvalidObject: true,
		});
	const before = await load(buf.subarray(0, signedEnd));
	const after = await load(buf);
	const parseAt = (/** @type {number} */ pos, context) =>
		PDFObjectParser.forBytes(buf.subarray(pos), context).parseObject();

	// 2. Chuỗi xref mà trình đọc PDF đi theo: startxref cuối ⇒ bảng xref cổ điển trong phần nối
	//    thêm ⇒ /Prev ... ⇒ đúng startxref của bản đã ký.
	const s = buf.toString('latin1');
	const signedXref = lastStartxref(s.slice(0, signedEnd));
	let at = lastStartxref(t);
	if (signedXref === null || at === null) return false;
	/** @type {Array<{ num: number, gen: number, off: number, used: boolean }>} */
	const entries = [];
	/** @type {any} */
	let lastTrailer = null;
	const visited = new Set();
	for (;;) {
		if (at < signedEnd || visited.has(at) || visited.size >= MAX_XREF_SECTIONS) return false;
		visited.add(at);
		const sec = readXrefTable(s, at);
		if (!sec) return false;
		const trailer = parseAt(sec.trailerAt, PDFContext.create());
		if (!(trailer instanceof PDFDict) || trailer.has(PDFName.of('XRefStm'))) return false;
		lastTrailer ??= trailer;
		for (const e of sec.entries) entries.push(e);
		if (entries.length > MAX_XREF_ENTRIES) return false;
		const prev = trailer.get(PDFName.of('Prev'));
		if (!(prev instanceof PDFNumber)) return false;
		if (prev.asNumber() < signedEnd) {
			if (prev.asNumber() !== signedXref) return false;
			break;
		}
		at = prev.asNumber();
	}

	// 3. Trailer mà trình đọc dùng và trailer pdf-lib thấy: cùng /Root, /Encrypt với bản đã ký
	const rootRef = String(before.context.trailerInfo.Root);
	if (String(lastTrailer.get(PDFName.of('Root'))) !== rootRef) return false;
	if (String(after.context.trailerInfo.Root) !== rootRef) return false;
	const enc = (/** @type {any} */ v) => (v === undefined ? '' : String(v));
	if (enc(lastTrailer.get(PDFName.of('Encrypt'))) !== enc(before.context.trailerInfo.Encrypt))
		return false;
	if (enc(after.context.trailerInfo.Encrypt) !== enc(before.context.trailerInfo.Encrypt))
		return false;

	// 4. Mỗi mục xref trong phần nối thêm trỏ đúng đầu đối tượng cùng số hiệu, và đối tượng đọc ở đó
	//    trùng với đối tượng pdf-lib thấy cho số hiệu ấy. Không xóa (mục 'f') đối tượng đã ký,
	//    không đổi số thế hệ, không trỏ ngược vào vùng đã ký.
	/** @type {Map<number, number>} */
	const signedGen = new Map();
	for (const [ref] of before.context.enumerateIndirectObjects())
		signedGen.set(ref.objectNumber, ref.generationNumber);
	const header = new RegExp(`${WS}*(\\d+)${WS}+(\\d+)${WS}+obj(?=${DELIM}|$)`, 'y');
	for (const e of entries) {
		if (!e.used) {
			if (e.num !== 0 && signedGen.has(e.num)) return false;
			continue;
		}
		if (e.off < signedEnd || e.off >= buf.length) return false;
		if (signedGen.has(e.num) && signedGen.get(e.num) !== e.gen) return false;
		header.lastIndex = e.off;
		const h = header.exec(s);
		if (!h || Number(h[1]) !== e.num || Number(h[2]) !== e.gen) return false;
		const obj = parseAt(header.lastIndex, after.context);
		const seen = after.context.lookup(PDFRef.of(e.num, e.gen));
		if (!seen) return false;
		// /Length phải đúng độ dài thân stream pdf-lib đọc được — lệch thì trình đọc theo /Length
		// sẽ lấy thêm / bớt byte so với pdf-lib
		for (const o of [obj, seen]) {
			if (!(o instanceof PDFRawStream)) continue;
			const len = o.dict.lookup(PDFName.of('Length'));
			if (!(len instanceof PDFNumber) || len.asNumber() !== o.contents.length) return false;
		}
		if (obj.toString() !== seen.toString()) return false;
	}

	// 5. Catalog: chỉ khác ở /DSS, /Extensions; phải có /DSS
	if (!after.catalog.get(PDFName.of('DSS'))) return false;
	const ALLOWED = new Set(['/DSS', '/Extensions']);
	const keys = (/** @type {any} */ d) =>
		d
			.keys()
			.map(String)
			.filter((/** @type {string} */ k) => !ALLOWED.has(k))
			.sort();
	const bk = keys(before.catalog);
	if (bk.join(' ') !== keys(after.catalog).join(' ')) return false;
	for (const k of bk) {
		const n = PDFName.of(k.slice(1));
		if (String(before.catalog.get(n)) !== String(after.catalog.get(n))) return false;
	}

	// 6. Mọi đối tượng khác của bản đã ký giữ nguyên
	const beforeObjs = before.context.enumerateIndirectObjects();
	const known = new Set();
	for (const [ref, obj] of beforeObjs) {
		known.add(String(ref));
		if (String(ref) === rootRef) continue;
		const now = after.context.lookup(ref);
		if (!now || now.toString() !== obj.toString()) return false;
	}

	// 7. Đối tượng mới không được là đích của tham chiếu có sẵn trong bản đã ký (tham chiếu treo
	//    lúc ký ⇒ thêm sau là đổi nội dung)
	const signedRefs = collectRefs(beforeObjs.map(([, o]) => o));
	if (!signedRefs) return false;
	for (const [ref] of after.context.enumerateIndirectObjects()) {
		const r = String(ref);
		if (!known.has(r) && signedRefs.has(r)) return false;
	}
	return true;
}

/**
 * Phân loại phần nối thêm sau vùng đã ký (bản cập nhật tăng dần).
 * 'none' = không có; 'ltv' = chỉ thêm /DSS (dữ liệu kiểm chứng dài hạn, không đổi nội dung) —
 * kiểm theo cấu trúc (isDssOnlyUpdate); 'other' = có thay đổi khác hoặc không chắc.
 * @param {Buffer} buf
 * @param {number} signedEnd byte cuối cùng được ký (c + d lớn nhất)
 * @returns {Promise<'none' | 'ltv' | 'other'>}
 */
async function classifyAppendedUpdate(buf, signedEnd) {
	const t = buf.subarray(signedEnd).toString('latin1');
	if (/^[\s\0]*$/.test(t)) return 'none';
	try {
		return (await isDssOnlyUpdate(buf, signedEnd, t)) ? 'ltv' : 'other';
	} catch {
		return 'other'; // pdf-lib không đọc được ⇒ không chắc
	}
}

/**
 * Đọc /DSS (Document Security Store) của PDF: chứng thư, OCSP, CRL nhúng để kiểm chứng dài hạn.
 * @param {Buffer} buf
 * @returns {Promise<{ certs: Buffer[], ocsps: Buffer[], crls: Buffer[] } | null>}
 */
async function readDss(buf) {
	if (!buf.includes('/DSS')) return null;
	const {
		PDFDocument,
		PDFName,
		PDFDict,
		PDFArray,
		PDFRawStream,
		decodePDFRawStream,
	} = require('pdf-lib');
	const doc = await PDFDocument.load(buf, {
		ignoreEncryption: true,
		updateMetadata: false,
		throwOnInvalidObject: false,
	});
	const dss = doc.catalog.lookupMaybe(PDFName.of('DSS'), PDFDict);
	if (!dss) return null;
	const grab = (/** @type {string} */ key) => {
		const arr = dss.lookupMaybe(PDFName.of(key), PDFArray);
		const out = [];
		for (let i = 0; arr && i < arr.size() && i < MAX_DSS_ITEMS; i++) {
			try {
				const st = arr.lookup(i);
				if (st instanceof PDFRawStream) out.push(Buffer.from(decodePDFRawStream(st).decode()));
			} catch {
				/* luồng hỏng — bỏ qua */
			}
		}
		return out;
	};
	return { certs: grab('Certs'), ocsps: grab('OCSPs'), crls: grab('CRLs') };
}

module.exports = { isPdf, isEncrypted, findSignatureFields, classifyAppendedUpdate, readDss };
