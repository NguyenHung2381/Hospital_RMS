// Xác thực chữ ký số trong file PDF (PAdES / adbe.pkcs7) — module thuần, không gọi mạng, không
// ghi đĩa. Chỉ để CẢNH BÁO người duyệt: kết quả không tự từ chối hồ sơ. Không lưu chữ trong file.
//
//   Dùng (từ thư mục docCheck/): lấy verifyPdfSignatures từ module ./signature/pdfSignature
//   const r = await verifyPdfSignatures(buffer);           // bộ CA mặc định (src/assets/trust)
//   const r = await verifyPdfSignatures(buffer, { trust }); // bộ CA riêng (createTrustStore)
//
// Với mỗi chữ ký: toàn vẹn (băm vùng ByteRange khớp messageDigest + chữ ký CMS đúng), ByteRange có
// phủ hết file không, chuỗi chứng thư tới gốc tin cậy, mục đích dùng khóa của chứng thư (keyUsage /
// extKeyUsage), hiệu lực chứng thư tại thời điểm ký (ưu tiên dấu thời gian RFC 3161 của chứng thư
// có EKU timeStamping, không có thì signingTime → 'claimed' = người ký TỰ KHAI), thu hồi (chỉ
// OCSP/CRL nhúng sẵn), và phiên bản (revision) của file mà chữ ký phủ: nội dung thêm sau một chữ
// ký — kể cả khi một chữ ký sau phủ tới cuối file — đều được phân loại và báo.
// Không bao giờ ném lỗi: file hỏng / có mật khẩu → verdict 'none' hoặc 'invalid' kèm cảnh báo.
const crypto = require('crypto');
const { normalize, fuzzyHas } = require('../docCheckRules');
const { loadTrustStore } = require('./trustStore');
const { buildChain, validAt, usableFor } = require('./chain');
const { checkRevocation } = require('./revocation');
const cms = require('./cms');
const pdf = require('./pdfBytes');

/**
 * @typedef {'valid' | 'invalid' | 'modified' | 'untrusted' | 'none'} Verdict
 *   valid      mọi chữ ký nguyên vẹn, chuỗi tới gốc tin cậy, chứng thư còn hạn & chưa thu hồi lúc ký
 *   invalid    có chữ ký hỏng (nội dung bị sửa trong vùng ký, sai chữ ký), chứng thư hết hạn hoặc
 *              bị thu hồi tại thời điểm ký
 *   modified   chữ ký nguyên vẹn nhưng file có thêm nội dung sau khi ký (bản cập nhật tăng dần)
 *   untrusted  chữ ký nguyên vẹn nhưng chứng thư không nối được tới gốc tin cậy
 *   none       không có chữ ký số (hoặc không phải PDF đọc được)
 *
 * @typedef {object} SignatureResult
 * @property {'signature' | 'timestamp'} kind timestamp = dấu thời gian tài liệu (DocTimeStamp)
 * @property {string | null} sub_filter vd adbe.pkcs7.detached, ETSI.CAdES.detached
 * @property {boolean} covers_whole_file
 * @property {boolean} integrity
 * @property {'trusted' | 'untrusted' | 'incomplete'} chain
 * @property {boolean | null} key_usage_ok chứng thư có dùng được cho việc này (ký văn bản / ký dấu
 *   thời gian) theo keyUsage / extKeyUsage; null = chưa kiểm (không có chứng thư)
 * @property {boolean | null} cert_valid_at_signing null = không biết thời điểm ký
 * @property {'tsa' | 'claimed' | null} time_source claimed = thời điểm do người ký TỰ KHAI (không có
 *   dấu thời gian tin cậy) — không phải bằng chứng về thời điểm ký
 * @property {'good' | 'revoked' | 'unknown'} revocation
 * @property {{ cn: string | null, o: string | null, serial: string, issuer_cn: string | null } | null} signer
 * @property {string | null} signed_at ISO 8601
 * @property {number | null} revision phiên bản của file mà chữ ký này đóng (1 = bản đầu tiên); chữ
 *   ký phủ các phiên bản 1..revision. null = ByteRange không đọc được
 * @property {number} revisions tổng số phiên bản của file (kể cả bản cập nhật cuối không có chữ ký)
 * @property {'none' | 'ltv' | 'other' | null} updated_after phần nối thêm sau vùng chữ ký này
 *   phủ: none = không có; ltv = chỉ thêm /DSS; other = có thay đổi khác (chữ ký sau, sửa nội
 *   dung...) mà chữ ký này không bảo đảm. null = không xác định
 * @property {string[]} warnings
 *
 * @typedef {object} PdfSignatureResult
 * @property {Verdict} verdict
 * @property {string[]} warnings mã cảnh báo (gộp của cả file và từng chữ ký, không trùng)
 * @property {SignatureResult[]} signatures
 */

/** @param {SignatureResult} s */
const statusOf = (s) => {
	if (
		!s.integrity ||
		s.revocation === 'revoked' ||
		s.cert_valid_at_signing === false ||
		s.key_usage_ok === false
	)
		return 'invalid';
	return s.chain === 'trusted' ? 'valid' : 'untrusted';
};

const toX509 = (/** @type {Buffer} */ der) => {
	try {
		return new crypto.X509Certificate(der);
	} catch {
		return null;
	}
};

/**
 * Chuỗi, hiệu lực lúc ký, thu hồi — dùng chung cho chữ ký và dấu thời gian tài liệu.
 * @param {SignatureResult} sig
 * @param {crypto.X509Certificate} leaf
 * @param {crypto.X509Certificate[]} pool
 * @param {Date | null} at
 * @param {{ ocsps: Buffer[], crls: Buffer[] }} rev
 * @param {import('./trustStore').TrustStore} trust
 * @param {'document' | 'timestamp'} purpose
 */
function assessCert(sig, leaf, pool, at, rev, trust, purpose) {
	const w = sig.warnings;
	sig.signer = cms.describeSigner(leaf);
	sig.key_usage_ok = usableFor(leaf, purpose);
	if (!sig.key_usage_ok)
		w.push(purpose === 'timestamp' ? 'timestamp_signer_not_tsa' : 'cert_not_for_signing');
	const chain = buildChain(leaf, pool, trust);
	sig.chain = chain.status;
	if (chain.status === 'incomplete') w.push('chain_incomplete');
	else if (chain.status === 'untrusted') w.push('untrusted_root');
	if (at) {
		sig.cert_valid_at_signing = chain.path.every((c) => validAt(c, at));
		if (!sig.cert_valid_at_signing) w.push('cert_not_valid_at_signing');
	} else w.push('no_signing_time');
	const r = checkRevocation({ leaf, issuer: chain.path[1] ?? null, at, ...rev });
	sig.revocation = r.status;
	if (r.status === 'revoked') w.push('cert_revoked');
}

/**
 * Kết quả rỗng (chưa kiểm được gì) của một ô chữ ký.
 * @param {import('./pdfBytes').SignatureField} f
 * @param {'signature' | 'timestamp'} kind
 * @param {string[]} warnings
 * @returns {SignatureResult}
 */
const blankResult = (f, kind, warnings) => ({
	kind,
	sub_filter: f.subFilter,
	covers_whole_file: f.coversToEnd,
	integrity: false,
	chain: 'incomplete',
	key_usage_ok: null,
	cert_valid_at_signing: null,
	time_source: null,
	revocation: 'unknown',
	signer: null,
	signed_at: null,
	revision: null,
	revisions: 0,
	updated_after: null,
	warnings,
});

/**
 * @param {import('./pdfBytes').SignatureField} f
 * @param {{ trust: import('./trustStore').TrustStore, dss: { certs: Buffer[], ocsps: Buffer[], crls: Buffer[] } | null, dssCerts: Array<{ pki: any, x509: crypto.X509Certificate }> }} ctx
 * @returns {SignatureResult}
 */
function verifyField(f, { trust, dss, dssCerts }) {
	/** @type {string[]} */
	const w = [];
	const timestamp = f.docTimeStamp || f.subFilter === 'ETSI.RFC3161';
	const sig = blankResult(f, timestamp ? 'timestamp' : 'signature', w);
	if (!f.signedData || !f.contents) {
		w.push('signature_malformed');
		return sig;
	}
	if (f.byteRange[0] !== 0) w.push('byterange_not_from_start');
	const dssX509 = dssCerts.map((c) => c.x509);
	const dssRev = { ocsps: dss?.ocsps ?? [], crls: dss?.crls ?? [] };

	if (timestamp) {
		const ts = cms.verifyTimeStampToken(cms.parseDer(f.contents), f.signedData, [
			...dssX509,
			...trust.intermediates,
		]);
		if (!ts.signerCert) {
			w.push(ts.reason ?? 'timestamp_malformed');
			return sig;
		}
		sig.integrity = ts.ok;
		if (!ts.ok) w.push(ts.reason);
		sig.signed_at = ts.genTime?.toISOString() ?? null;
		sig.time_source = ts.genTime ? 'tsa' : null;
		const emb = ts.sd.signerInfos[0] ? cms.embeddedRevocation(ts.sd, ts.sd.signerInfos[0]) : null;
		assessCert(
			sig,
			ts.signerCert,
			[...ts.certs, ...dssX509],
			ts.genTime,
			{
				ocsps: [...(emb?.ocsps ?? []), ...dssRev.ocsps],
				crls: [...(emb?.crls ?? []), ...dssRev.crls],
			},
			trust,
			'timestamp',
		);
		return sig;
	}

	const sd = cms.parseSignedData(f.contents);
	const si = sd.signerInfos?.[0];
	if (!si) {
		w.push('signature_malformed');
		return sig;
	}
	if (sd.signerInfos.length > 1) w.push('multiple_signer_infos');
	const certs = cms.embeddedCerts(sd);
	const signer = cms.findSignerCert(si, [...certs, ...dssCerts]);
	if (!signer) {
		w.push('signer_cert_missing');
		return sig;
	}

	// adbe.pkcs7.sha1: nội dung được ký là SHA-1 của vùng ByteRange, nằm trong eContent
	let content = f.signedData;
	const ec = sd.encapContentInfo?.eContent;
	if (ec) {
		const inner = cms.octets(ec);
		if (!crypto.createHash('sha1').update(f.signedData).digest().equals(inner)) {
			w.push('digest_mismatch');
			sig.signer = cms.describeSigner(signer.x509);
			return sig;
		}
		content = inner;
	}
	const v = cms.verifySignerInfo(si, content, signer.x509);
	sig.integrity = v.ok;
	if (!v.ok) w.push(v.reason);

	// Thời điểm ký: dấu thời gian RFC 3161 của TSA tin cậy (chứng thư có EKU timeStamping); không
	// thì thời điểm người ký tự khai ('claimed')
	/** @type {Date | null} */
	let at = null;
	const pool = [...certs.map((c) => c.x509), ...dssX509];
	const token = cms.attrValue(si.unsignedAttrs, cms.OID.timeStampToken);
	if (token) {
		const ts = cms.verifyTimeStampToken(token, cms.octets(si.signature), [
			...pool,
			...trust.intermediates,
		]);
		if (!ts.ok) w.push(ts.reason);
		else if (!usableFor(ts.signerCert, 'timestamp')) w.push('timestamp_signer_not_tsa');
		else if (
			buildChain(ts.signerCert, [...ts.certs, ...pool], trust).status === 'trusted' &&
			validAt(ts.signerCert, ts.genTime)
		) {
			at = ts.genTime;
			sig.time_source = 'tsa';
		} else w.push('timestamp_untrusted');
	}
	if (!at) {
		at = cms.signingTime(si) ?? f.pdfTime;
		if (at) sig.time_source = 'claimed';
	}
	sig.signed_at = at ? at.toISOString() : null;

	const emb = cms.embeddedRevocation(sd, si);
	assessCert(
		sig,
		signer.x509,
		pool,
		at,
		{
			ocsps: [...emb.ocsps, ...dssRev.ocsps],
			crls: [...emb.crls, ...dssRev.crls],
		},
		trust,
		'document',
	);
	return sig;
}

/**
 * Phiên bản (revision) mà từng chữ ký phủ, và phân loại phần nối thêm sau MỖI chữ ký — không bỏ
 * qua chỉ vì có một chữ ký (sau) phủ tới cuối file: chữ ký sau (vd của chính người nộp, bằng
 * chứng thư cá nhân dưới CA tin cậy) không bảo đảm cho chữ ký trước rằng phần thêm vào là vô hại.
 * Ghi vào từng chữ ký revision / revisions / updated_after (+ cảnh báo 'updated_after_signing').
 *   - sau chữ ký CUỐI: chỉ /DSS ⇒ 'updated_after_signing_ltv'; khác ⇒ 'modified_after_signing' và
 *     trả true (verdict 'modified') — như trước;
 *   - sau một chữ ký TRƯỚC có thay đổi khác /DSS (thêm chữ ký sau, có thể kèm sửa nội dung — bộ
 *     phân loại không tách được hai việc này) ⇒ 'updated_after_earlier_signature'. Không đổi
 *     verdict (văn bản ký nhiều người / ký + đóng dấu số là bình thường); signatureRules hiện
 *     thành cảnh báo cho người duyệt.
 * @param {Buffer} buf
 * @param {import('./pdfBytes').SignatureField[]} fields
 * @param {SignatureResult[]} signatures cùng thứ tự với fields
 * @param {Set<string>} warnings
 * @returns {Promise<boolean>} true = có nội dung thêm sau chữ ký cuối (không phải chỉ /DSS)
 */
async function classifyRevisions(buf, fields, signatures, warnings) {
	const endOf = (/** @type {import('./pdfBytes').SignatureField} */ f) =>
		f.signedData ? f.byteRange[2] + f.byteRange[3] : null;
	const ends = [...new Set(fields.map(endOf).filter((e) => e !== null))].sort((a, b) => a - b);
	const lastEnd = ends.length ? ends[ends.length - 1] : 0;
	/** @type {Map<number, 'none' | 'ltv' | 'other'>} */
	const kindAfter = new Map();
	// Từ chữ ký sau cùng ngược về trước: phần nối sau chữ ký trước CHỨA phần nối sau chữ ký sau,
	// nên khi đã 'other' thì mọi chữ ký trước đó cũng 'other' (khỏi nạp lại file)
	let other = false;
	for (const end of [...ends].reverse()) {
		const k = other ? 'other' : await pdf.classifyAppendedUpdate(buf, end);
		kindAfter.set(end, k);
		if (k === 'other') other = true;
	}
	const lastKind = kindAfter.get(lastEnd) ?? (await pdf.classifyAppendedUpdate(buf, lastEnd));
	const revisions = ends.length + (lastKind === 'none' ? 0 : 1);

	let earlierChanged = false;
	fields.forEach((f, i) => {
		const s = signatures[i];
		s.revisions = revisions;
		const end = endOf(f);
		if (end === null) return;
		s.revision = ends.indexOf(end) + 1;
		s.updated_after = kindAfter.get(end) ?? null;
		if (s.updated_after === 'other' && end < lastEnd) {
			s.warnings.push('updated_after_signing');
			earlierChanged = true;
		}
	});
	if (earlierChanged) warnings.add('updated_after_earlier_signature');

	// Phần nối sau chữ ký cuối: chỉ bỏ qua khi trông như chỉ bổ sung dữ liệu kiểm chứng (/DSS)
	if (lastKind === 'ltv') warnings.add('updated_after_signing_ltv');
	else if (lastKind === 'other') {
		warnings.add('modified_after_signing');
		return true;
	}
	return false;
}

/**
 * @param {Buffer} buf
 * @param {import('./trustStore').TrustStore} trust
 * @returns {Promise<PdfSignatureResult>}
 */
async function run(buf, trust) {
	/** @type {Set<string>} */
	const warnings = new Set();
	const done = (/** @type {Verdict} */ verdict, signatures = []) => ({
		verdict,
		warnings: [...warnings, ...signatures.flatMap((s) => s.warnings)].filter(
			(x, i, a) => a.indexOf(x) === i,
		),
		signatures,
	});
	if (!Buffer.isBuffer(buf) || !pdf.isPdf(buf)) {
		warnings.add('pdf_unreadable');
		return done('none');
	}
	if (pdf.isEncrypted(buf.toString('latin1'))) warnings.add('pdf_encrypted');
	const { fields, malformed } = pdf.findSignatureFields(buf);
	if (malformed) warnings.add('signature_malformed');
	if (!fields.length) return done(malformed ? 'invalid' : 'none');

	let dss = null;
	try {
		dss = await pdf.readDss(buf);
	} catch {
		warnings.add('dss_unreadable');
	}
	const dssCerts = (dss?.certs ?? [])
		.map(toX509)
		.filter(Boolean)
		.flatMap((x509) => {
			try {
				return [{ pki: cms.toPki(x509), x509 }];
			} catch {
				return [];
			}
		});

	/** @type {SignatureResult[]} */
	const signatures = fields.map((f) => {
		try {
			return verifyField(f, { trust, dss, dssCerts });
		} catch {
			return blankResult(f, 'signature', ['signature_malformed']);
		}
	});

	let modified = signatures.some((s) => s.warnings.includes('byterange_not_from_start'));
	if (await classifyRevisions(buf, fields, signatures, warnings)) modified = true;

	const statuses = signatures.map(statusOf);
	if (malformed || statuses.includes('invalid')) return done('invalid', signatures);
	if (modified) return done('modified', signatures);
	if (statuses.includes('untrusted')) return done('untrusted', signatures);
	return done('valid', signatures);
}

/**
 * Xác thực mọi chữ ký số trong PDF. Không ném lỗi.
 * @param {Buffer} buf nội dung file PDF
 * @param {{ trust?: import('./trustStore').TrustStore }} [opts] trust mặc định: loadTrustStore()
 * @returns {Promise<PdfSignatureResult>}
 */
async function verifyPdfSignatures(buf, { trust } = {}) {
	try {
		return await run(buf, trust ?? loadTrustStore());
	} catch {
		return { verdict: 'invalid', warnings: ['verify_failed'], signatures: [] };
	}
}

/**
 * So mờ tên tổ chức trên chứng thư người ký (O, hoặc CN với chứng thư của tổ chức) với tên đơn vị
 * cho trước. Bỏ dấu, không phân biệt hoa thường, chịu sai ~20% ký tự; khớp cả khi tên trên chứng
 * thư nằm trong tên đơn vị (đơn vị ghi kèm cấp trên) và ngược lại.
 * @param {{ cn?: string | null, o?: string | null } | null | undefined} signer
 * @param {string | null | undefined} unitName
 * @returns {boolean | null} null = thiếu dữ liệu để so
 */
function matchSignerOrganization(signer, unitName) {
	const unit = normalize(unitName);
	const parts = [signer?.o, signer?.cn].map((p) => normalize(p)).filter(Boolean);
	if (!unit || !parts.length) return null;
	const text = parts.join(' ');
	if (fuzzyHas(text, text.split(' '), unit)) return true;
	const unitWords = unit.split(' ');
	return parts.some((p) => p.split(' ').length >= 2 && fuzzyHas(unit, unitWords, p));
}

module.exports = { verifyPdfSignatures, matchSignerOrganization };
