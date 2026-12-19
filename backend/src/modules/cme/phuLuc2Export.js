/**
 * phuLuc2Export.js — trả giấy chứng nhận Phụ lục II về trình duyệt: 1 file PDF, hoặc ZIP mỗi
 * người 1 file (ghi thẳng ra response, không giữ cả gói trong RAM). Ký số bằng chứng thư bệnh
 * viện là tùy chọn, cần quyền signing:sign — phần ký + ZIP dùng chung với giấy hội nghị
 * (signing/certificateExport).
 */
const { httpError } = require('../../utils/httpError');
const certificateExport = require('../signing/certificateExport');
const { renderPhuLuc2 } = require('./phuLuc2Pdf');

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
 * ZIP mỗi người 1 file (signing/certificateExport.streamZip). Nhật ký ký số ghi số giấy.
 * @param {import('express').Response} res
 * @param {import('./phuLuc2Pdf').PhuLuc2Data[]} certs
 * @param {string} zipName
 * @param {{ signer?: import('../signing/certificateExport').CertSigner | null,
 *   keep?: ((cert: any, pdf: Buffer) => Promise<void>) | null }} [opts]  keep: lưu bản đã ký
 */
const streamZip = async (res, certs, zipName, { signer = null, keep = null } = {}) => {
	if (!certs.length) throw httpError(400, 'Không có giấy chứng nhận nào để in.');
	await certificateExport.streamZip(res, certs, zipName, {
		render: renderPhuLuc2,
		fileName: fileNameOf,
		ref: (c) => c.cert_no,
		signer,
		keep,
	});
};

// signerFor: hàm ký (pdf, ref) ⇒ pdf đã ký, hoặc null khi không yêu cầu ký
module.exports = { signerFor: certificateExport.signerFor, sendPdf, streamZip, fileNameOf };
