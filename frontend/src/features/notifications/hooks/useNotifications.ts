import { useCallback, useEffect, useState } from 'react';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import {
	getNotifications,
	getUnreadNotificationCount,
	markAllNotificationsRead,
	markNotificationRead,
	NOTIFICATIONS_CHANGED_EVENT,
	type Notification,
} from '../api/notificationApi';

/** Danh sách 50 bản mới nhất + số chưa đọc thật ở server (trước đây đếm trong 50 bản). */
const loadBell = async () => {
	const [res, unread] = await Promise.all([
		getNotifications({ limit: 50 }),
		getUnreadNotificationCount().catch(() => null),
	]);
	return { list: res.data, unread: unread ?? res.data.filter((n) => !n.is_read).length };
};

export function useNotifications() {
	const [notifications, setNotifications] = useState<Notification[]>([]);
	const [unreadCount, setUnreadCount] = useState(0);

	const fetchAll = useCallback(async () => {
		try {
			const { list, unread } = await loadBell();
			setNotifications(list);
			setUnreadCount(unread);
		} catch {
			// ignore — user may not be logged in yet
		}
	}, []);

	useEffect(() => {
		loadBell()
			.then(({ list, unread }) => {
				setNotifications(list);
				setUnreadCount(unread);
			})
			.catch(() => {});
	}, []);

	// Đánh dấu đã đọc ở trang Thông báo (hoặc chuông của layout khác) ⇒ cập nhật chấm chuông
	useEffect(() => {
		const onChanged = () => void fetchAll();
		window.addEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
		return () => window.removeEventListener(NOTIFICATIONS_CHANGED_EVENT, onChanged);
	}, [fetchAll]);

	// 'notification': backend chưa phát (cần quyết định) — nghe sẵn để khi có thì chuông tự cập nhật
	useRealtimeUpdate(['topic', 'round', 'department', 'user', 'sign_request', 'notification'], fetchAll);

	const markOne = useCallback(async (id: string) => {
		try {
			await markNotificationRead(id);
			setNotifications((prev) =>
				prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)),
			);
			setUnreadCount((c) => Math.max(0, c - 1));
		} catch {
			// ignore
		}
	}, []);

	const markAll = useCallback(async () => {
		try {
			await markAllNotificationsRead();
			setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
			setUnreadCount(0);
		} catch {
			// ignore
		}
	}, []);

	return { notifications, unreadCount, markOne, markAll, refresh: fetchAll };
}
