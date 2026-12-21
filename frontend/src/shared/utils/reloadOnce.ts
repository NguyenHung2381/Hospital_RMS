// Chunk cũ sau khi có bản mới: tải lại trang là lấy được. Nhưng chỉ 1 lần mỗi phút — mất mạng hay
// máy chủ thiếu file thật thì tải lại mãi không giúp gì, để trang báo lỗi hiện ra.
const KEY = 'chunk-reload-at';
const WINDOW_MS = 60_000;

/** true = đang tải lại trang; false = vừa tải lại rồi, nơi gọi báo lỗi như thường. */
export function reloadOnce(): boolean {
	try {
		if (Date.now() - Number(sessionStorage.getItem(KEY)) < WINDOW_MS) return false;
		sessionStorage.setItem(KEY, String(Date.now()));
	} catch {
		return false; // không ghi nhớ được thì không tải lại, tránh lặp vô hạn
	}
	window.location.reload();
	return true;
}
