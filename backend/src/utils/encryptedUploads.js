const fs = require('fs');
const path = require('path');
const logger = require('../config/logger');
const { UPLOADS_ROOT } = require('./uploadPaths');
const fileCrypto = require('./fileCrypto');

// Gắn giữa verifyUploadSignature và express.static('/uploads'): file giấy tờ đã mã hóa
// (fileCrypto.js) được giải mã rồi trả nội dung gốc — link /uploads đã ký và giao diện không đổi.
// File không thuộc loại mã hóa, hoặc chưa mã hóa (file cũ) ⇒ next() cho express.static phục vụ
// như trước. Giấy tờ chỉ vài MB nên giải mã cả file trong bộ nhớ, không hỗ trợ Range.

/**
 * @param {(res: import('express').Response, filePath: string) => void} setHeaders cùng hàm
 *   express.static dùng (Content-Disposition, CSP sandbox theo đuôi file)
 * @returns {import('express').RequestHandler}
 */
const serveEncryptedUpload = (setHeaders) => async (req, res, next) => {
	if (req.method !== 'GET' && req.method !== 'HEAD') return next();
	let rel;
	try {
		rel = decodeURIComponent(req.path);
	} catch {
		return next();
	}
	if (!fileCrypto.isEncryptedPath(rel)) return next();
	const abs = path.resolve(UPLOADS_ROOT, `.${rel}`);
	if (!abs.startsWith(UPLOADS_ROOT + path.sep) || path.basename(abs).startsWith('.')) return next();
	let buf;
	try {
		buf = await fs.promises.readFile(abs);
	} catch {
		return next(); // không có file / là thư mục ⇒ để express.static trả 404 như cũ
	}
	if (!fileCrypto.isEncrypted(buf)) return next();
	let plain;
	try {
		plain = fileCrypto.decryptBuffer(buf, abs);
	} catch (err) {
		logger.error(
			`[uploads] Không giải mã được ${rel}: ${err instanceof Error ? err.message : err}`,
		);
		return res
			.status(500)
			.json({ success: false, message: 'Không đọc được file — vui lòng báo quản trị hệ thống' });
	}
	res.type(path.extname(abs) || 'application/octet-stream');
	setHeaders(res, abs);
	res.setHeader('Content-Length', String(plain.length));
	if (req.method === 'HEAD') return res.end();
	return res.end(plain);
};

module.exports = { serveEncryptedUpload };
