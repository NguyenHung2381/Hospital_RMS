/**
 * certificatePrintController.js — in giấy chứng nhận khóa học theo mẫu Phụ lục II
 * (certificatePrintService + cme/phuLuc2Export). `sign` = ký số bằng chứng thư bệnh viện.
 */
const { asyncHandler } = require('../../../utils/asyncHandler');
const printService = require('./certificatePrintService');
const { signerFor, sendPdf, streamZip } = require('../../cme/phuLuc2Export');

// 1 giấy ⇒ PDF
const printOne = asyncHandler(async (req, res) => {
	const cert = await printService.certificateData(req.params.certId);
	const signer = await signerFor(req.user, req.body?.sign, {
		docType: 'course_certificate',
		docRef: req.params.certId,
	});
	await sendPdf(res, cert, {
		signer,
		keep: (c, pdf) => printService.keepSignedCopy(c, pdf, req.user.id),
	});
});

// Cả khóa (hoặc các giấy đang chọn) ⇒ ZIP, mỗi người 1 file
const printCourse = asyncHandler(async (req, res) => {
	const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
	const { certs, skipped } = await printService.courseCertificatesData(req.params.id, ids);
	const signer = await signerFor(req.user, req.body?.sign, {
		docType: 'course_certificate',
		docRef: req.params.id,
	});
	if (skipped.length) res.setHeader('X-Certificate-Skipped', String(skipped.length));
	await streamZip(res, certs, `giay-chung-nhan-${req.params.id}.zip`, {
		signer,
		keep: (c, pdf) => printService.keepSignedCopy(c, pdf, req.user.id),
	});
});

// Gói hồ sơ lưu trữ của khóa (TT 32 Điều 9 khoản 4) ⇒ ZIP: Excel mục lục + giấy chứng nhận
const exportDossier = asyncHandler(async (req, res) => {
	await require('./courseDossierService').streamDossier(res, req.params.id);
});

module.exports = { printOne, printCourse, exportDossier };
