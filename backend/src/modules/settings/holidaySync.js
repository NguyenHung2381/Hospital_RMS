/**
 * holidaySync.js — đồng bộ ngày nghỉ lễ từ lịch iCal công khai (mặc định: "Ngày lễ ở Việt Nam" của
 * Google), để bắt các quyết định riêng từng năm mà quy tắc tự tính (utils/vnHolidays.js) không biết:
 * hoán đổi ngày làm việc, ngày liền kề Quốc khánh, ngày lễ mới.
 *
 * Dữ liệu tải về CHỈ là gợi ý: so với danh sách đang dùng (tự tính + ô "Thêm / bỏ ngày nghỉ") rồi
 * hiện ở trang cấu hình thành "Thêm ngày X" / "Bỏ ngày Y"; admin bấm chấp nhận (ghi vào ô thêm/bỏ)
 * và Lưu mới có hiệu lực. Nguồn ngoài sai hay bị sửa cũng không tự làm lệch lịch học.
 *
 * Bản tải gần nhất lưu ở system_settings, khóa nội bộ HOLIDAY_SYNC_KEY (không nằm trong whitelist
 * nên không sửa được qua PUT, không hiện ở GET /system-settings).
 */
const dns = require('dns');
const net = require('net');
const systemSettingService = require('./systemSettingService');
const { holidayCalendar } = require('../../utils/classDates');
const { todayKeyVN } = require('../../utils/vnDate');

const DEFAULT_ICS_URL =
	'https://calendar.google.com/calendar/ical/vi.vietnamese%23holiday%40group.v.calendar.google.com/public/basic.ics';
const HOLIDAY_SYNC_KEY = 'TRAINING_HOLIDAYS_SYNC_DATA';
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 15000;
const MAX_REDIRECTS = 3;

const icsUrl = async () =>
	(await systemSettingService.getValue('TRAINING_HOLIDAYS_ICS_URL'))?.trim() || DEFAULT_ICS_URL;

// ── Đọc iCal ──
// Google đánh dấu ngày KHÔNG được nghỉ bằng mô tả "Ngày lễ kỷ niệm" (14/2, 20/10…) — bỏ qua.
const OBSERVANCE = /kỷ niệm|observance/i;
const pad = (n) => String(n).padStart(2, '0');
const ymd = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
const unescapeText = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

/**
 * @param {string} text nội dung .ics
 * @returns {{ date: string, name: string }[]} ngày nghỉ (sự kiện cả ngày, không phải ngày kỷ niệm), sắp theo ngày
 */
const parseIcs = (text) => {
	const unfolded = String(text).replace(/\r?\n[ \t]/g, '');
	const byDate = new Map();
	for (const block of unfolded.split('BEGIN:VEVENT').slice(1)) {
		const body = block.split('END:VEVENT')[0];
		const prop = (name) =>
			body.match(new RegExp(`^${name}(?:;[^:\\r\\n]*)?:(.*)$`, 'm'))?.[1]?.trim();
		const start = prop('DTSTART');
		if (!start || !/^\d{8}$/.test(start)) continue; // chỉ nhận sự kiện cả ngày (VALUE=DATE)
		const desc = unescapeText(prop('DESCRIPTION') ?? '').split('\n')[0];
		if (OBSERVANCE.test(desc)) continue;
		const name = unescapeText(prop('SUMMARY') ?? '').slice(0, 120) || 'Ngày lễ';
		const end = prop('DTEND');
		const from = new Date(`${ymd(start)}T00:00:00Z`);
		// DTEND của sự kiện cả ngày là ngày SAU ngày cuối; thiếu thì coi như 1 ngày. Chặn tối đa 14 ngày.
		const to =
			end && /^\d{8}$/.test(end)
				? new Date(`${ymd(end)}T00:00:00Z`)
				: new Date(from.getTime() + 86400000);
		for (let d = from, n = 0; d < to && n < 14; d = new Date(d.getTime() + 86400000), n++) {
			const s = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
			byDate.set(s, byDate.has(s) ? `${byDate.get(s)}; ${name}` : name);
		}
	}
	return [...byDate].sort(([a], [b]) => a.localeCompare(b)).map(([date, name]) => ({ date, name }));
};

// ── Tải ──
// URL lịch do admin cấu hình nên máy chủ sẽ GET tới đó: chặn dùng tính năng này để dò mạng nội bộ
// (SSRF mù — mã lỗi HTTP hiện lại trên trang cấu hình). Mỗi bước (kể cả sau redirect) phải là
// https:// và tên miền KHÔNG phân giải ra địa chỉ nội bộ / loopback / link-local. Redirect tự xử lý
// (redirect:'manual'), tối đa MAX_REDIRECTS lần. Còn lại khe DNS rebinding giữa lúc kiểm và lúc
// fetch tự phân giải lại — chấp nhận được với một tính năng chỉ admin cấu hình.
/** @type {Array<[string, number]>} [địa chỉ mạng, số bit tiền tố] */
const V4_BLOCKED = [
	['0.0.0.0', 8],
	['10.0.0.0', 8],
	['100.64.0.0', 10], // CGNAT
	['127.0.0.0', 8],
	['169.254.0.0', 16], // link-local, metadata cloud
	['172.16.0.0', 12],
	['192.0.0.0', 24],
	['192.168.0.0', 16],
	['198.18.0.0', 15],
	['224.0.0.0', 4], // multicast
	['240.0.0.0', 4], // dự trữ + broadcast
];
const v4ToInt = (ip) => ip.split('.').reduce((n, x) => n * 256 + Number(x), 0);
const inV4 = (ip, [base, bits]) =>
	Math.floor(v4ToInt(ip) / 2 ** (32 - bits)) === Math.floor(v4ToInt(base) / 2 ** (32 - bits));
/** IPv6 (đã qua net.isIP) → 8 số 16-bit; hỗ trợ '::' và đuôi a.b.c.d. */
const v6Hextets = (ip) => {
	let s = ip.toLowerCase().split('%')[0];
	const tail = s.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
	if (tail) {
		const [a, b, c, d] = tail.slice(1).map(Number);
		s = `${s.slice(0, tail.index)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
	}
	const [left, right] = s.split('::');
	const l = left ? left.split(':') : [];
	const r = right !== undefined && right ? right.split(':') : [];
	const fill = right === undefined ? [] : Array(8 - l.length - r.length).fill('0');
	return [...l, ...fill, ...r].map((x) => parseInt(x, 16) || 0);
};
/** Địa chỉ IP không được phép là đích tải lịch (nội bộ, loopback, link-local, multicast…). */
const isBlockedAddress = (ip) => {
	const v = net.isIP(ip);
	if (v === 4) return V4_BLOCKED.some((r) => inV4(ip, r));
	if (v !== 6) return true; // không phải IP ⇒ coi như chặn
	const h = v6Hextets(ip);
	const v4 = `${h[6] >> 8}.${h[6] & 255}.${h[7] >> 8}.${h[7] & 255}`;
	const zero5 = h.slice(0, 5).every((n) => n === 0);
	if (zero5 && h[5] === 0xffff) return isBlockedAddress(v4); // ::ffff:a.b.c.d (IPv4-mapped)
	if (zero5 && h[5] === 0) return true; // ::, ::1, ::a.b.c.d (IPv4-compatible, đã bỏ)
	if (h[0] === 0x64 && h[1] === 0xff9b && h.slice(2, 6).every((n) => n === 0))
		return isBlockedAddress(v4); // 64:ff9b::/96 NAT64
	return (
		(h[0] & 0xfe00) === 0xfc00 || // fc00::/7 unique-local
		(h[0] & 0xffc0) === 0xfe80 || // fe80::/10 link-local
		(h[0] & 0xff00) === 0xff00 // multicast
	);
};

const checkTarget = async (u, lookup) => {
	if (u.protocol !== 'https:') throw new Error('Địa chỉ lịch phải là https://');
	if (u.username || u.password) throw new Error('Địa chỉ lịch không được chứa tài khoản');
	const host = u.hostname.replace(/^\[|\]$/g, '');
	let addrs;
	if (net.isIP(host)) addrs = [host];
	else {
		try {
			addrs = (await lookup(host, { all: true })).map((a) => a.address);
		} catch {
			throw new Error('Không phân giải được tên máy chủ lịch');
		}
	}
	if (!addrs.length || addrs.some(isBlockedAddress))
		throw new Error('Địa chỉ lịch trỏ vào mạng nội bộ — không được phép');
};

const fetchIcs = async (url, { fetchImpl = fetch, lookup = dns.promises.lookup } = {}) => {
	let u;
	try {
		u = new URL(url);
	} catch {
		throw new Error('Địa chỉ lịch không hợp lệ');
	}
	const signal = AbortSignal.timeout(TIMEOUT_MS);
	let res;
	for (let hop = 0; ; hop++) {
		await checkTarget(u, lookup);
		res = await fetchImpl(u, { signal, redirect: 'manual' });
		if (![301, 302, 303, 307, 308].includes(res.status)) break;
		const loc = res.headers.get('location');
		if (!loc) throw new Error('Máy chủ lịch chuyển hướng không có địa chỉ đích');
		if (hop >= MAX_REDIRECTS) throw new Error('Máy chủ lịch chuyển hướng quá nhiều lần');
		try {
			u = new URL(loc, u);
		} catch {
			throw new Error('Máy chủ lịch chuyển hướng tới địa chỉ không hợp lệ');
		}
	}
	if (!res.ok) throw new Error(`Máy chủ lịch trả lỗi ${res.status}`);
	if (Number(res.headers.get('content-length')) > MAX_BYTES) throw new Error('File lịch quá lớn');
	const text = await res.text();
	if (text.length > MAX_BYTES) throw new Error('File lịch quá lớn');
	if (!text.includes('BEGIN:VCALENDAR')) throw new Error('Địa chỉ không trả về lịch iCal (.ics)');
	return text;
};

// ── Lưu / đọc bản đồng bộ ──
/** @returns {Promise<{ source: string, fetched_at: string|null, days: {date:string,name:string}[], error?: string, error_at?: string } | null>} */
const getSynced = async () => {
	const raw = await systemSettingService.getValue(HOLIDAY_SYNC_KEY, '');
	if (!raw) return null;
	try {
		return JSON.parse(raw);
	} catch {
		return null;
	}
};

/** Tải ngay. Lỗi thì giữ bản cũ, ghi kèm lỗi để trang cấu hình hiện. */
const sync = async () => {
	const source = await icsUrl();
	const prev = await getSynced();
	let data;
	try {
		const days = parseIcs(await fetchIcs(source));
		if (!days.length) throw new Error('Lịch không có ngày nghỉ nào');
		data = { source, fetched_at: new Date().toISOString(), days };
	} catch (err) {
		const msg =
			err?.name === 'TimeoutError'
				? 'Quá thời gian chờ máy chủ lịch (máy chủ có ra được Internet?)'
				: err?.message || 'Lỗi không rõ';
		data = {
			source,
			fetched_at: prev?.source === source ? prev.fetched_at : null,
			days: prev?.source === source ? prev.days : [],
			error: msg,
			error_at: new Date().toISOString(),
		};
	}
	await systemSettingService.setInternal(HOLIDAY_SYNC_KEY, JSON.stringify(data));
	return data;
};

/**
 * Khác biệt giữa lịch đồng bộ và lịch đang dùng (chỉ ngày làm việc T2–T6, từ hôm nay trở đi, và
 * chỉ trong các năm lịch nguồn có dữ liệu):
 *   add    — nguồn có nghỉ, lịch đang dùng không nghỉ
 *   remove — lịch tự tính có nghỉ, nguồn không nghỉ (ngày nhập tay không đề xuất bỏ — đó là ý admin)
 * @param {{ days: {date:string,name:string}[] } | null} synced
 * @param {{ text: string, auto: boolean }} current
 * @param {number[]} years
 */
const suggestionsFor = (synced, current, years, today = todayKeyVN()) => {
	if (!synced?.days?.length) return [];
	const src = new Map(synced.days.map((d) => [d.date, d.name]));
	const covered = new Set(synced.days.map((d) => +d.date.slice(0, 4)));
	const cal = holidayCalendar(current);
	const out = [];
	for (const year of years) {
		if (!covered.has(year)) continue;
		const names = new Map(cal.list(year).map((x) => [x.date, x.name]));
		for (
			let d = new Date(Date.UTC(year, 0, 1));
			d.getUTCFullYear() === year;
			d = new Date(d.getTime() + 86400000)
		) {
			const dow = d.getUTCDay();
			const s = d.toISOString().slice(0, 10);
			if (dow === 0 || dow === 6 || s < today) continue;
			const on = cal.isHoliday(s);
			if (src.has(s) && !on) out.push({ date: s, action: 'add', name: src.get(s) });
			else if (!src.has(s) && on && !cal.isManual(s))
				out.push({ date: s, action: 'remove', name: names.get(s) ?? 'Ngày nghỉ tự tính' });
		}
	}
	return out;
};

const currentSettings = async () => ({
	text: (await systemSettingService.getValue('TRAINING_HOLIDAYS', '')) ?? '',
	auto: (await systemSettingService.getValue('TRAINING_HOLIDAYS_AUTO', 'true')) !== 'false',
});

/**
 * Lịch ngày nghỉ lễ ĐANG ÁP DỤNG (tự tính + nhập tay, trừ ngày bị bỏ) — `isHoliday('YYYY-MM-DD')`
 * cho mọi chỗ tính ngày làm việc / sinh buổi học (gợi ý ngày lớp, mốc báo chuyển khoa, giấy
 * giới thiệu, sinh buổi theo thứ) — đọc cấu hình 1 lần cho cả lượt tính.
 */
const currentCalendar = async () => holidayCalendar(await currentSettings());

/**
 * Ngày nghỉ lễ ĐANG ÁP DỤNG của 1 năm (tự tính + nhập tay, trừ ngày bị bỏ) — để các lịch học
 * tô ngày lễ. Ngày nhập tay trùng ngày của lịch đồng bộ thì lấy tên ở đó.
 * @param {number} year
 * @returns {Promise<{ date: string, name: string, compensatory: boolean }[]>}
 */
const effectiveHolidays = async (year) => {
	const [current, synced] = await Promise.all([currentSettings(), getSynced()]);
	const syncedName = new Map((synced?.days ?? []).map((d) => [d.date, d.name]));
	return holidayCalendar(current)
		.list(year)
		.filter((d) => !d.removed)
		.map((d) => ({
			date: d.date,
			name: d.source === 'manual' ? (syncedName.get(d.date) ?? 'Ngày nghỉ') : d.name,
			compensatory: !!d.compensatory,
		}));
};

// Kiểm tra khi admin lưu cấu hình (settingRules.js) — null = hợp lệ
const validateSetting = (key, value) => {
	if (key !== 'TRAINING_HOLIDAYS_ICS_URL' || value === null || value === '') return null;
	if (value.length > 500) return 'Địa chỉ quá dài';
	try {
		return new URL(value.trim()).protocol === 'https:'
			? null
			: 'Địa chỉ lịch phải bắt đầu bằng https://';
	} catch {
		return 'Địa chỉ không hợp lệ';
	}
};

module.exports = {
	DEFAULT_ICS_URL,
	parseIcs,
	getSynced,
	sync,
	suggestionsFor,
	effectiveHolidays,
	currentSettings,
	currentCalendar,
	validateSetting,
	// test
	_fetchIcs: fetchIcs,
	_isBlockedAddress: isBlockedAddress,
};
