// Thông báo lỗi của TỪNG DÒNG khi nhập file (CME, hội nghị…) — các service tự bắt lỗi rồi trả
// lý do về giao diện, không qua errorHandler, nên phải tự lọc: lỗi PostgreSQL nguyên văn
// ('duplicate key value violates unique constraint "uq_…"', 'column "…" …') lộ tên ràng buộc,
// bảng, cột cho người nhập (H120). Lỗi CSDL ⇒ câu thân thiện theo loại; lỗi nghiệp vụ (httpError
// < 500 hoặc `new Error('…')` tự ném) ⇒ giữ nguyên; còn lại ⇒ câu chung. Bản gốc ghi log server.
const logger = require('../config/logger');
const {
	isDbError,
	dbErrorCode,
	isUniqueViolation,
	isForeignKeyViolation,
	isCheckViolation,
} = require('./dbErrors');
const { publicMessage } = require('./httpError');

const FALLBACK = 'Lỗi hệ thống khi lưu dòng này, vui lòng thử lại hoặc báo quản trị';

/**
 * @param {unknown} err
 * @param {string} [context] mô tả ngắn để ghi log (vd 'cme-import dòng 12')
 * @returns {string}
 */
const importErrorMessage = (err, context = 'import') => {
	const e = /** @type {any} */ (err);
	if (isDbError(e)) {
		logger.warn(`[${context}] lỗi CSDL [${dbErrorCode(e)}]: ${e.message}`);
		if (isUniqueViolation(e)) return 'Dữ liệu bị trùng với bản ghi đã có';
		if (isForeignKeyViolation(e))
			return 'Dữ liệu liên kết (khoa, nhân viên, danh mục…) không tồn tại';
		if (isCheckViolation(e)) return 'Có giá trị nằm ngoài điều kiện cho phép';
		const code = dbErrorCode(e) ?? '';
		if (code === '23502') return 'Thiếu thông tin bắt buộc';
		if (code === '22001') return 'Có giá trị quá dài';
		if (code.startsWith('22')) return 'Có giá trị sai định dạng';
		return FALLBACK;
	}
	const msg = publicMessage(err, FALLBACK);
	if (msg === FALLBACK) logger.warn(`[${context}] lỗi khi lưu: ${e?.message ?? e}`);
	return msg;
};

module.exports = { importErrorMessage };
