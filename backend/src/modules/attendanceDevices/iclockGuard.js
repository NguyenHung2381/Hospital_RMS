/**
 * iclockGuard.js — chốt chặn cho /iclock (rà bảo mật 2026-11-26, S-01).
 *
 * Giao thức ADMS của máy (firmware Ver 6.60) không có xác thực: máy chỉ gửi số serial,
 * in trên tem máy. Máy di chuyển giữa các khoa nên IP đổi liên tục, nhưng luôn ở trong
 * mạng nội bộ của viện. Vì vậy:
 *   Lớp 1  ipGate — chỉ nhận /iclock từ ICLOCK_ALLOWED_CIDRS (mặc định 192.168.0.0/16 và 172.17.0.0/16;
 *          KHÔNG gồm LAN máy chủ 172.16.x, mạng compose 172.18+, 127.0.0.1). Request mang IP của
 *          chính proxy (ICLOCK_PROXY_IPS) ⇒ backend chưa nhận được IP thật của máy
 *          (TRUSTED_PROXIES ở nginx chưa khai proxy) ⇒ chặn luôn, không cho qua.
 *   Lớp 2  ipChange — cùng số serial gọi xen kẽ từ 2 IP (IP cũ quay lại trong
 *          ICLOCK_IP_FLIP_MIN phút sau khi đổi) ⇒ có máy thứ hai dùng cùng serial.
 *          Máy chuyển chỗ chỉ đổi IP 1 lần rồi ở yên ⇒ không bị coi là giả.
 *   Lớp 3  ICLOCK_IP_HOLD_MIN phút sau khi đổi IP chưa giao lệnh (mẫu vân tay, thông tin
 *          học viên): nếu đó là máy giả, máy thật gọi lại trong lúc giữ ⇒ lớp 2 khoá trước.
 * Ngoại lệ: máy quản trị bật allow_internet (đặt ở mạng chỉ ra Internet) được gọi từ mọi IP,
 * bỏ lớp 2. Vân tay chỉ gửi xuống máy này khi nó gọi từ ICLOCK_FP_CIDRS (IP công cộng của viện;
 * mặc định trống = không gửi); máy gửi lên từ IP khác thì chỉ nhận khi quản trị vừa yêu cầu, và
 * không bao giờ đè mẫu đã có (iclockService, fingerprintService.saveFromDevice).
 * Biến đọc lúc chạy (như ICLOCK_DEBUG_RAW) — xem backend/.env.example, infra/may-cham-cong.md.
 */
const net = require('net');
const { getPool } = require('../../config/db');
const logger = require('../../config/logger');
const securityEvents = require('../audit/securityEventService');
const oneTimeToken = require('../../utils/oneTimeToken');
const { normalizeIp } = require('../../utils/activityDescribe');
const { ipAllowed, parseCidr, splitList } = require('../../utils/attendancePolicy');

const DEFAULT_ALLOWED = '192.168.0.0/16,172.17.0.0/16';
const BLOCK_LOG_SEC = 600; // mỗi IP bị chặn ghi security_events tối đa 1 lần / 10 phút
// Trần chung cho MỌI IP (rà bảo mật NV03): ipGate chạy trước bộ giới hạn tốc độ, nên kẻ đổi IP
// liên tục (cả dải IPv6) sẽ ghi 1 dòng security_events + 1 lần đếm cảnh báo cho mỗi IP mới.
// Quá trần trong cửa sổ BLOCK_LOG_SEC ⇒ chỉ còn trả 403, không ghi DB (1 dòng log máy chủ).
const BLOCK_LOG_MAX = () => minutes('ICLOCK_BLOCK_LOG_MAX', 30);

const minutes = (name, fallback) => {
	const n = Number(process.env[name]);
	return Number.isFinite(n) && n > 0 ? n : fallback;
};
const flipMinutes = () => minutes('ICLOCK_IP_FLIP_MIN', 10);
const holdMinutes = () => minutes('ICLOCK_IP_HOLD_MIN', 5);

// Parse lại khi chuỗi cấu hình đổi (test / đổi .env rồi khởi động lại)
let cache = { raw: null, ranges: [], fpRanges: [], proxies: new Set() };
const policy = () => {
	const allowedRaw = process.env.ICLOCK_ALLOWED_CIDRS?.trim() || DEFAULT_ALLOWED;
	const proxyRaw = process.env.ICLOCK_PROXY_IPS || '';
	const fpRaw = process.env.ICLOCK_FP_CIDRS || '';
	const raw = `${allowedRaw}|${proxyRaw}|${fpRaw}`;
	if (cache.raw !== raw) {
		const entries = splitList(allowedRaw);
		const ranges = entries.map(parseCidr).filter(Boolean);
		if (ranges.length !== entries.length)
			logger.warn(`[iclock] ICLOCK_ALLOWED_CIDRS có mục không hợp lệ — bỏ qua: ${allowedRaw}`);
		const fpEntries = splitList(fpRaw);
		const fpRanges = fpEntries.map(parseCidr).filter(Boolean);
		if (fpRanges.length !== fpEntries.length)
			logger.warn(`[iclock] ICLOCK_FP_CIDRS có mục không hợp lệ — bỏ qua: ${fpRaw}`);
		// Không còn dải nào hợp lệ ⇒ ranges rỗng ⇒ chặn hết (fail-closed)
		cache = { raw, ranges, fpRanges, proxies: new Set(splitList(proxyRaw).map(normalizeIp)) };
	}
	return cache;
};

/**
 * Khóa chống ghi trùng: IPv6 gộp theo prefix /56 (một khách hàng / một mạng thường được cấp
 * nguyên /56 hoặc /64 — đổi địa chỉ trong dải không tạo sự kiện mới); IPv4 giữ nguyên địa chỉ.
 * @param {string|null} ip
 */
const blockKey = (ip) => {
	if (!ip) return 'unknown';
	const addr = String(ip).split('%')[0].toLowerCase();
	if (net.isIP(addr) !== 6) return addr;
	const [head, tail] = addr.split('::');
	const h = head ? head.split(':') : [];
	const t = tail === undefined ? [] : tail ? tail.split(':') : [];
	const groups = tail === undefined ? h : [...h, ...Array(8 - h.length - t.length).fill('0'), ...t];
	const g = groups.map((x) => parseInt(x || '0', 16));
	return `${g[0].toString(16)}:${g[1].toString(16)}:${g[2].toString(16)}:${(g[3] & 0xff00).toString(16)}::/56`;
};

// Đếm số sự kiện đã ghi trong cửa sổ hiện tại (theo tiến trình — đủ để chặn trên số dòng DB)
let blockWindow = { start: 0, logged: 0, capped: false };
const underGlobalCap = () => {
	const now = Date.now();
	if (now - blockWindow.start >= BLOCK_LOG_SEC * 1000)
		blockWindow = { start: now, logged: 0, capped: false };
	if (blockWindow.logged < BLOCK_LOG_MAX()) return true;
	if (!blockWindow.capped) {
		blockWindow.capped = true;
		logger.warn(
			`[iclock] Đã ghi ${blockWindow.logged} lần chặn IP trong ${BLOCK_LOG_SEC / 60} phút — tạm ngừng ghi security_events (vẫn chặn)`,
		);
	}
	return false;
};

const logBlocked = async (ip, sn, reason) => {
	if (!underGlobalCap()) return;
	if (!(await oneTimeToken.consumeOnce('iclock-ip-blocked', blockKey(ip), BLOCK_LOG_SEC))) return;
	if (!underGlobalCap()) return; // các request song song cùng qua lượt kiểm đầu
	blockWindow.logged += 1;
	const proxy = reason === 'proxy';
	const msg = proxy
		? `Request /iclock mang IP của proxy (${ip}) — backend chưa nhận được IP thật của máy chấm công. Khai IP proxy vào TRUSTED_PROXIES (nginx)`
		: `Chặn /iclock từ IP ngoài dải cho phép (${ip || 'không rõ'})${sn ? `, SN ${sn}` : ''}`;
	(proxy ? logger.error : logger.warn)(`[iclock] ${msg}`);
	await securityEvents.log({
		eventType: 'iclock_ip_blocked',
		targetType: 'attendance_device',
		targetId: sn ? String(sn).slice(0, 50) : null,
		ip,
		detail: msg.slice(0, 1000),
	});
};

/** IP ngoài ICLOCK_ALLOWED_CIDRS (không có IP ⇒ ipGate đã chặn) */
const isOutside = (rawIp) => {
	const ip = normalizeIp(rawIp);
	return !!ip && !ipAllowed(ip, policy().ranges);
};

/** Đã khai IP công cộng của viện ⇒ máy qua Internet được đồng bộ vân tay */
const internetFpEnabled = () => policy().fpRanges.length > 0;

/** Máy qua Internet gọi từ IP này có được trao đổi vân tay không (ICLOCK_FP_CIDRS) */
const fpAllowed = (ip) => ipAllowed(ip, policy().fpRanges);

// Serial được gọi từ Internet. Nhớ 30 giây để request lạ không kéo theo truy vấn CSDL (ipGate
// chạy trước bộ giới hạn tốc độ); iclockService đọc lại cột này trong CSDL ở từng request.
const INTERNET_TTL_MS = 30 * 1000;
const internet = { at: 0, serials: new Set() };
const allowedFromInternet = async (sn) => {
	if (Date.now() - internet.at >= INTERNET_TTL_MS) {
		internet.at = Date.now();
		try {
			const r = await (
				await getPool()
			)
				.request()
				.query(
					"SELECT serial_no FROM attendance_devices WHERE allow_internet AND status = 'active'",
				);
			internet.serials = new Set(r.recordset.map((d) => d.serial_no));
		} catch (e) {
			internet.serials = new Set(); // fail-closed
			logger.error(`[iclock] Không đọc được danh sách máy qua Internet: ${e.message}`);
		}
	}
	return internet.serials.has(sn);
};

/** Lớp 1 — middleware đặt trước mọi xử lý số serial (và trước khi đọc body) */
const ipGate = async (req, res, next) => {
	const ip = normalizeIp(req.ip);
	const { ranges, proxies } = policy();
	const reason = !ip || proxies.has(ip) ? 'proxy' : !ipAllowed(ip, ranges) ? 'outside' : null;
	if (!reason) return next();
	const sn = String(req.query.SN || req.query.sn || '') || null;
	if (reason === 'outside' && sn && (await allowedFromInternet(sn))) return next();
	logBlocked(ip, sn, reason).catch(() => {});
	res.status(403).type('text/plain').send('ERROR: forbidden');
};

/**
 * Lớp 2 — so IP lần này với IP đang lưu của máy. `device` đọc kèm cờ
 * ip_change_recent (đổi IP trong ICLOCK_IP_FLIP_MIN phút) — xem iclockService.findDevice.
 * @param {{ last_ip: string|null, prev_ip: string|null, ip_change_recent?: boolean }} device
 * @param {string|null} ip
 */
const ipChange = (device, ip) => {
	const addr = normalizeIp(ip);
	if (!addr || !device.last_ip || addr === device.last_ip)
		return { changed: false, conflict: false };
	return { changed: true, conflict: !!device.ip_change_recent && addr === device.prev_ip };
};

module.exports = {
	ipGate,
	ipChange,
	isOutside,
	internetFpEnabled,
	fpAllowed,
	flipMinutes,
	holdMinutes,
	blockKey,
	logBlocked,
};
