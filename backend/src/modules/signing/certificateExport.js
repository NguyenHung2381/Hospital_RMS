/**
 * certificateExport.js — phần chung khi trả giấy chứng nhận (PDF) về trình duyệt, có thể kèm
 * chữ ký số bằng chứng thư bệnh viện:
 *  - signerFor: kiểm quyền signing:sign + lấy bộ ký TRƯỚC khi dựng giấy nào (thiếu quyền /
 *    thiếu cấu hình thì còn trả lỗi JSON);
 *  - logTemplateUse: 1 dòng "certificate/template" trong signing_logs với hash tệp PDF mẫu
 *    (đối chiếu nội dung được ký với mẫu người dùng tải lên — H071);
 *  - streamZip: ZIP mỗi người 1 file, ghi thẳng ra response (không giữ cả gói trong RAM).
 * Dùng cho giấy Phụ lục II (cme/phuLuc2Export) và giấy hội nghị theo mẫu PDF riêng
 * (seminars/seminarCertificateService).
 */
const crypto = require('crypto');
const { httpError } = require('../../utils/httpError');
const { ZipStoreWriter } = require('../../utils/zipStoreWriter');
const { hasPermission } = require('../../permissions/authz');
const logger = require('../../config/logger');
const signingService = require('./signingService');
const signingRepo = require('./signingRepository');

// Số giấy gửi ký số cùng lúc (mỗi giấy 1 request tới HSM)
const SIGN_BATCH = 4;

/** @typedef {{ docType: string, docRef: string, actorId: string }} SignMeta */
/** @typedef {((pdf: Buffer, ref?: string) => Promise<Buffer>) & { meta: SignMeta }} CertSigner */

/**
 * Hàm ký (pdf, ref) ⇒ pdf đã ký, hoặc null khi không yêu cầu ký. `ref` (vd số giấy) ghi vào
 * nhật ký ký số thay cho meta.docRef. Hàm ký mang theo `meta` để streamZip ghi hash mẫu.
 * @param {any} user  req.user
 * @param {unknown} wanted  true (JSON) / "true" / "1" (form multipart)
 * @param {{ docType: string, docRef: string }} meta
 * @returns {Promise<CertSigner | null>}
 */
const signerFor = async (user, wanted, meta) => {
	if (!signingService.wantsSign(wanted)) return null;
	if (!hasPermission(user, 'signing', 'sign')) {
		throw httpError(403, 'Cần quyền "Ký bằng chứng thư bệnh viện" để xuất giấy có chữ ký số.');
	}
	const full = { ...meta, actorId: user.id };
	const sign = await signingService.certificateSigner(full);
	return Object.assign((/** @type {Buffer} */ pdf, /** @type {string=} */ ref) => sign(pdf, ref), {
		meta: full,
	});
};

/**
 * Nhật ký ký số: 1 dòng "certificate/template" cho mỗi lượt xuất có ký — input_sha256 là hash
 * tệp PDF mẫu đang dùng. Ghi lỗi không chặn việc ký (như callLogged).
 * @param {SignMeta} meta
 * @param {Buffer} pdf
 * @param {string | null} [note]  ghi vào error_message (vd số giấy không có trong sổ)
 */
const logTemplateUse = (meta, pdf, note = null) =>
	signingRepo
		.insertLog({
			accountId: null,
			actorId: meta.actorId,
			docType: meta.docType,
			docRef: meta.docRef,
			endpoint: 'certificate/template',
			inputSha256: crypto.createHash('sha256').update(pdf).digest('hex'),
			outputSha256: null,
			certSerial: null,
			status: 'ok',
			errorCode: null,
			errorMessage: note,
			durationMs: 0,
		})
		.catch((err) =>
			logger.error(`[certificate] không ghi được hash mẫu vào signing_logs: ${err.message}`),
		);

/**
 * Ghi ZIP các giấy chứng nhận ra `res`. Sinh (và ký, nếu có `signer`) file đầu tiên TRƯỚC khi
 * gửi header để lỗi mẫu / dữ liệu / ký số còn trả được JSON; sau đó lỗi chỉ có thể cắt kết nối.
 * Dựng PDF tuần tự (tốn CPU), ký song song theo lô SIGN_BATCH (chờ mạng), ghi ZIP đúng thứ tự.
 * @template T
 * @param {import('express').Response} res
 * @param {T[]} items  ít nhất 1 phần tử (bên gọi tự báo lỗi danh sách rỗng)
 * @param {string} zipName
 * @param {{
 *   render: (item: T) => Promise<Buffer>,
 *   fileName: (item: T, index: number) => string,
 *   ref: (item: T) => string,
 *   signer?: CertSigner | null,
 *   keep?: ((item: T, pdf: Buffer) => Promise<void>) | null,
 *   template?: { pdf: Buffer, note?: string | null } | null,
 *   headers?: Record<string, string>,
 * }} opts  ref: mã ghi nhật ký ký số; keep: lưu bản đã ký; template: mẫu PDF — khi có ký số thì
 *   ghi hash vào signing_logs trước khi ký giấy đầu tiên; headers: header thêm của response
 */
const streamZip = async (res, items, zipName, opts) => {
	const { render, fileName, ref, signer = null, keep = null, template = null, headers = {} } = opts;
	if (!items.length) throw httpError(400, 'Không có giấy chứng nhận nào để xuất.');
	if (signer && template) await logTemplateUse(signer.meta, template.pdf, template.note);
	/** @type {(item: T, pdf: Buffer) => Promise<Buffer>} */
	const finish = signer
		? async (item, pdf) => {
				const signed = await signer(pdf, ref(item));
				if (keep) await keep(item, signed);
				return signed;
			}
		: async (_item, pdf) => pdf;
	const first = await finish(items[0], await render(items[0]));

	res.setHeader('Content-Type', 'application/zip');
	res.setHeader(
		'Content-Disposition',
		`attachment; filename*=UTF-8''${encodeURIComponent(zipName)}`,
	);
	res.setHeader('X-Certificate-Count', String(items.length));
	if (signer) res.setHeader('X-Certificate-Signed', '1');
	for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
	const zip = new ZipStoreWriter(res);
	try {
		await zip.add(fileName(items[0], 0), first);
		const step = signer ? SIGN_BATCH : 1;
		for (let i = 1; i < items.length; i += step) {
			const batch = items.slice(i, i + step);
			const pdfs = [];
			for (const it of batch) pdfs.push(await render(it));
			const done = await Promise.all(pdfs.map((b, k) => finish(batch[k], b)));
			for (const [k, file] of done.entries()) await zip.add(fileName(batch[k], i + k), file);
		}
		await zip.finish();
	} catch (err) {
		res.destroy(/** @type {Error} */ (err));
	}
};

module.exports = { SIGN_BATCH, signerFor, logTemplateUse, streamZip };
