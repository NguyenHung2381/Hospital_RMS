/**
 * vnDate.js — ngày theo giờ Việt Nam (UTC+7), đúng bất kể múi giờ của server
 * (dịch sang giờ VN rồi đọc bằng getter UTC).
 */
const { vnWall, vnDateKey } = require('./dbTime');

const pad2 = (n) => String(n).padStart(2, '0');

// Hôm nay theo giờ VN, dạng Date ở 00:00 UTC — so sánh với cột DATE của SQL.
const todayVN = () => {
	const vn = vnWall();
	return new Date(Date.UTC(vn.getUTCFullYear(), vn.getUTCMonth(), vn.getUTCDate()));
};

// Hôm nay theo giờ VN dạng 'YYYY-MM-DD'.
const todayKeyVN = () => todayVN().toISOString().slice(0, 10);

// 'YYYY-MM-DD' theo giờ VN: Date (cột date = 00:00 UTC, cột thời gian = thời điểm thật) đổi
// sang ngày VN — 00:00 UTC là 07:00 VN cùng ngày nên đúng cho cả hai; chuỗi lấy 10 ký tự đầu;
// rỗng / Date hỏng ⇒ null.
const dateKey = (v) => {
	if (v === null || v === undefined || v === '') return null;
	if (v instanceof Date) return isNaN(v.getTime()) ? null : vnDateKey(v);
	return String(v).slice(0, 10);
};

const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;

// Date | chuỗi ngày → 'dd/mm/yyyy' theo cùng quy ước với dateKey (chuỗi 'YYYY-MM-DD…' lấy nguyên
// chữ số, Date đổi sang ngày VN); rỗng/không hợp lệ → ''. (Tên cũ: trước bản 4 Date đọc theo UTC.)
const fmtDateUTC = (d) => {
	if (!d) return '';
	if (typeof d === 'string' && ISO_DAY.test(d))
		return `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
	const t = (d instanceof Date ? d : new Date(d)).getTime();
	if (isNaN(t)) return '';
	const dt = vnWall(t);
	return `${pad2(dt.getUTCDate())}/${pad2(dt.getUTCMonth() + 1)}/${dt.getUTCFullYear()}`;
};

// Date | chuỗi ngày → 'dd/mm/yyyy' theo giờ VN; rỗng/không hợp lệ → ''.
const fmtDateVN = (d) => {
	if (!d) return '';
	const t = (d instanceof Date ? d : new Date(d)).getTime();
	return isNaN(t) ? '' : fmtDateUTC(new Date(t));
};

module.exports = { todayVN, todayKeyVN, dateKey, fmtDateVN, fmtDateUTC };
