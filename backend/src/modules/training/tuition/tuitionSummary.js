// Tổng hợp học phí của 1 lượt ghi danh — tính toán thuần, không đụng DB (tách khỏi tuitionService).
const num = (v) => (v === null || v === undefined || v === '' ? 0 : Number(v));
/** Số tiền hiển thị: 1.500.000 đ */
const money = (n) => `${Number(n).toLocaleString('vi-VN')} đ`;
/** Chuỗi đã trim cắt còn tối đa n ký tự; rỗng ⇒ null (ghi cột NVARCHAR có giới hạn). */
const clip = (v, n) => {
	const s = String(v ?? '').trim();
	return s ? s.slice(0, n) : null;
};

/** Nội dung chuyển khoản của 1 lượt ghi danh — ASCII, ngắn, đối chiếu sao kê được. */
const transferContent = (enrollmentId) => `HP ${enrollmentId}`;

/**
 * Tổng hợp 1 lượt ghi danh: số phải nộp, đã nộp, đang chờ, còn lại, trạng thái.
 * state: no_fee (chương trình không thu) | exempt (miễn toàn bộ) | paid | partial | unpaid.
 * @param {{ base_amount?: any, discount_amount?: any, tuition_fee?: any, has_fee_row?: any }} row
 * @param {{ amount: any, status: string }[]} payments
 */
const summarize = (row, payments) => {
	const snap = row.has_fee_row === true || row.has_fee_row === 1 || row.has_fee_row === '1';
	const base = snap ? num(row.base_amount) : num(row.tuition_fee);
	const discount = snap ? num(row.discount_amount) : 0;
	const due = Math.max(base - discount, 0);
	const sum = (st) =>
		payments.filter((p) => p.status === st).reduce((t, p) => t + num(p.amount), 0);
	const paid = sum('confirmed');
	const pending = sum('pending');
	const remaining = Math.max(due - paid, 0);
	let state;
	if (base === 0 && paid === 0) state = 'no_fee';
	else if (due === 0 && paid === 0) state = 'exempt';
	else if (paid >= due) state = 'paid';
	else if (paid > 0) state = 'partial';
	else state = 'unpaid';
	return {
		base,
		discount,
		due,
		paid,
		pending,
		remaining,
		overpaid: Math.max(paid - due, 0),
		state,
	};
};

module.exports = { num, money, clip, transferContent, summarize };
