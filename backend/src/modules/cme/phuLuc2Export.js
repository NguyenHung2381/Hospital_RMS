/**
 * phuLuc2Export.js — trả giấy chứng nhận Phụ lục II về trình duyệt: 1 file PDF, hoặc ZIP mỗi
 * người 1 file (ghi thẳng ra response, không giữ cả gói trong RAM). Ký số bằng chứng thư bệnh
 * viện là tùy chọn, cần quyền signing:sign (như giấy hội nghị — seminarCertificateService).
 */
const { httpError } = require('../../utils/httpError');
const { ZipStoreWriter } = require('../../utils/zipStoreWriter');
const { hasPermission } = require('../../permissions/authz');
const signingService = require('../signing/signingService');
const { renderPhuLuc2 } = require('./phuLuc2Pdf');

// Số giấy gửi ký số cùng lúc (mỗi giấy 1 request tới HSM)
const SIGN_BATCH = 4;

/**
 * Hàm ký (pdf, ref) ⇒ pdf đã ký, hoặc null khi không yêu cầu ký.
 * @param {any} user  req.user
 * @param {unknown} wanted  true / "true" / "1"
 * @param {{ docType: string, docRef: string }} meta
 */
const signerFor = async (user, wanted, meta) => {
	if (!signingService.wantsSign(wanted)) return null;
	if (!hasPermission(user, 'signing', 'sign')) {
		throw httpError(403, 'Cần quyền "Ký bằng chứng thư bệnh viện" để xuất giấy có chữ ký số.');
	}
	return signingService.certificateSigner({ ...meta, actorId: user.id });
};

// Tên file trong gói: <số giấy>-<họ tên không dấu>.pdf
const fileNameOf = (c) =>
	`${c.cert_no}-${String(c.full_name || '')
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/đ/g, 'd')
		.replace(/Đ/g, 'D')
		.replace(/[^A-Za-z0-9]+/g, '-')
		.replace(/^-|-$/g, '')
		.slice(0, 60)}.pdf`;

/**
 * @param {import('express').Response} res
 * @param {import('./phuLuc2Pdf').PhuLuc2Data} cert
 * @param {{ signer?: ((pdf: Buffer, ref?: string) => Promise<Buffer>) | null,
 *   keep?: ((cert: any, pdf: Buffer) => Promise<void>) | null }} [opts]  keep: lưu bản đã ký
 */
const sendPdf = async (res, cert, { signer = null, keep = null } = {}) => {
	let pdf = await renderPhuLuc2(cert);
	if (signer) {
		pdf = await signer(pdf, cert.cert_no);
		if (keep) await keep(cert, pdf);
	}
	res.setHeader('Content-Type', 'application/pdf');
	res.setHeader(
		'Content-Disposition',
		`attachment; filename*=UTF-8''${encodeURIComponent(fileNameOf(cert))}`,
	);
	if (signer) res.setHeader('X-Certificate-Signed', '1');
	res.end(pdf);
};

/**
 * Sinh (và ký) giấy đầu tiên TRƯỚC khi gửi header để lỗi còn trả được JSON; sau đó lỗi chỉ có
 * thể cắt kết nối.
 * @param {import('express').Response} res
 * @param {import('./phuLuc2Pdf').PhuLuc2Data[]} certs
 * @param {string} zipName
 * @param {{ signer?: ((pdf: Buffer, ref?: string) => Promise<Buffer>) | null,
 *   keep?: ((cert: any, pdf: Buffer) => Promise<void>) | null }} [opts]  keep: lưu bản đã ký
 */
const streamZip = async (res, certs, zipName, { signer = null, keep = null } = {}) => {
	if (!certs.length) throw httpError(400, 'Không có giấy chứng nhận nào để in.');
	const byNo = new Map(certs.map((c) => [c.cert_no, c]));
	const finish = signer
		? async (b, ref) => {
				const signed = await signer(b, ref);
				if (keep) await keep(byNo.get(ref), signed);
				return signed;
			}
		: async (b) => b;
	const first = await finish(await renderPhuLuc2(certs[0]), certs[0].cert_no);
	res.setHeader('Content-Type', 'application/zip');
	res.setHeader(
		'Content-Disposition',
		`attachment; filename*=UTF-8''${encodeURIComponent(zipName)}`,
	);
	res.setHeader('X-Certificate-Count', String(certs.length));
	if (signer) res.setHeader('X-Certificate-Signed', '1');
	const zip = new ZipStoreWriter(res);
	try {
		await zip.add(fileNameOf(certs[0]), first);
		const step = signer ? SIGN_BATCH : 1;
		for (let i = 1; i < certs.length; i += step) {
			const batch = certs.slice(i, i + step);
			const pdfs = [];
			for (const c of batch) pdfs.push(await renderPhuLuc2(c));
			const done = await Promise.all(pdfs.map((b, k) => finish(b, batch[k].cert_no)));
			for (const [k, file] of done.entries()) await zip.add(fileNameOf(batch[k]), file);
		}
		await zip.finish();
	} catch (err) {
		res.destroy(err);
	}
};

module.exports = { signerFor, sendPdf, streamZip, fileNameOf };
