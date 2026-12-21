import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect } from 'react';
import { LAYOUT_SPREAD_MS, LAYOUT_STALE_MS } from '../../../layouts/hooks/useLayoutQueries';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import {
	getNotifications,
	getUnreadNotificationCount,
	markAllNotificationsRead,
	markNotificationRead,
	NOTIFICATIONS_CHANGED_EVENT,
	type Notification,
} from '../api/notificationApi';

const EMPTY: Notification[] = [];

/** Danh sách 50 bản mới nhất + số chưa đọc thật ở server (trước đây đếm trong 50 bản). */
const loadBell = async () => {
	const [res, unread] = await Promise.all([
		getNotifications({ limit: 50 }),
		getUnreadNotificationCount().catch(() => null),
	]);
	return { list: res.data, unread: unread ?? res.data.filter((n) => !n.is_read).length };
};

// Cache dùng chung giữa các lần dựng lại layout (mỗi lần chuyển trang) — xem
// layouts/hooks/useLayoutQueries.ts. Thông báo mới tới qua sự kiện realtime bên dưới.
const BELL_KEY = ['layout', 'bell'] as const;
type Bell = Awaited<ReturnType<typeof loadBell>>;

export function useNotifications() {
	const qc = useQueryClient();
	const { data, refetch } = useQuery({
		queryKey: BELL_KEY,
		queryFn: loadBell,
		staleTime: LAYOUT_STALE_MS,
	});
	const notifications = data?.list ?? EMPTY;
	const unreadCount = data?.unread ?? 0;

	const fetchAll = useCallback(async () => {
		await refetch();
	}, [refetch]);

	const patchBell = useCallback(
		(fn: (b: Bell) => Bell) => qc.setQueryData<Bell>(BELL_KEY, (prev) => (prev ? fn(prev) : prev)),
		[qc],
	);

	// Đánh dấu đã đọc ở trang Thông báo (hoặc chuông của layout khác) ⇒ cập nhật chấm chuông
	useEffect(() => {
		const onChanged = () => void fetchAll();
		window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
		return () => window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
	}, [fetchAll]);

	// 'notification': backend chưa phát (cần quyết định) — nghe sẵn để khi có thì chuông tự cập nhật
	useRealtimeUpdate(
		['topic', 'round', 'department', 'user', 'sign_request', 'notification'],
		fetchAll,
		LAYOUT_SPREAD_MS,
	);

	const markOne = useCallback(async (id: string) => {
		try {
			await markNotificationRead(id);
			patchBell((b) => ({
				list: b.list.map((n) => (n.id === id ? { ...n, is_read: true } : n)),
				unread: Math.max(0, b.unread - 1),
			}));
		} catch {
			// ignore
		}
	}, [patchBell]);

	const markAll = useCallback(async () => {
		try {
			await markAllNotificationsRead();
			patchBell((b) => ({ list: b.list.map((n) => ({ ...n, is_read: true })), unread: 0 }));
		} catch {
			// ignore
		}
	}, [patchBell]);

	return { notifications, unreadCount, markOne, markAll, refresh: fetchAll };
}
