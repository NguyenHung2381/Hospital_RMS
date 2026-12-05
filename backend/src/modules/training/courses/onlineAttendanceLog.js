/**
 * onlineAttendanceLog.js — đọc nhật ký tham dự trực tuyến (báo cáo người tham gia Zoom / Google
 * Meet / Teams xuất ra Excel hoặc CSV) để điểm danh phần học trực tuyến của khóa "trực tiếp kết
 * hợp trực tuyến" (Thông tư 32/2023 Điều 4 khoản 1 điểm c; minh chứng tham dự — Điều 9).
 * Cột cần: Email; tùy chọn: Họ tên, Thời lượng (phút). Một người vào nhiều lần ⇒ cộng phút.
 */
const { readSheet } = require('../../../utils/excelImport');
const { norm } = require('../../../utils/vietnameseText');

/** @type {[string, (h: string) => boolean][]} */
const MATCHERS = [
	['email', (h) => /e-?mail|thu dien tu/.test(h)],
	[
		'name',
		(h) =>
			/^(ho (va )?ten|ten|name|full name|participant|nguoi tham gia|ten nguoi tham gia)/.test(h),
	],
	['minutes', (h) => /(thoi luong|duration|so phut|minutes|phut)/.test(h)],
];

/** "1:05:30" | "65" | "65 phút" | "1 giờ 5 phút" ⇒ số phút (null nếu không đọc được) */
const toMinutes = (v) => {
	const s = String(v ?? '')
		.trim()
		.toLowerCase();
	if (!s) return null;
	const hms = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(s);
	if (hms) {
		return hms[3] !== undefined
			? Number(hms[1]) * 60 + Number(hms[2]) + Number(hms[3]) / 60
			: Number(hms[1]) + Number(hms[2]) / 60;
	}
	const h = /(\d+(?:[.,]\d+)?)\s*(giờ|gio|h|hr|hour)/.exec(s);
	const m = /(\d+(?:[.,]\d+)?)\s*(phút|phut|m|min)/.exec(s);
	if (h || m) {
		const n = (x) => (x ? Number(x[1].replace(',', '.')) : 0);
		return n(h) * 60 + n(m);
	}
	const plain = Number(s.replace(',', '.'));
	return Number.isFinite(plain) ? plain : null;
};

/** Gộp dòng theo email (chữ thường), cộng phút. */
const aggregate = (rows) => {
	const by = new Map();
	for (const r of rows) {
		const email = String(r.email || '')
			.trim()
			.toLowerCase();
		if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) continue;
		const cur = by.get(email) ?? { email, name: r.name || '', minutes: null };
		const m = toMinutes(r.minutes);
		if (m !== null) cur.minutes = (cur.minutes ?? 0) + m;
		if (!cur.name && r.name) cur.name = r.name;
		by.set(email, cur);
	}
	return [...by.values()];
};

const BOM = String.fromCharCode(0xfeff);

/** Giải mã CSV: UTF-16LE có BOM FF FE (Teams), còn lại UTF-8 (bỏ BOM). */
const decodeCsv = (buffer) => {
	const text =
		buffer[0] === 0xff && buffer[1] === 0xfe
			? buffer.subarray(2).toString('utf16le')
			: buffer.toString('utf8');
	return text.startsWith(BOM) ? text.slice(1) : text;
};

/** Tách 1 dòng CSV theo `sep`, tôn trọng ô trong ngoặc kép ("Nguyễn, A" — "" là 1 dấu "). */
const splitCsvLine = (line, sep) => {
	const out = [];
	let cur = '';
	let quoted = false;
	for (let i = 0; i < line.length; i += 1) {
		const ch = line[i];
		if (quoted) {
			if (ch === '"' && line[i + 1] === '"') {
				cur += '"';
				i += 1;
			} else if (ch === '"') quoted = false;
			else cur += ch;
		} else if (ch === '"') quoted = true;
		else if (ch === sep) {
			out.push(cur.trim());
			cur = '';
		} else cur += ch;
	}
	out.push(cur.trim());
	return out;
};

/** File (xlsx / csv) ⇒ [{ email, name, minutes }] đã gộp. */
const parseLog = async (buffer, originalName = '') => {
	let rows;
	if (/\.csv$/i.test(originalName)) {
		const lines = decodeCsv(buffer)
			.split(/\r?\n/)
			.filter((l) => l.trim());
		const hasEmailCol = (l, s) => splitCsvLine(l, s).some((c) => MATCHERS[0][1](norm(c)));
		// Dấu phân cách lấy theo dòng tiêu đề (dòng đầu của Teams là "1. Summary", không có tab)
		const sep =
			['\t', ';', ','].find((s) => lines.some((l) => l.includes(s) && hasEmailCol(l, s))) ?? ',';
		const split = (l) => splitCsvLine(l, sep);
		// Dòng tiêu đề: có cột Email và thêm cột Họ tên / Thời lượng — dòng dữ liệu kiểu "Không email"
		// không bị nhận nhầm. File chỉ có mỗi cột Email thì lấy dòng Email đầu tiên.
		const isHeader = (l) => {
			const cells = split(l).map((c) => norm(c));
			return (
				cells.some((c) => MATCHERS[0][1](c)) &&
				cells.some((c) => MATCHERS[1][1](c) || MATCHERS[2][1](c))
			);
		};
		// Lấy dòng tiêu đề CUỐI có cột Email: Zoom "kèm thông tin cuộc họp" có dòng tóm tắt cuộc họp
		// (cũng có cột User Email) đứng trước bảng người tham gia; Teams có mục tóm tắt / người tham
		// gia / hoạt động — mục cuối là từng lượt vào ra, gộp theo email ra tổng thời lượng.
		let hi = -1;
		lines.forEach((l, i) => {
			if (isHeader(l)) hi = i;
		});
		if (hi < 0) hi = lines.findIndex((l) => hasEmailCol(l, sep));
		if (hi < 0)
			throw Object.assign(new Error('Không tìm thấy cột Email trong file nhật ký.'), {
				statusCode: 400,
			});
		const head = split(lines[hi]).map((c) => norm(c));
		const col = Object.fromEntries(MATCHERS.map(([k, t]) => [k, head.findIndex((h) => t(h))]));
		rows = lines.slice(hi + 1).map((l) => {
			const c = split(l);
			return {
				email: c[col.email] ?? '',
				name: col.name >= 0 ? c[col.name] : '',
				minutes: col.minutes >= 0 ? c[col.minutes] : '',
			};
		});
	} else {
		const sheet = await readSheet(buffer, {
			matchers: MATCHERS,
			isValid: (cols) => cols.email != null,
			headerError: 'Không tìm thấy cột Email trong file nhật ký.',
			isEmpty: (get, row) => !get(row, 'email'),
		});
		rows = sheet.rows.map(({ row, get }) => ({
			email: get(row, 'email'),
			name: get(row, 'name'),
			minutes: get(row, 'minutes'),
		}));
	}
	return aggregate(rows);
};

module.exports = { parseLog, _test: { toMinutes, aggregate } };
