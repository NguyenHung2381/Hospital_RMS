import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

/**
 * Nhớ cách xem 1 danh sách (ô tìm, bộ lọc tại chỗ, trang, vị trí cuộn) theo từng mục lịch sử
 * (location.key): mở 1 dòng sang trang chi tiết rồi bấm quay lại (navigate(-1) / nút Back của
 * trình duyệt) thì danh sách hiện lại đúng như lúc rời đi. Mở danh sách từ menu là mục lịch sử
 * mới ⇒ bắt đầu từ đầu. Bộ lọc đã nằm trên URL thì không cần nhớ ở đây.
 *
 *   const saved = useSavedListView<View>('trainees');          // đọc 1 lần, trước khi dựng state
 *   const d = useList(…, saved?.view);
 *   useRememberListView('trainees', { …cách xem hiện tại }, saved, !d.isLoading);
 */

const STORAGE_KEY = 'rms:list-view';
// Chỉ giữ vài mục lịch sử gần nhất — đủ cho "quay lại", không phình sessionStorage
const MAX_ENTRIES = 12;

interface Saved<T> {
	view: T;
	scrollY: number;
}
type Store = Record<string, Saved<unknown> & { at: number }>;

const readStore = (): Store => {
	try {
		return JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}') as Store;
	} catch {
		return {};
	}
};

const entryKey = (ns: string, pathname: string, key: string) => `${ns}|${pathname}|${key}`;

export function useSavedListView<T>(ns: string): Saved<T> | null {
	const { pathname, key } = useLocation();
	// Chỉ đọc lúc dựng trang: về sau state của danh sách là nguồn đúng
	const [saved] = useState(() => (readStore()[entryKey(ns, pathname, key)] as Saved<T> | undefined) ?? null);
	return saved;
}

export function useRememberListView<T>(ns: string, view: T, saved: Saved<T> | null, ready: boolean) {
	const { pathname, key } = useLocation();
	const latest = useRef({ view, scrollY: 0 });
	useLayoutEffect(() => {
		latest.current.view = view;
	});

	// Ghi vị trí cuộn liên tục: lúc rời trang (cleanup) trang mới có thể đã đổi chiều cao
	useEffect(() => {
		const onScroll = () => {
			latest.current.scrollY = window.scrollY;
		};
		window.addEventListener('scroll', onScroll, { passive: true });
		return () => window.removeEventListener('scroll', onScroll);
	}, []);

	// Dữ liệu tải xong mới cuộn về chỗ cũ — trước đó trang chưa đủ cao
	const restored = useRef(false);
	useEffect(() => {
		if (restored.current || !ready) return;
		restored.current = true;
		if (saved?.scrollY) {
			window.scrollTo(0, saved.scrollY);
			latest.current.scrollY = saved.scrollY;
		}
	}, [ready, saved]);

	useEffect(() => {
		const id = entryKey(ns, pathname, key);
		// Cùng 1 object suốt vòng đời (chỉ đổi thuộc tính) — lúc dọn đọc được giá trị mới nhất
		const box = latest.current;
		return () => {
			try {
				const store = readStore();
				store[id] = { view: box.view, scrollY: box.scrollY, at: Date.now() };
				const keep = Object.entries(store)
					.sort((a, b) => b[1].at - a[1].at)
					.slice(0, MAX_ENTRIES);
				sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(keep)));
			} catch {
				// Trình duyệt chặn lưu trữ: chỉ mất phần nhớ cách xem, danh sách vẫn dùng bình thường
			}
		};
	}, [ns, pathname, key]);
}
