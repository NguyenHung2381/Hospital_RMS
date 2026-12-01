// Ngân sách lần thử SAI theo đối tượng (CCCD, mã NV, mã hồ sơ, họ tên...) cho cổng công khai —
// bổ sung cho giới hạn theo IP ở route (attemptLimiter, khóa đã băm).
//
// Trước đây mỗi lượt tra đều bị trừ (attempts.hit TRƯỚC khi kiểm), nên ai biết mã NV / số CCCD
// của người khác cũng khóa được chính chủ 1 giờ chỉ bằng vài lượt gõ bừa. Nay:
//   - CHỈ lượt thất bại (không khớp) mới bị trừ — chính chủ nhập đúng không tiêu ngân sách;
//   - mỗi đối tượng có 2 bộ đếm: theo (đối tượng + IP) với ngưỡng `max`, và tổng (mọi IP) với
//     ngưỡng `max × GLOBAL_FACTOR`. Kẻ dò từ 1 IP không làm cạn ngân sách của chính chủ ở IP
//     khác; dò phân tán qua nhiều IP vẫn bị chặn ở bộ đếm tổng.
// Kiểm (peek, chỉ đọc) trước khi tra để lượt bị chặn không chạm CSDL.
const attempts = require('../../utils/attemptLimiter');
const { norm } = require('../../utils/vietnameseText');
const { httpError } = require('../../utils/httpError');

const HOUR = 60 * 60;
const GLOBAL_FACTOR = 5;

/**
 * @param {string} ns tên bộ đếm
 * @param {number} max số lần sai / cửa sổ cho mỗi (đối tượng + IP)
 * @param {number} [windowSec]
 */
const failureBudget = (ns, max, windowSec = HOUR) => {
	const globalMax = max * GLOBAL_FACTOR;
	return {
		/** true nếu còn được thử */
		allowed: async (key, ip) =>
			(await attempts.peek(ns, attempts.scopedKey(key, ip), max)) &&
			(await attempts.peek(`${ns}:all`, key, globalMax)),
		/** ghi 1 lần thử sai */
		fail: async (key, ip) => {
			await attempts.hit(ns, attempts.scopedKey(key, ip), max, windowSec);
			await attempts.hit(`${ns}:all`, key, globalMax, windowSec);
		},
	};
};

// Lượt "không khớp": service báo 404 (không tìm thấy / sai yếu tố thứ hai)
const isMiss = (err) => err?.statusCode === 404;

/**
 * Chạy `run` dưới các ngân sách: còn ngân sách thì chạy, lỗi 404 (không khớp) thì trừ ở MỌI
 * ngân sách. `checks`: [{ budget, key, message }]. Hết ngân sách ⇒ ném 429 kèm message.
 * `isFailure(result)`: kết quả trả về (không ném) cũng tính là sai (vd tra cứu ra rỗng).
 * @template T
 * @param {{ budget: ReturnType<typeof failureBudget>, key: string, message: string }[]} checks
 * @param {string} ip
 * @param {() => Promise<T>} run
 * @param {(result: T) => boolean} [isFailure]
 * @param {(err: any) => boolean} [missOf] lỗi nào là "không khớp" (mặc định: mọi 404) — chỗ có
 *   404 khác sau khi đã khớp (vd khóa học đã đóng) thì truyền điều kiện hẹp hơn
 * @returns {Promise<T>}
 */
const guarded = async (checks, ip, run, isFailure = () => false, missOf = isMiss) => {
	const live = checks.filter((c) => c.key);
	for (const c of live) {
		if (!(await c.budget.allowed(c.key, ip))) throw httpError(429, c.message);
	}
	const failAll = () => Promise.all(live.map((c) => c.budget.fail(c.key, ip)));
	let result;
	try {
		result = await run();
	} catch (err) {
		if (missOf(err)) await failAll();
		throw err;
	}
	if (isFailure(result)) await failAll();
	return result;
};

// Họ tên đã chuẩn hóa (bỏ dấu, hoa thường, gộp khoảng trắng) làm khóa bộ đếm
const nameKey = (fullName) => norm(String(fullName ?? '').trim()) || '';

// H054: dò mã NV của 1 họ tên đã biết bằng cách quét nhiều mã NV — mỗi mã có ngân sách riêng
// nên bộ đếm theo mã NV không chặn được. Thêm ngân sách lượt sai theo HỌ TÊN, dùng CHUNG cho mọi
// chỗ khớp cặp họ tên + mã NV (tra NV đăng ký khóa học / hội nghị, nháp, QR chung, tra vé).
const STAFF_NAME_MISS_MAX = 20;
const staffNameBudget = failureBudget('staff-name-miss', STAFF_NAME_MISS_MAX);
const STAFF_NAME_MESSAGE =
	'Họ tên này đã nhập sai mã nhân viên quá nhiều lần. Vui lòng thử lại sau 1 giờ.';
const staffNameCheck = (fullName) => ({
	budget: staffNameBudget,
	key: nameKey(fullName),
	message: STAFF_NAME_MESSAGE,
});

module.exports = {
	failureBudget,
	guarded,
	nameKey,
	staffNameCheck,
	staffNameBudget,
	GLOBAL_FACTOR,
	isMiss,
	STAFF_NAME_MISS_MAX,
	HOUR,
};
