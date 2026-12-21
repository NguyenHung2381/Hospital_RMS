import { lazy, type ComponentType } from 'react';
import { reloadOnce } from '../../shared/utils/reloadOnce';
import { getStoredUser } from '../../shared/utils/storage';

type Portal = '/admin' | '/user' | '/hoc-vien';
const thunks: Array<{ portal: Portal; imp: () => Promise<unknown> }> = [];

/**
 * Như React.lazy; file trang bị cũ (vừa có bản mới) thì tải lại trang 1 lần. Có `portal`: ghi lại để
 * nạp nền cho người đang ở cổng đó (trang dùng chung nhiều cổng thì nạp khi mở, như React.lazy).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- giống chữ ký của React.lazy
export function lazyRoute<T extends ComponentType<any>>(
	imp: () => Promise<{ default: T }>,
	portal?: Portal,
) {
	if (portal) thunks.push({ portal, imp });
	return lazy(() =>
		imp().catch((err) => {
			if (reloadOnce()) return new Promise<never>(() => {}); // trang sắp tải lại, đừng nháy màn lỗi
			throw err;
		}),
	);
}

// Khi trình duyệt rảnh (sau render đầu) nạp sẵn chunk các trang của CỔNG ĐANG MỞ vào cache.
// Điều hướng tiếp theo không phải chờ dynamic import → Suspense (thanh 92%) gần như
// không xuất hiện. shortcut: nạp cả cổng 1 lần, cổng lớn thêm nhiều thì đổi sang nạp khi rê chuột.
// - Người bật tiết kiệm dữ liệu: không nạp nền.
// - Chỉ khi đã đăng nhập: khách mở form đăng ký công khai (thường trên điện thoại) không
//   cần ~100 chunk trang quản trị. Chưa đăng nhập thì chờ, đăng nhập xong mới nạp.
// - Tối đa PREFETCH_CONCURRENCY chunk cùng lúc: HTTP/1.1 chỉ 6 kết nối/origin (SSE giữ 1),
//   nạp dồn cả trăm chunk một lượt thì API của trang đang mở phải xếp hàng sau chúng.
const PREFETCH_CONCURRENCY = 2;
const LOGIN_RECHECK_MS = 15_000;
let prefetched = false;

function prefetchAll() {
	if (prefetched) return;
	if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData) return;
	const portal = (['/admin', '/user', '/hoc-vien'] as const).find((p) =>
		window.location.pathname.startsWith(p),
	);
	if (!getStoredUser() || !portal) {
		setTimeout(prefetchAll, LOGIN_RECHECK_MS);
		return;
	}
	prefetched = true;
	const queue = thunks.filter((t) => t.portal === portal).map((t) => t.imp);
	const worker = async (): Promise<void> => {
		for (let t = queue.shift(); t; t = queue.shift()) await t().catch(() => {});
	};
	for (let i = 0; i < PREFETCH_CONCURRENCY; i++) void worker();
}

export function prefetchRoutes() {
	const ric = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => void })
		.requestIdleCallback;
	if (ric) ric(prefetchAll, { timeout: 3000 });
	else setTimeout(prefetchAll, 2000);
}
