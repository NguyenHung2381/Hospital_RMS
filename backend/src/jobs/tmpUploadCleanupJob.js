const fsp = require('fs/promises');
const path = require('path');
const { UPLOADS_ROOT } = require('../utils/uploadPaths');
const logger = require('../config/logger');

// Dọn file tạm của upload công khai (uploads/_tmp/public — middlewares/uploadPublic.js,
// uploadRegistration.js). Bình thường request tự xóa hoặc chuyển file đi khi trả
// response; chỉ khi tiến trình chết giữa chừng (OOM, kill, restart) file mới bị bỏ
// lại — trước đây không có gì thu hồi, ổ đĩa đầy dần.
//
// Chỉ xóa FILE thường (không theo symlink, không đụng thư mục con) cũ hơn MAX_AGE —
// đủ xa mọi request đang chạy (upload lớn nhất vài phút), không xóa nhầm file đang ghi.

const TMP_DIR = path.join(UPLOADS_ROOT, '_tmp', 'public');
const MAX_AGE_MS = 6 * 60 * 60 * 1000;

const run = async ({ dir = TMP_DIR, maxAgeMs = MAX_AGE_MS, now = Date.now() } = {}) => {
	let names;
	try {
		names = await fsp.readdir(dir);
	} catch (err) {
		if (err.code === 'ENOENT') return { deleted: 0 };
		throw err;
	}
	let deleted = 0;
	for (const name of names) {
		const file = path.join(dir, name);
		try {
			const st = await fsp.lstat(file);
			if (!st.isFile() || now - st.mtimeMs < maxAgeMs) continue;
			await fsp.unlink(file);
			deleted++;
		} catch (err) {
			// File vừa được request chuyển/xóa (ENOENT) — bỏ qua; lỗi khác ghi log, dọn tiếp
			if (err.code !== 'ENOENT') logger.warn(`[job:tmp_upload_cleanup] ${name}: ${err.message}`);
		}
	}
	if (deleted) logger.info(`[job:tmp_upload_cleanup] Đã xóa ${deleted} file tạm bị bỏ lại.`);
	return { deleted };
};

module.exports = { run, TMP_DIR, MAX_AGE_MS };
