const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const logger = require('../config/logger');

const HEX_32 = /^[0-9a-fA-F]{64}$/;

// null = chưa có file (đọc thẳng, không existsSync trước rồi mới đọc — tránh race)
const readIfExists = (file) => {
	try {
		return fs.readFileSync(file, 'utf8');
	} catch (err) {
		if (err.code !== 'ENOENT') throw err;
		return null;
	}
};

/**
 * Khóa AES 32 byte: biến môi trường `envName` (64 ký tự hex) nếu có; không thì file `keyFile()`,
 * tự sinh ở lần chạy đầu (ghi log `createdMessage(file)`). Dùng chung cho secretBox / fileCrypto.
 * @param {{ envName: string, keyFile: () => string, createdMessage: (file: string) => string }} opts
 * @returns {Buffer}
 */
const loadHexKey = ({ envName, keyFile, createdMessage }) => {
	const fromEnv = process.env[envName];
	if (fromEnv) {
		if (!HEX_32.test(fromEnv)) throw new Error(`${envName} phải là 64 ký tự hex (32 byte)`);
		return Buffer.from(fromEnv, 'hex');
	}
	const file = keyFile();
	let content = readIfExists(file);
	if (content === null) {
		fs.mkdirSync(path.dirname(file), { recursive: true });
		try {
			// 'wx' = chỉ tạo nếu chưa có (không kiểm tra trước rồi mới ghi — tránh race) — 2 tiến
			// trình khởi động cùng lúc không ghi đè nhau
			fs.writeFileSync(file, crypto.randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
			logger.info(createdMessage(file));
		} catch (err) {
			if (err.code !== 'EEXIST') throw err;
		}
		content = fs.readFileSync(file, 'utf8');
	}
	const hex = content.trim();
	if (!HEX_32.test(hex)) throw new Error(`File khóa ${file} không hợp lệ`);
	return Buffer.from(hex, 'hex');
};

module.exports = { loadHexKey };
