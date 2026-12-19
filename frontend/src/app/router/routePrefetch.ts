import { lazy, type ComponentType } from 'react';
import { getStoredUser } from '../../shared/utils/storage';

const thunks: Array<() => Promise<unknown>> = [];

// Như React.lazy nhưng ghi lại thunk import để prefetch nền sau này.
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- giống chữ ký của React.lazy
export function lazyRoute<T extends ComponentType<any>>(imp: () => Promise<{ default: T }>) {
	thunks.push(imp);
	return lazy(imp);
}

// ponytail: khi trình duyệt rảnh (sau render đầu) nạp sẵn mọi chunk route vào cache.
// Điều hướng tiếp theo không phải chờ dynamic import → Suspense (thanh 92%) gần như
// không xuất hiện. Ceiling: tải nền ~250KB gzip 1 lần; nhiều route hơn thì đổi sang
// prefetch-on-hover từng link.
// - Chỉ khi đã đăng nhập: khách mở form đăng ký công khai (thường trên điện thoại) không
//   cần ~100 chunk trang quản trị. Chưa đăng nhập thì chờ, đăng nhập xong mới nạp.
// - Tối đa PREFETCH_CONCURRENCY chunk cùng lúc: HTTP/1.1 chỉ 6 kết nối/origin (SSE giữ 1),
//   nạp dồn cả trăm chunk một lượt thì API của trang đang mở phải xếp hàng sau chúng.
const PREFETCH_CONCURRENCY = 2;
const LOGIN_RECHECK_MS = 15_000;
let prefetched = false;

function prefetchAll() {
	if (prefetched) return;
	if (!getStoredUser()) {
		setTimeout(prefetchAll, LOGIN_RECHECK_MS);
		return;
	}
	prefetched = true;
	const queue = [...thunks];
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
