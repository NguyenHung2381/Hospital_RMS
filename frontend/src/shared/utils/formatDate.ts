/** Thời gian tương đối của một thời điểm (chuỗi ISO có múi giờ). Như `relativeStamp`. */
export function relativeTime(iso: string): string {
	return relativeFromMs(new Date(iso).getTime(), iso);
}

// Đổi giờ VN ↔ thời điểm thật CHỈ ở file này (luật lint frontend/eslint.config.js).
// Từ bản 4 (cột timestamptz) API trả mọi cột thời gian là thời điểm thật (ISO có Z / +07:00):
// formatStamp = formatDateTimeVN, relativeStamp = relativeTime... (giữ cả hai tên cho code cũ).
// Chuỗi "YYYY-MM-DD HH:mm[:ss]" không múi giờ (backend tự định dạng, to_char...) là giờ VN.
const VN_OFFSET_MS = 7 * 3600e3;

/** Mốc thật (ms) của giá trị cột thời gian. */
export function stampToMs(iso: string): number {
	return parseStamp(iso).getTime();
}

/** 'YYYY-MM-DD' + 'HH:mm[:ss[.sss]]' giờ Việt Nam → Date thời điểm thật. */
export function parseVnWall(day: string, time = '00:00'): Date {
	const t = /^\d{1,2}:\d{2}$/.test(time) ? `${time}:00` : time;
	return new Date(Date.parse(`${day.slice(0, 10)}T${t}Z`) - VN_OFFSET_MS);
}

/** Như `relativeTime`, nhận cả chuỗi giờ VN không múi giờ (xem `parseStamp`). */
export function relativeStamp(iso: string): string {
	return relativeFromMs(stampToMs(iso), iso);
}

function relativeFromMs(ms: number, iso: string): string {
	if (Number.isNaN(ms)) return '';
	const diff = Math.max(0, Date.now() - ms);
	const m = Math.floor(diff / 60000);
	if (m < 1) return 'Vừa xong';
	if (m < 60) return `${m} phút trước`;
	const h = Math.floor(m / 60);
	if (h < 24) return `${h} giờ trước`;
	const d = Math.floor(h / 24);
	if (d === 1) return 'Hôm qua';
	if (d < 7) return `${d} ngày trước`;
	return formatDateVN(iso);
}

export function formatDate(value?: string | null): string | null {
	if (!value) return null;
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) return value;
	return formatDateVN(value);
}

/** Như `formatDate` nhưng luôn trả string — rơi về `fallback` (mặc định "—") khi rỗng. */
export function formatDateOr(value?: string | null, fallback = '—'): string {
	return formatDate(value) ?? fallback;
}

/** Khoảng ngày đọc được khi thiếu 1 đầu: "01/02/2026 → 15/03/2026", "Từ 01/02/2026",
 *  "Đến 15/03/2026"; cả hai trống → null. (Thay cho "01/02/2026 → ?".) */
export function formatDateRange(from?: string | null, to?: string | null): string | null {
	const a = formatDate(from);
	const b = formatDate(to);
	if (a && b) return `${a} → ${b}`;
	if (a) return `Từ ${a}`;
	if (b) return `Đến ${b}`;
	return null;
}

// Chuẩn hóa bất kỳ định dạng ngày nào (ISO string "2026-10-31T00:00:00.000Z",
// "2026-10-31", "31/10/2026", Date object) về chuỗi chuẩn 'YYYY-MM-DD'.
// ISO có giờ và múi giờ (Z / +07:00) là thời điểm thật ⇒ lấy ngày theo giờ VN: cột date
// (00:00Z = 07:00 VN) giữ nguyên ngày, cột thời gian tạo sau 17h UTC sang đúng ngày VN.
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;
export function toIsoDate(value?: string | Date | null): string {
	if (!value) return '';
	if (value instanceof Date) {
		if (isNaN(value.getTime())) return '';
		const y = value.getFullYear();
		const m = String(value.getMonth() + 1).padStart(2, '0');
		const d = String(value.getDate()).padStart(2, '0');
		return `${y}-${m}-${d}`;
	}
	const s = String(value).trim();
	if (!s) return '';

	if (ISO_INSTANT.test(s)) {
		const ms = Date.parse(s);
		if (!Number.isNaN(ms)) return new Date(ms + VN_OFFSET_MS).toISOString().slice(0, 10);
	}

	// Khớp định dạng YYYY-MM-DD (kể cả có phần đuôi T... hoặc giờ:phút:giây)
	const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
	if (isoMatch) {
		const [, y, m, d] = isoMatch;
		return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
	}

	// Khớp định dạng DD/MM/YYYY (Việt Nam)
	const vnMatch = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
	if (vnMatch) {
		const [, d, m, y] = vnMatch;
		return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
	}

	// Thử parse qua Date
	const dt = new Date(s);
	if (!isNaN(dt.getTime())) {
		const y = dt.getFullYear();
		const m = String(dt.getMonth() + 1).padStart(2, '0');
		const d = String(dt.getDate()).padStart(2, '0');
		return `${y}-${m}-${d}`;
	}

	return '';
}

// dd/mm/yyyy cố định theo chuẩn Việt Nam (xử lý an toàn cho ISO string, YYYY-MM-DD, v.v.)
export function formatDateVN(iso: string | Date | null | undefined): string {
	if (!iso) return '';
	const norm = toIsoDate(iso);
	if (!norm) return '';
	const [y, m, d] = norm.split('-');
	return `${d}/${m}/${y}`;
}

// dd/mm/yyyy HH:mm — dùng cho hiển thị ngày giờ đầy đủ chuẩn Việt Nam
export function formatDateTimeVN(iso: string | null | undefined): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (isNaN(d.getTime())) return '';
	return d.toLocaleString('vi-VN', {
		timeZone: 'Asia/Ho_Chi_Minh',
		day: '2-digit',
		month: '2-digit',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
		hour12: false,
	});
}

export function parseDate(s: string | null | undefined): Date | null {
	if (!s) return null;
	const norm = toIsoDate(s);
	if (norm) {
		const [y, m, d] = norm.split('-');
		const dt = new Date(Number(y), Number(m) - 1, Number(d));
		return isNaN(dt.getTime()) ? null : dt;
	}
	const dt = new Date(s);
	return isNaN(dt.getTime()) ? null : dt;
}


// "dd/mm/yyyy HH:mm" giờ VN của cột thời gian (thời điểm thật, hoặc chuỗi giờ VN không múi giờ),
// không phụ thuộc múi giờ máy người xem.
export function formatStamp(iso: string | null | undefined): string {
	if (!iso) return '';
	const d = parseStamp(iso);
	if (Number.isNaN(d.getTime())) return '';
	return d.toLocaleString('vi-VN', {
		timeZone: 'Asia/Ho_Chi_Minh',
		day: '2-digit',
		month: '2-digit',
		year: 'numeric',
		hour: '2-digit',
		minute: '2-digit',
		hour12: false,
	});
}

function parseStamp(iso: string): Date {
	const s = String(iso).trim();
	return /^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(s)
		? new Date(Date.parse(`${s.replace(' ', 'T')}Z`) - VN_OFFSET_MS)
		: new Date(s);
}

/** Chỉ ngày "dd/mm/yyyy" giờ VN của cột thời gian (vd. created_at). */
export function formatStampDate(iso: string | null | undefined): string {
	if (!iso) return '';
	const d = parseStamp(iso);
	if (Number.isNaN(d.getTime())) return '';
	return d.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' });
}

/** Hôm nay theo giờ Việt Nam, dạng 'YYYY-MM-DD' (đúng cả khi máy đặt múi giờ khác). */
export function todayVN(): string {
	return new Date(Date.now() + VN_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Số ngày lịch (giờ VN) từ hôm nay tới `value`: 0 = hôm nay, 1 = ngày mai, âm = đã qua;
 * null khi không đọc được ngày. Đếm theo NGÀY chứ không theo giờ: hạn 31/12 xem lúc 08/12
 * 10:00 hay 23:00 đều là 23. Nhận như `parseDate`: cột DATE ('YYYY-MM-DD',
 * 'YYYY-MM-DDT00:00:00.000Z'), 'dd/mm/yyyy', thời điểm có múi giờ (lấy ngày theo giờ VN).
 * Dùng chung cho mọi nhãn "còn N ngày" để các trang không lệch nhau 1 ngày.
 */
export function daysUntil(value: string | null | undefined): number | null {
	const day = parseDate(value);
	const today = parseDate(todayVN());
	if (!day || !today) return null;
	// Nửa đêm giờ máy của 2 ngày — làm tròn để bỏ qua ngày đổi giờ mùa hè (23h / 25h)
	return Math.round((day.getTime() - today.getTime()) / 86_400_000);
}

// HH:mm theo giờ Việt Nam
export function formatTimeVN(iso: string | null | undefined): string {
	if (!iso) return '';
	const d = new Date(iso);
	if (isNaN(d.getTime())) return '';
	return d.toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', hour12: false });
}
