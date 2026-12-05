const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const logger = require('../config/logger');
const { UPLOADS_ROOT } = require('./uploadPaths');

// Mã hóa file giấy tờ cá nhân lưu trên đĩa (ảnh / bản chụp CCCD, bằng cấp, chứng chỉ hành nghề,
// quyết định cử đi học, tờ trình...) bằng AES-256-GCM — lộ riêng thư mục uploads hay bản sao lưu
// của nó không đủ để đọc giấy tờ (Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15: biện pháp bảo vệ dữ
// liệu cá nhân, nhất là số định danh).
//
// File nào được mã hóa: training_files thuộc ENCRYPTED_ENTITIES — hồ sơ đăng ký khóa học
// ('course_registration') và giấy tờ trong hồ sơ học viên ('trainee_document') — lúc lưu
// (trainingFileService.saveUploadedFile). File cũ chưa mã hóa vẫn đọc bình thường; chuyển hết 1
// lần bằng scripts/encrypt-uploads.js.
//
// Đọc lại:
//   - trình duyệt mở link /uploads/... (đã ký, có hạn) ⇒ encryptedUploads.serveEncryptedUpload
//     giải mã rồi trả nội dung gốc, link và giao diện không đổi;
//   - máy chủ tự đọc (tự kiểm tra loại file — docCheckAnalyzer) ⇒ readFile() ở đây.
//
// Khóa: FILES_ENC_KEY (64 ký tự hex) nếu có; không thì <SECRETS_DIR>/files.key (mặc định
// ./secrets — Docker: volume server_secrets), tự sinh ở lần chạy đầu. Khóa RIÊNG với secretBox
// (totp.key). MẤT KHÓA = MẤT MỌI FILE ĐÃ MÃ HÓA ⇒ sao lưu volume server_secrets cùng uploads
// (nhưng cất ở nơi khác bản sao lưu uploads — để chung thì mã hóa mất tác dụng).
//
// Định dạng: MAGIC (8 byte) | iv (12) | tag (16) | bản mã. AAD = MAGIC + tên file (phần
// uniqueFilename ngẫu nhiên): đổi chỗ 2 file trên đĩa thì giải mã báo lỗi. Tên file giữ nguyên
// khi chuyển thư mục (gộp học viên...) nên vẫn đọc được.
//
// UPLOAD_ENCRYPTION=false: tắt mã hóa file MỚI (vẫn đọc được file đã mã hóa).

const MAGIC = Buffer.from('RMSENC1\n', 'latin1');
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + IV_LEN + TAG_LEN;
const ENCRYPTED_ENTITIES = new Set(['course_registration', 'trainee_document']);
// Đường dẫn /uploads của các loại trên (saveUploadedFile: /uploads/training/<entity>/<id>/<file>)
const ENCRYPTED_PREFIXES = [...ENCRYPTED_ENTITIES].map((e) => `/training/${e}/`);

let _key = null;
const keyFile = () => path.resolve(process.env.SECRETS_DIR || 'secrets', 'files.key');

const loadKey = () => {
	if (_key) return _key;
	const fromEnv = process.env.FILES_ENC_KEY;
	if (fromEnv) {
		if (!/^[0-9a-fA-F]{64}$/.test(fromEnv))
			throw new Error('FILES_ENC_KEY phải là 64 ký tự hex (32 byte)');
		_key = Buffer.from(fromEnv, 'hex');
		return _key;
	}
	const file = keyFile();
	fs.mkdirSync(path.dirname(file), { recursive: true });
	try {
		// 'wx' = chỉ tạo nếu chưa có (không kiểm tra trước rồi mới ghi — tránh race) — 2 tiến trình
		// khởi động cùng lúc không ghi đè nhau
		fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
		logger.info(
			`🔑 Đã sinh khóa mã hóa file giấy tờ tại ${file} — nhớ sao lưu (mất khóa = mất file).`,
		);
	} catch (err) {
		if (err.code !== 'EEXIST') throw err;
	}
	const hex = fs.readFileSync(file, 'utf8').trim();
	if (!/^[0-9a-fA-F]{64}$/.test(hex)) throw new Error(`File khóa ${file} không hợp lệ`);
	_key = Buffer.from(hex, 'hex');
	return _key;
};

const enabled = () => process.env.UPLOAD_ENCRYPTION !== 'false';

const aadFor = (name) => Buffer.concat([MAGIC, Buffer.from(path.basename(String(name)), 'utf8')]);

/** @param {Buffer} buf */
const isEncrypted = (buf) =>
	Buffer.isBuffer(buf) && buf.length >= HEADER_LEN && buf.subarray(0, MAGIC.length).equals(MAGIC);

/**
 * @param {Buffer} plain
 * @param {string} name tên file (chỉ lấy phần cuối) — gắn vào AAD
 */
const encryptBuffer = (plain, name) => {
	const iv = crypto.randomBytes(IV_LEN);
	const cipher = crypto.createCipheriv('aes-256-gcm', loadKey(), iv, { authTagLength: TAG_LEN });
	cipher.setAAD(aadFor(name));
	const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
	return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), ct]);
};

/**
 * Bản mã ⇒ nội dung gốc; buffer chưa mã hóa trả nguyên. Sai khóa / file bị sửa / đổi tên ⇒ lỗi.
 * @param {Buffer} buf
 * @param {string} name
 */
const decryptBuffer = (buf, name) => {
	if (!isEncrypted(buf)) return buf;
	const iv = buf.subarray(MAGIC.length, MAGIC.length + IV_LEN);
	const tag = buf.subarray(MAGIC.length + IV_LEN, HEADER_LEN);
	const decipher = crypto.createDecipheriv('aes-256-gcm', loadKey(), iv, {
		authTagLength: TAG_LEN,
	});
	decipher.setAAD(aadFor(name));
	decipher.setAuthTag(tag);
	return Buffer.concat([decipher.update(buf.subarray(HEADER_LEN)), decipher.final()]);
};

/**
 * Mã hóa file tại chỗ (ghi file tạm rồi đổi tên — hỏng giữa chừng không mất file gốc).
 * Đã mã hóa / tắt UPLOAD_ENCRYPTION ⇒ không làm gì.
 * @param {string} absPath
 * @param {{ force?: boolean }} [opts] force: bỏ qua UPLOAD_ENCRYPTION (script chuyển đổi)
 * @returns {Promise<boolean>} true = vừa mã hóa
 */
const encryptFile = async (absPath, { force = false } = {}) => {
	if (!force && !enabled()) return false;
	// Chỉ file trong thư mục uploads (multer / script chuyển đổi đều ghi ở đó)
	const target = path.resolve(absPath);
	if (!target.startsWith(UPLOADS_ROOT + path.sep))
		throw new Error(`encryptFile: ${absPath} nằm ngoài thư mục uploads`);
	const buf = await fs.promises.readFile(target);
	if (isEncrypted(buf)) return false;
	const tmp = `${target}.enc-${process.pid}-${Date.now()}`;
	try {
		await fs.promises.writeFile(tmp, encryptBuffer(buf, target), { mode: 0o600 });
		await fs.promises.rename(tmp, target);
	} catch (err) {
		await fs.promises.unlink(tmp).catch(() => {});
		throw err;
	}
	return true;
};

/**
 * Đọc file — tự giải mã nếu là file đã mã hóa.
 * @param {string} absPath
 */
const readFile = async (absPath) => decryptBuffer(await fs.promises.readFile(absPath), absPath);

/** Đường dẫn /uploads (đã bỏ tiền tố /uploads) có thuộc loại được mã hóa không */
const isEncryptedPath = (relPath) => ENCRYPTED_PREFIXES.some((p) => String(relPath).startsWith(p));

/** Chỉ dùng trong test */
const reset = () => {
	_key = null;
};

module.exports = {
	ENCRYPTED_ENTITIES,
	isEncrypted,
	isEncryptedPath,
	encryptBuffer,
	decryptBuffer,
	encryptFile,
	readFile,
	enabled,
	reset,
};
