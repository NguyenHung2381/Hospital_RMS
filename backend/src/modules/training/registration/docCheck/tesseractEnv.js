// Tesseract chỉ nhận các biến môi trường cần để chạy (tìm binary/thư viện, dữ liệu ngôn ngữ,
// locale, thư mục tạm) — KHÔNG truyền cả process.env (JWT_SECRET, mật khẩu DB, khóa API...)
// sang tiến trình con (rà bảo mật H119). Thiếu biến nào làm tesseract chạy sai ⇒ thêm tên vào đây.
const TESSERACT_ENV_KEYS = [
	'PATH',
	'Path',
	'LD_LIBRARY_PATH',
	'TESSDATA_PREFIX',
	'LANG',
	'LC_ALL',
	'LC_CTYPE',
	'HOME',
	'TMPDIR',
	'TMP',
	'TEMP',
	'SystemRoot',
	'SYSTEMROOT',
	'windir',
];
/**
 * @param {NodeJS.ProcessEnv} [source]
 * @returns {NodeJS.ProcessEnv}
 */
const tesseractEnv = (source = process.env) => {
	/** @type {NodeJS.ProcessEnv} */
	const env = {};
	for (const key of TESSERACT_ENV_KEYS) if (source[key] !== undefined) env[key] = source[key];
	env.OMP_THREAD_LIMIT = '1';
	return env;
};

module.exports = { tesseractEnv, TESSERACT_ENV_KEYS };
