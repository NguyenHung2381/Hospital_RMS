// Dựng chuỗi chứng thư từ chứng thư người ký tới một gốc tin cậy. File thuần, không gọi mạng:
// chỉ dùng chứng thư nhúng trong chữ ký / DSS của PDF và bộ CA (trustStore).
const cms = require('./cms');

const MAX_DEPTH = 8;

/** @typedef {import('crypto').X509Certificate} X509Certificate */
/** @typedef {import('./trustStore').TrustStore} TrustStore */
/** @typedef {'trusted' | 'untrusted' | 'incomplete'} ChainStatus */

const RANK = { trusted: 3, untrusted: 2, incomplete: 1 };

const issuedBy = (/** @type {X509Certificate} */ child, /** @type {X509Certificate} */ parent) => {
	try {
		return child.checkIssued(parent) && child.verify(parent.publicKey);
	} catch {
		return false;
	}
};

/** Gộp, bỏ trùng theo vân tay. */
const uniq = (/** @type {X509Certificate[]} */ certs) => {
	const seen = new Map();
	for (const c of certs) if (c && !seen.has(c.fingerprint256)) seen.set(c.fingerprint256, c);
	return [...seen.values()];
};

/**
 * @param {X509Certificate} leaf
 * @param {X509Certificate[]} pool chứng thư nhúng trong file (CMS, DSS)
 * @param {TrustStore} trust
 * @returns {{ status: ChainStatus, path: X509Certificate[] }} path bắt đầu bằng leaf; trusted thì
 *   phần tử cuối là gốc tin cậy
 */
function buildChain(leaf, pool, trust) {
	const candidates = uniq([...pool, ...trust.intermediates, ...trust.roots]);
	/** @returns {{ status: ChainStatus, path: X509Certificate[] }} */
	const visit = (/** @type {X509Certificate[]} */ path) => {
		const cert = path[path.length - 1];
		if (trust.isRoot(cert)) return { status: 'trusted', path };
		/** @type {{ status: ChainStatus, path: X509Certificate[] }} */
		let best = { status: issuedBy(cert, cert) ? 'untrusted' : 'incomplete', path };
		if (best.status === 'untrusted' || path.length > MAX_DEPTH) return best;
		for (const parent of candidates) {
			if (path.includes(parent) || parent.fingerprint256 === cert.fingerprint256) continue;
			// CA trung gian phải là CA (basicConstraints); gốc tin cậy là điểm neo nên được miễn
			if (!parent.ca && !trust.isRoot(parent)) continue;
			if (!issuedBy(cert, parent)) continue;
			const r = visit([...path, parent]);
			if (r.status === 'trusted') return r;
			if (RANK[r.status] > RANK[best.status]) best = r;
		}
		return best;
	};
	return visit([leaf]);
}

/** Chứng thư còn hiệu lực tại thời điểm t. */
const validAt = (/** @type {X509Certificate} */ c, /** @type {Date} */ t) =>
	new Date(c.validFrom).getTime() <= t.getTime() && t.getTime() <= new Date(c.validTo).getTime();

// ─── Mục đích dùng khóa (keyUsage / extKeyUsage) ────────────────────────────────
const EKU = {
	any: '2.5.29.37.0',
	clientAuth: '1.3.6.1.5.5.7.3.2',
	emailProtection: '1.3.6.1.5.5.7.3.4',
	timeStamping: '1.3.6.1.5.5.7.3.8',
	documentSigning: '1.3.6.1.5.5.7.3.36',
	adobeAuthenticDocuments: '1.2.840.113583.1.1.5',
	msDocumentSigning: '1.3.6.1.4.1.311.10.3.12',
};
// EKU chấp nhận cho chứng thư ký văn bản. clientAuth: chứng thư cá nhân trên token của các CA Việt
// Nam (VNPT-CA, Viettel-CA...) thường chỉ ghi clientAuth + emailProtection mà vẫn dùng ký PDF.
const DOCUMENT_EKUS = new Set([
	EKU.any,
	EKU.clientAuth,
	EKU.emailProtection,
	EKU.documentSigning,
	EKU.adobeAuthenticDocuments,
	EKU.msDocumentSigning,
]);

/**
 * Đọc keyUsage / extKeyUsage của chứng thư. null = chứng thư không có phần mở rộng đó (không giới
 * hạn). Phần mở rộng hỏng ⇒ `malformed` (coi như không phù hợp).
 * @param {X509Certificate} x
 * @returns {{ keyUsage: { digitalSignature: boolean, nonRepudiation: boolean } | null,
 *   eku: string[] | null, malformed: boolean }}
 */
function certUsage(x) {
	/** @type {{ keyUsage: { digitalSignature: boolean, nonRepudiation: boolean } | null, eku: string[] | null, malformed: boolean }} */
	const out = { keyUsage: null, eku: null, malformed: false };
	try {
		for (const ext of cms.toPki(x).extensions ?? []) {
			if (ext.extnID === '2.5.29.15') {
				// BIT STRING — valueBlock là kiểu hợp của asn1js, chỉ BIT STRING có valueHexView
				/** @type {any} */
				const bits = cms.parseDer(cms.octets(ext.extnValue)).valueBlock;
				const b0 = Buffer.from(bits.valueHexView)[0] ?? 0;
				out.keyUsage = { digitalSignature: !!(b0 & 0x80), nonRepudiation: !!(b0 & 0x40) };
			} else if (ext.extnID === '2.5.29.37') {
				// SEQUENCE OF OID — chỉ khối dựng sẵn (constructed) mới có value
				/** @type {any} */
				const seq = cms.parseDer(cms.octets(ext.extnValue)).valueBlock;
				out.eku = (seq.value ?? []).map((/** @type {any} */ o) => o.valueBlock.toString());
			}
		}
	} catch {
		out.malformed = true;
	}
	return out;
}

/**
 * Chứng thư có được dùng cho mục đích này không.
 *   document  ký văn bản: keyUsage (nếu có) phải có digitalSignature hoặc nonRepudiation; EKU (nếu
 *             có) phải có một mục hợp với ký văn bản (DOCUMENT_EKUS).
 *   timestamp ký dấu thời gian RFC 3161: BẮT BUỘC có EKU id-kp-timeStamping (RFC 3161 §2.3);
 *             keyUsage (nếu có) như trên.
 * @param {X509Certificate} x
 * @param {'document' | 'timestamp'} purpose
 * @returns {boolean}
 */
function usableFor(x, purpose) {
	const u = certUsage(x);
	if (u.malformed) return false;
	if (u.keyUsage && !u.keyUsage.digitalSignature && !u.keyUsage.nonRepudiation) return false;
	if (purpose === 'timestamp') return !!u.eku?.includes(EKU.timeStamping);
	return !u.eku || u.eku.some((o) => DOCUMENT_EKUS.has(o));
}

module.exports = { buildChain, validAt, issuedBy, uniq, certUsage, usableFor, EKU };
