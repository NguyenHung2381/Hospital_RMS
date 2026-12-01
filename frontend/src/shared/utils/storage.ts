// Refresh token KHÔNG lưu ở đây: server đặt trong cookie HttpOnly
// (backend utils/authCookie.js) — JavaScript của trang không đọc được.
// Access token (15 phút) chỉ nằm trong BỘ NHỚ của tab (biến accessToken bên
// dưới), không ghi localStorage/sessionStorage: không nằm trên đĩa (máy dùng
// chung), mã độc / tiện ích trình duyệt đọc storage không lấy được. Tải lại
// trang / mở tab mới thì làm mới từ cookie (shared/api/session.ts restoreSession).
// Storage chỉ còn giữ thông tin hiển thị của user (tên, quyền...) — không phải bí mật.
const KEYS = {
	user: 'rms_user',
} as const;

// Khóa access token của bản cũ (từng lưu trong storage) — đọc 1 lần lúc nạp
// trang cho phiên đang mở khỏi phải làm mới ngay, rồi xóa khỏi storage.
const LEGACY_TOKEN_KEY = 'access_token';

let accessToken: string | null = null;

function takeLegacyToken(): string | null {
	try {
		const t = localStorage.getItem(LEGACY_TOKEN_KEY) ?? sessionStorage.getItem(LEGACY_TOKEN_KEY);
		localStorage.removeItem(LEGACY_TOKEN_KEY);
		sessionStorage.removeItem(LEGACY_TOKEN_KEY);
		return t;
	} catch {
		return null; // storage bị chặn
	}
}
accessToken = takeLegacyToken();

// Khóa refresh token của bản cũ — chỉ còn đọc 1 lần để chuyển phiên đang mở
// sang cookie (shared/api/interceptors.ts), rồi xóa.
export const LEGACY_REFRESH_KEY = 'refresh_token';

export type StoredUser = {
	id?: string;
	username?: string;
	full_name?: string;
	email?: string;
	role?: string;
	role_name?: string;
	// roles.code — "trainee" = tài khoản học viên (thường là ngoại viện)
	role_code?: string | null;
	role_id?: string | null;
	permissions?: string[];
	permission_scopes?: Record<string, string>;
	staff_number?: string | null;
	department?: string | null;
	department_id?: string | null;
	// Đang dùng mật khẩu do người khác cấp — router chuyển tới /doi-mat-khau
	must_change_password?: boolean;
	// Tài khoản quản trị chưa bật 2FA: grace = nhắc (kèm hạn), required = bị chặn
	twofa_state?: 'grace' | 'required' | null;
	twofa_deadline?: string | null;
};

type AuthData = {
	access_token: string;
	user: StoredUser;
};

// Refresh token là 1 cookie dùng chung cả trình duyệt nên chỉ cho 1 tài khoản
// mỗi trình duyệt: đăng nhập tài khoản khác / đăng xuất ở một tab thì các tab
// còn lại đang giữ phiên cũ bị đưa về /login (nếu không, lần refresh tới sẽ
// nhận token của người kia trong khi giao diện vẫn hiện người cũ).
const authChannel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('rms_auth');

if (authChannel) {
	authChannel.onmessage = (e: MessageEvent<{ type: 'login' | 'logout'; id?: string }>) => {
		const mine = getStoredUser<StoredUser>();
		if (!mine) return;
		if (e.data.type === 'login' && e.data.id === mine.id) return;
		clearAuth();
		if (window.location.pathname !== '/login') window.location.href = '/login';
	};
}

export function broadcastLogout(): void {
	authChannel?.postMessage({ type: 'logout' });
}

export function saveAuth(data: AuthData, rememberMe: boolean): void {
	clearAuth();
	accessToken = data.access_token;
	// "Ghi nhớ đăng nhập": thông tin hiển thị còn sau khi đóng trình duyệt (cookie
	// refresh cũng vậy); không ghi nhớ thì mất cùng phiên trình duyệt.
	const storage = rememberMe ? localStorage : sessionStorage;
	storage.setItem(KEYS.user, JSON.stringify(data.user));
	authChannel?.postMessage({ type: 'login', id: data.user.id });
}

// id người dùng trong access token (JWT) — để phát hiện token làm mới thuộc về
// tài khoản khác với tài khoản đang hiển thị.
export function tokenUserId(token: string): string | null {
	try {
		const b64 = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
		return JSON.parse(atob(b64)).id ?? null;
	} catch {
		return null;
	}
}

// Thay access token của phiên hiện tại (làm mới, đổi mật khẩu...) — chỉ trong bộ nhớ.
export function replaceAccessToken(token: string): void {
	accessToken = token;
}

export function getToken(): string | null {
	return accessToken;
}

export function getStoredUser<T = unknown>(): T | null {
	try {
		const raw =
			localStorage.getItem(KEYS.user) ?? sessionStorage.getItem(KEYS.user);
		return raw ? (JSON.parse(raw) as T) : null;
	} catch {
		return null;
	}
}

// Ghi đè một phần thông tin user đang lưu (đúng storage đang giữ phiên:
// local nếu "ghi nhớ đăng nhập", ngược lại session). Trả về true nếu có thay đổi.
export function updateStoredUser(patch: Partial<StoredUser>): boolean {
	const storage = localStorage.getItem(KEYS.user) ? localStorage : sessionStorage;
	const current = getStoredUser<StoredUser>();
	if (!current) return false;
	const next = { ...current, ...patch };
	const changed = (Object.keys(patch) as (keyof StoredUser)[]).some(
		(k) => JSON.stringify(current[k]) !== JSON.stringify(next[k]),
	);
	if (changed) storage.setItem(KEYS.user, JSON.stringify(next));
	return changed;
}

// Device token "thiết bị quen" (backend: trustedDeviceService.js) — theo từng
// tài khoản đã đăng nhập thành công trên trình duyệt này (máy dùng chung có
// nhiều người). CỐ Ý không nằm trong KEYS: đăng xuất không xóa, để lần đăng
// nhập sau máy này vẫn không bị khóa tạm tài khoản chặn (kẻ khác cố tình gõ sai
// mật khẩu để khóa tài khoản thì chủ tài khoản vẫn vào được từ máy quen).
//
// Rà bảo mật H114 (2027-02): danh sách này cũng cho người dùng sau trên máy dùng
// chung biết những tài khoản nào đã đăng nhập ở đây. Quyết định: KHÔNG xóa khi đăng
// xuất (mất tác dụng chống khóa tài khoản — đúng chỗ cần nhất là máy khoa dùng
// chung), nhưng thu hẹp: tối đa 5 tài khoản gần nhất (trước 20) và bỏ mục không dùng
// quá 90 ngày (token server còn hạn 180 ngày — máy lâu không dùng thì coi như máy lạ).
const DEVICE_TOKENS_KEY = 'rms_device_tokens';
const MAX_DEVICE_TOKENS = 5;
const DEVICE_TOKEN_IDLE_MS = 90 * 24 * 60 * 60 * 1000;

interface DeviceTokenEntry {
	t: string;
	/** Lần dùng gần nhất (ms) */
	at: number;
}

function readDeviceTokens(): Record<string, DeviceTokenEntry> {
	const out: Record<string, DeviceTokenEntry> = {};
	try {
		const parsed: unknown = JSON.parse(localStorage.getItem(DEVICE_TOKENS_KEY) ?? '{}');
		if (!parsed || typeof parsed !== 'object') return out;
		const now = Date.now();
		for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
			// Bản cũ lưu thẳng chuỗi token — coi như vừa dùng
			if (typeof v === 'string') out[k] = { t: v, at: now };
			else if (v && typeof v === 'object') {
				const e = v as Partial<DeviceTokenEntry>;
				if (typeof e.t === 'string' && typeof e.at === 'number' && now - e.at < DEVICE_TOKEN_IDLE_MS)
					out[k] = { t: e.t, at: e.at };
			}
		}
	} catch {
		// hỏng / storage bị chặn — coi như chưa có
	}
	return out;
}

function writeDeviceTokens(tokens: Record<string, DeviceTokenEntry>): void {
	const entries = Object.entries(tokens).slice(-MAX_DEVICE_TOKENS);
	try {
		localStorage.setItem(DEVICE_TOKENS_KEY, JSON.stringify(Object.fromEntries(entries)));
	} catch {
		// localStorage đầy/bị chặn — chỉ mất lợi ích "thiết bị quen"
	}
}

export function getDeviceToken(username: string): string | null {
	return readDeviceTokens()[username.trim().toLowerCase()]?.t ?? null;
}

export function saveDeviceToken(username: string, token: string): void {
	const key = username.trim().toLowerCase();
	const tokens = readDeviceTokens();
	delete tokens[key]; // đưa lên cuối = dùng gần nhất
	tokens[key] = { t: token, at: Date.now() };
	writeDeviceTokens(tokens);
}

// Mã thiết bị cho điểm danh QR — backend chặn 1 thiết bị điểm danh cho nhiều
// tài khoản trong cùng buổi (checkin_device_id). Cũng không nằm trong KEYS:
// đăng xuất rồi đăng nhập tài khoản khác vẫn giữ nguyên mã. Dùng
// getRandomValues thay randomUUID vì randomUUID cần HTTPS.
// ponytail: xóa dữ liệu trình duyệt / tab ẩn danh là có mã mới — chỉ nâng rào,
// chặn chắc hơn thì kết hợp giới hạn IP mạng nội bộ.
const CHECKIN_DEVICE_KEY = 'rms_checkin_device';

export function getCheckInDeviceId(): string {
	let id: string | null = null;
	try {
		id = localStorage.getItem(CHECKIN_DEVICE_KEY);
	} catch {
		// localStorage bị chặn — mỗi lần quét 1 mã mới
	}
	if (id) return id;
	id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
	try {
		localStorage.setItem(CHECKIN_DEVICE_KEY, id);
	} catch {
		// như trên
	}
	return id;
}

// Chỉ xóa dữ liệu phía trình duyệt. Đăng xuất thật (thu hồi phiên trên server +
// xóa cookie refresh) dùng logout() ở features/auth/api/authApi.ts.
export function clearAuth(): void {
	accessToken = null;
	[...Object.values(KEYS), LEGACY_TOKEN_KEY, LEGACY_REFRESH_KEY].forEach((key) => {
		localStorage.removeItem(key);
		sessionStorage.removeItem(key);
	});
}
