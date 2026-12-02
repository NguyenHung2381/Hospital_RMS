/**
 * vnDate.js — ngày theo giờ Việt Nam (UTC+7), đúng bất kể múi giờ của server
 * (dịch sang giờ VN rồi đọc bằng getter UTC).
 */
const VN_OFFSET_MS = 7 * 60 * 60 * 1000;

const pad2 = (n) => String(n).padStart(2, '0');

// Hôm nay theo giờ VN, dạng Date ở 00:00 UTC — so sánh với cột DATE của SQL.
const todayVN = () => {
	const vn = new Date(Date.now() + VN_OFFSET_MS);
	return new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate()));
};

// Hôm nay theo giờ VN dạng 'YYYY-MM-DD'.
const todayKeyVN = () => todayVN().toISOString().slice(0, 10);

// 'YYYY-MM-DD' của cột DATE / giờ VN lưu không múi giờ: Date đọc theo UTC (driver trả Date
// "gắn nhãn UTC"), chuỗi lấy 10 ký tự đầu; rỗng / Date hỏng ⇒ null.
const dateKey = (v) => {
	if (v === null || v === undefined || v === '') return null;
	if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10);
	return String(v).slice(0, 10);
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;

// Date | chuỗi ngày → 'dd/mm/yyyy' theo cùng quy ước với dateKey (chuỗi 'YYYY-MM-DD…' lấy nguyên
// chữ số, Date đọc bằng getter UTC); rỗng/không hợp lệ → ''.
const fmtDateUTC = (d) => {
	if (!d) return '';
	if (typeof d === 'string' && ISO_DAY.test(d))
		return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
	const dt = d instanceof Date ? d : new Date(d);
	if (isNaN(dt.getTime())) return '';
	return `${pad2(dt.getUTCDate())}/${pad2(dt.getUTCMonth() + 1)}/${dt.getUTCFullYear()}`;
};

// Date | chuỗi ngày → 'dd/mm/yyyy' theo giờ VN; rỗng/không hợp lệ → ''.
const fmtDateVN = (d) => {
	if (!d) return '';
	const t = (d instanceof Date ? d : new Date(d)).getTime();
	return isNaN(t) ? '' : fmtDateUTC(new Date(t + VN_OFFSET_MS));
};

module.exports = { VN_OFFSET_MS, todayVN, todayKeyVN, dateKey, fmtDateVN, fmtDateUTC };
