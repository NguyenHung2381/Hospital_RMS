import { BASE_URL, invalidateApiCache } from '../../../shared/api/axios';
import { readJson, safeFetch } from '../../../shared/api/http';
import { notify, showToast } from '../../../shared/utils/feedback';
import { broadcastLogout, clearAuth, getDeviceToken, saveDeviceToken } from '../../../shared/utils/storage';
import { type LoginChallenge, solveChallenge } from '../utils/solveChallenge';

export interface LoginUser {
	id: string;
	username: string;
	staff_number: string | null;
	full_name: string;
	email: string;
	role: string;
	role_id: string | null;
	permissions: string[];
	permission_scopes?: Record<string, string>;
	department_id: string | null;
	must_change_password?: boolean;
	// Tài khoản quản trị chưa bật 2FA: grace = nhắc (kèm hạn), required = bị chặn
	twofa_state?: 'grace' | 'required' | null;
	twofa_deadline?: string | null;
}

export interface LoginResponse {
	user: LoginUser;
	access_token: string;
	device_token?: string;
}

export interface Requires2FAResponse {
	requires_2fa: true;
	pre_auth_token: string;
}

// Lỗi đăng nhập bị khóa tạm (sai mật khẩu nhiều lần / quá giới hạn theo IP) —
// kèm số giây còn lại để trang đăng nhập đếm ngược.
export class LoginLockedError extends Error {
	retryAfterSeconds: number;

	constructor(message: string, retryAfterSeconds: number) {
		super(message);
		this.retryAfterSeconds = retryAfterSeconds;
	}
}

// Server đang nghi bị dò mật khẩu (backend/src/utils/loginShield.js) thì trả 428
// kèm thử thách — trình duyệt tự giải rồi gửi lại, người dùng chỉ thấy đăng
// nhập chậm hơn một chút. Tối đa 2 lần (độ khó có thể tăng giữa 2 lượt gửi).
const MAX_CHALLENGE_ROUNDS = 2;

export async function loginApi(
	username: string,
	password: string,
	rememberMe = false,
	onVerifying?: () => void,
): Promise<LoginResponse | Requires2FAResponse> {
	let pow: { pow_token: string; pow_nonce: string } | undefined;
	let res: Response;
	let json;
	for (let round = 0; ; round++) {
		// Refresh token về trong cookie HttpOnly (Set-Cookie) — không có trong body.
		// remember_me: cookie sống 30 ngày thay vì mất khi đóng trình duyệt.
		res = await safeFetch(`${BASE_URL}/api/v1/auth/login`, {
			method: 'POST',
			credentials: 'same-origin',
			headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({
				username,
				password,
				device_token: getDeviceToken(username),
				remember_me: rememberMe,
				...pow,
			}),
		});
		json = await readJson(res);
		if (res.status !== 428 || json.code !== 'LOGIN_CHALLENGE' || round >= MAX_CHALLENGE_ROUNDS) break;
		onVerifying?.();
		const challenge = json.challenge as LoginChallenge;
		pow = { pow_token: challenge.token, pow_nonce: await solveChallenge(challenge) };
	}

	if (!res.ok || !json?.success) {
		const message = json?.message ?? 'Có lỗi xảy ra, vui lòng thử lại';
		if (json?.retry_after_seconds > 0) {
			throw new LoginLockedError(message, json?.retry_after_seconds);
		}
		throw new Error(message);
	}

	const data = json.data as LoginResponse | Requires2FAResponse;
	if ('device_token' in data && data.device_token) saveDeviceToken(username, data.device_token);
	return data;
}

export async function verify2FAApi(
	username: string,
	preAuthToken: string,
	code: string,
): Promise<LoginResponse> {
	const res = await safeFetch(`${BASE_URL}/api/v1/auth/2fa/verify`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({
			pre_auth_token: preAuthToken,
			code,
			device_token: getDeviceToken(username),
		}),
	});

	const json = await readJson(res);

	if (!res.ok || !json?.success) {
		const message = json?.message ?? 'Mã xác thực không đúng';
		if (json?.retry_after_seconds > 0) {
			throw new LoginLockedError(message, json?.retry_after_seconds);
		}
		throw new Error(message);
	}

	const data = json.data as LoginResponse;
	if (data.device_token) saveDeviceToken(username, data.device_token);
	return data;
}

export interface TwoFaSetup {
	secret: string;
	otpauth_uri: string;
}

export interface TwoFaStatus {
	enabled: boolean;
	/** Số mã khôi phục chưa dùng */
	backup_codes_remaining: number;
}

export async function get2FAStatusApi(accessToken: string): Promise<TwoFaStatus> {
	const res = await safeFetch(`${BASE_URL}/api/v1/auth/2fa/status`, {
		headers: { Authorization: `Bearer ${accessToken}` },
	});
	const json = await readJson(res);
	if (!res.ok || !json?.success) throw new Error(json?.message ?? 'Có lỗi xảy ra, vui lòng thử lại');
	return json.data as TwoFaStatus;
}

// Tạo lại bộ mã khôi phục (bộ cũ mất hiệu lực) — cần nhập lại mật khẩu VÀ
// code: mã 6 số từ ứng dụng xác thực hoặc 1 mã khôi phục còn hiệu lực.
export async function regenerateBackupCodesApi(
	accessToken: string,
	password: string,
	code: string,
): Promise<string[]> {
	const res = await safeFetch(`${BASE_URL}/api/v1/auth/2fa/backup-codes`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Authorization: `Bearer ${accessToken}`,
		},
		body: JSON.stringify({ password, code }),
	});
	const json = await readJson(res);
	if (!res.ok || !json?.success) throw new Error(json?.message ?? 'Có lỗi xảy ra, vui lòng thử lại');
	return json.data.backup_codes as string[];
}

// Thiết lập 2FA phải nhập lại mật khẩu (cả bước khởi tạo lẫn bước xác nhận).
export async function setup2FAApi(accessToken: string, password: string): Promise<TwoFaSetup> {
	const res = await safeFetch(`${BASE_URL}/api/v1/auth/2fa/setup`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Authorization: `Bearer ${accessToken}`,
		},
		body: JSON.stringify({ password }),
	});
	const json = await readJson(res);
	if (!res.ok || !json?.success) throw new Error(json?.message ?? 'Có lỗi xảy ra, vui lòng thử lại');
	return json.data as TwoFaSetup;
}

export interface TwoFaEnabled {
	/** Bộ mã khôi phục — server chỉ trả đúng 1 lần này */
	backup_codes: string[];
	/** Bật 2FA thu hồi mọi phiên cũ (kể cả access token đang dùng) và cấp token mới cho
	 * phiên này (refresh token đi trong cookie) — phải lưu lại, nếu không request sau bị 401. */
	access_token?: string;
}

// Bật 2FA — mã 6 số đầu tiên + mật khẩu.
export async function verifySetup2FAApi(
	accessToken: string,
	code: string,
	password: string,
): Promise<TwoFaEnabled> {
	const res = await safeFetch(`${BASE_URL}/api/v1/auth/2fa/verify-setup`, {
		method: 'POST',
		credentials: 'same-origin',
		headers: {
			'Content-Type': 'application/json',
			Authorization: `Bearer ${accessToken}`,
		},
		body: JSON.stringify({ code, password }),
	});
	const json = await readJson(res);
	if (!res.ok || !json?.success) throw new Error(json?.message ?? 'Mã xác thực không đúng');
	return {
		backup_codes: (json.data?.backup_codes as string[]) ?? [],
		access_token: json.data?.access_token as string | undefined,
	};
}

// code: mã 6 số từ ứng dụng xác thực hoặc 1 mã khôi phục
export async function disable2FAApi(
	accessToken: string,
	password: string,
	code: string,
): Promise<void> {
	const res = await safeFetch(`${BASE_URL}/api/v1/auth/2fa/disable`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Authorization: `Bearer ${accessToken}`,
		},
		body: JSON.stringify({ password, code }),
	});
	const json = await readJson(res);
	if (!res.ok || !json?.success) throw new Error(json?.message ?? 'Có lỗi xảy ra, vui lòng thử lại');
}

// Gọi server thu hồi phiên (refresh token nằm trong cookie HttpOnly — gọi lại được cả sau khi đã
// xóa dữ liệu phía trình duyệt). Lỗi mạng / 5xx thử lại 1 lần. true = server đã thu hồi.
async function revokeServerSession(): Promise<boolean> {
	for (let attempt = 0; attempt < 2; attempt++) {
		if (attempt) await new Promise((r) => setTimeout(r, 600));
		try {
			const res = await fetch(`${BASE_URL}/api/v1/auth/logout`, {
				method: 'POST',
				credentials: 'same-origin',
				headers: { 'Content-Type': 'application/json' },
				body: '{}',
			});
			if (res.ok) return true;
			if (res.status < 500) return false; // 4xx: thử lại cũng vậy
		} catch {
			// lỗi mạng — thử lại
		}
	}
	return false;
}

const LOGOUT_FAILED_MSG =
	'Chưa đăng xuất được trên máy chủ (lỗi kết nối) — phiên đăng nhập có thể vẫn còn hiệu lực trên trình duyệt này. Bấm "Thử lại" khi có mạng; máy dùng chung thì đóng hẳn trình duyệt.';

// Server chưa thu hồi được phiên: báo cho người dùng (toast lỗi không tự tắt) kèm nút "Thử lại",
// và tự thử lại một lần khi trình duyệt có mạng trở lại.
function reportLogoutFailure(): void {
	let done = false;
	const retry = async () => {
		if (done) return;
		if (await revokeServerSession()) {
			done = true;
			window.removeEventListener('online', onOnline);
			notify.success('Đã đăng xuất khỏi máy chủ');
		} else {
			showToast('error', LOGOUT_FAILED_MSG, { label: 'Thử lại', onClick: () => void retry() });
		}
	};
	const onOnline = () => void retry();
	window.addEventListener('online', onOnline, { once: true });
	showToast('error', LOGOUT_FAILED_MSG, { label: 'Thử lại', onClick: () => void retry() });
}

// Đăng xuất thật: server thu hồi phiên (refresh token trong cookie) và xóa
// cookie; sau đó mới xóa dữ liệu phía trình duyệt. Server lỗi / mất mạng vẫn xóa
// dữ liệu cục bộ — người dùng bấm đăng xuất thì luôn phải ra khỏi giao diện — nhưng
// BÁO cho người dùng và cho thử lại, vì cookie refresh còn hiệu lực trên máy dùng chung.
export async function logout(): Promise<void> {
	const revoked = await revokeServerSession();
	// Cache GET của apiClient chứa dữ liệu riêng của tài khoản này (việc cần làm,
	// thông báo…) — không để người đăng nhập tiếp theo trong cùng tab đọc được.
	invalidateApiCache();
	clearAuth();
	broadcastLogout();
	if (!revoked) reportLogoutFailure();
}

export async function logoutAllApi(accessToken: string): Promise<void> {
	const res = await safeFetch(`${BASE_URL}/api/v1/auth/logout-all`, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			Authorization: `Bearer ${accessToken}`,
		},
	});
	const json = await readJson(res);
	if (!res.ok || !json?.success) {
		throw new Error(json?.message ?? 'Có lỗi xảy ra, vui lòng thử lại');
	}
}

async function postPublic(path: string, body: object): Promise<string> {
	const res = await safeFetch(`${BASE_URL}/api/v1/auth/${path}`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
	});
	const json = await readJson(res);
	if (!res.ok || !json?.success) {
		const detail = json?.errors?.[0]?.message ?? json?.errors?.[0]?.msg;
		throw new Error(detail ?? json?.message ?? 'Có lỗi xảy ra, vui lòng thử lại');
	}
	return json?.message as string;
}

// Mã chống bot (useCaptcha — proof-of-work / Turnstile / reCAPTCHA) bắt buộc cho cả 2 bước.
export interface CaptchaFields {
	captcha_token: string;
	captcha_answer: string;
}

export const forgotPasswordApi = (username: string, captcha: CaptchaFields) =>
	postPublic('forgot-password', { username, ...captcha });

export const resetPasswordApi = (
	username: string,
	code: string,
	newPassword: string,
	captcha: CaptchaFields,
) => postPublic('reset-password', { username, code, new_password: newPassword, ...captcha });
