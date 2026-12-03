// Kiểm tra trước 1 file hồ sơ ngay lúc người đăng ký CHỌN file trên form (cổng công khai), để họ
// biết mình nộp nhầm trước khi gửi. Không lưu gì: file nằm ở thư mục tạm (cleanupTmp xóa khi trả
// response), không xếp hàng, không ghi CSDL — sau khi gửi đơn, hàng đợi docCheckService vẫn kiểm
// lại như cũ (có thêm chữ ký) cho người duyệt.
//
// Chỉ đoán loại giấy tờ (không kiểm chữ ký) và chỉ báo lỗi RÕ, người nộp tự sửa được: nộp nhầm
// loại, trang trắng, ảnh quá nhỏ, thiếu mặt CCCD, số CCCD trong QR khác số đã khai. Cảnh báo dễ sai
// do OCR (không thấy họ tên...) chỉ người duyệt thấy. Không bao giờ chặn việc gửi.
//
// OCR nặng mà endpoint mở cho người chưa xác thực ⇒ giới hạn số lượt chạy CÙNG LÚC trên toàn hệ
// thống (mọi worker cluster) bằng khóa advisory của PostgreSQL: hết chỗ thì chờ ngắn (WAIT_MS) rồi
// trả 'busy' (route còn giới hạn theo IP).
const { getPool, sql } = require('../../../../config/db');
const logger = require('../../../../config/logger');
const { labelOf } = require('../registrationFileKinds');
const { CHECKABLE_KINDS } = require('./docCheckRules');
const runner = require('./docCheckRunner');
const service = require('./docCheckService');

/** Số lượt kiểm trước chạy cùng lúc tối đa trên toàn hệ thống. */
const SLOTS = 2;
/** Người dùng đang chờ trên form — quá thời gian thì thôi (sau khi gửi vẫn được kiểm). */
const TIMEOUT_MS = 30_000;

// Lời nhắn cho người nộp (ngôi thứ hai, nói cách sửa) — cảnh báo không có ở đây thì không hiện
const APPLICANT_MESSAGES = {
	blank: 'File có vẻ là trang trắng.',
	low_resolution: 'Ảnh khá nhỏ, chữ có thể khó đọc — nên chụp hoặc quét lại rõ hơn.',
	id_mismatch: 'Số CCCD trong mã QR của thẻ khác số CCCD bạn đã khai.',
	cccd_missing_front: 'Có thể thiếu mặt trước của thẻ — nộp cả 2 mặt trong 1 file.',
	cccd_missing_back: 'Có thể thiếu mặt sau của thẻ — nộp cả 2 mặt trong 1 file.',
};

/**
 * @typedef {{
 *   status: 'done' | 'busy' | 'skipped' | 'disabled' | 'error',
 *   level?: 'ok' | 'warn' | 'info',
 *   verdict?: 'ok' | 'mismatch' | 'unclear' | null,
 *   detected_label?: string | null,
 *   message?: string,
 *   warnings?: Array<{ code: string, message: string }>,
 * }} PrecheckResult
 *   done = đã đọc file; busy = hệ thống đang bận; skipped = loại không kiểm / file không kiểm được
 *   (quá lớn, máy chủ thiếu OCR); disabled = admin tắt tự kiểm tra; error = lỗi / quá thời gian
 */

/**
 * Kết quả phân tích ⇒ dạng gửi người nộp. Không trả chữ đọc được, điểm số hay tín hiệu nội bộ.
 * @param {string} kind
 * @param {Awaited<ReturnType<typeof runner.run>>} res
 * @returns {PrecheckResult}
 */
const presentForApplicant = (kind, res) => {
	if (res?.status !== 'done') return { status: 'skipped' };
	const warnings = (res.warnings ?? [])
		.filter((c) => APPLICANT_MESSAGES[c])
		.map((c) => ({ code: c, message: APPLICANT_MESSAGES[c] }));
	const label = labelOf(kind);
	const detected = res.verdict === 'mismatch' ? (res.detected_kind ?? null) : null;
	/** @type {'ok' | 'warn' | 'info'} */
	let level = 'info';
	let message;
	if (res.verdict === 'mismatch') {
		level = 'warn';
		message = detected
			? `File này có vẻ là “${labelOf(detected)}”, không phải “${label}”.`
			: `Không thấy nội dung của “${label}” trong file này.`;
	} else if (res.verdict === 'ok') {
		level = warnings.length ? 'warn' : 'ok';
		message = `Đúng loại giấy tờ: ${label}.`;
	} else {
		if (warnings.length) level = 'warn';
		message = 'Máy chưa đọc được nội dung file này.';
	}
	return {
		status: 'done',
		level,
		verdict: res.verdict ?? null,
		detected_label: detected ? labelOf(detected) : null,
		message,
		warnings,
	};
};

/** Hết chỗ thì chờ tối đa bấy lâu (người dùng thường chọn liền 4 file — file sau chờ file trước). */
const WAIT_MS = 10_000;
const RETRY_MS = 400;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * 1 lượt thử giữ chỗ chạy (khóa advisory theo transaction) rồi chạy `fn`.
 * @template T
 * @param {() => Promise<T>} fn
 * @returns {Promise<{ ran: true, value: T } | { ran: false }>}
 */
const tryOnce = async (fn) => {
	const pool = await getPool();
	const tx = new sql.Transaction(pool);
	await tx.begin();
	try {
		for (let i = 0; i < SLOTS; i++) {
			const r = await tx
				.request()
				.input('k', sql.NVarChar(64), `doc_precheck:${i}`)
				.query('SELECT pg_try_advisory_xact_lock(hashtextextended(@k, 0)) AS ok');
			if (r.recordset[0]?.ok === true) return { ran: true, value: await fn() };
		}
		return { ran: false };
	} finally {
		// Kết thúc transaction = trả chỗ (không ghi gì nên rollback)
		await tx.rollback().catch(() => {});
	}
};

/**
 * Giữ 1 chỗ chạy trong lúc chạy `fn`; hết chỗ thì thử lại tới `waitMs` (giữa các lượt không giữ
 * kết nối CSDL). Vẫn hết chỗ ⇒ null.
 * @template T
 * @param {() => Promise<T>} fn
 * @param {number} [waitMs]
 * @returns {Promise<T | null>}
 */
const withSlot = async (fn, waitMs = WAIT_MS) => {
	const until = Date.now() + waitMs;
	for (;;) {
		const r = await tryOnce(fn);
		if (r.ran) return r.value;
		if (Date.now() + RETRY_MS > until) return null;
		await sleep(RETRY_MS);
	}
};

/**
 * Kiểm trước 1 file vừa chọn.
 * @param {{ filePath: string, mime?: string | null, kind: string, nationalId?: string | null,
 *   waitMs?: number }} input waitMs: chờ chỗ chạy tối đa (test đặt 0)
 * @returns {Promise<PrecheckResult>}
 */
const precheck = async ({ filePath, mime = null, kind, nationalId = null, waitMs = WAIT_MS }) => {
	if (!CHECKABLE_KINDS.includes(kind)) return { status: 'skipped' };
	if (!(await service.isEnabled())) return { status: 'disabled' };
	try {
		const res = await withSlot(
			() =>
				runner.run(
					{
						filePath,
						mime,
						kind,
						source: 'registration',
						identity: { national_id: nationalId },
						signature: false,
					},
					{ timeoutMs: TIMEOUT_MS },
				),
			waitMs,
		);
		if (res === null) return { status: 'busy' };
		return presentForApplicant(kind, res);
	} catch (err) {
		logger.warn(`[doc_precheck] ${kind}: ${err instanceof Error ? err.message : err}`);
		return { status: 'error' };
	}
};

module.exports = { precheck, presentForApplicant, SLOTS };
