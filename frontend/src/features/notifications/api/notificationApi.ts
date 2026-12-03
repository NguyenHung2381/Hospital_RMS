import { apiClient } from '../../../shared/api/axios';
import { seg } from '../../../shared/api/path';

export interface Notification {
	id: string;
	type: string;
	title: string;
	message: string | null;
	ref_id: string | null;
	ref_type: string | null;
	is_read: boolean;
	created_at: string;
}

/** 1 hàng = 1 lượt gửi (gộp mọi người nhận cùng batch_id). */
export interface AdminNotification {
	batch_key: string;
	type: string;
	title: string;
	message: string | null;
	ref_id: string | null;
	ref_type: string | null;
	created_at: string;
	recipient_count: number;
	read_count: number;
}

export interface NotificationRecipient {
	user_id: string;
	full_name: string;
	username: string;
	is_read: boolean;
}

export interface NotifListResponse {
	data: Notification[];
	pagination: { page: number; limit: number; total: number };
}

export interface AdminNotifListResponse {
	data: AdminNotification[];
	pagination: { page: number; limit: number; total: number };
}

export interface SendNotificationPayload {
	type: string;
	title: string;
	message?: string;
	ref_id?: string;
	ref_type?: string;
	target_type: 'all' | 'department' | 'users';
	target_ids?: string[];
}

function toQS(params: object): string {
	const entries = Object.entries(params)
		.filter(([, v]) => v !== undefined && v !== '')
		.map(([k, v]) => [k, String(v)] as [string, string]);
	return entries.length ? `?${new URLSearchParams(entries)}` : '';
}

export const getNotifications = (params?: {
	page?: number;
	limit?: number;
	unread_only?: boolean;
	/** Chỉ lấy các loại này (gửi dạng "a,b") */
	types?: string[];
	/** Bỏ các loại này */
	exclude_types?: string[];
}) => {
	const { types, exclude_types, ...rest } = params ?? {};
	return apiClient.get<NotifListResponse>(
		`/notifications${toQS({
			...rest,
			types: types?.length ? types.join(',') : undefined,
			exclude_types: exclude_types?.length ? exclude_types.join(',') : undefined,
		})}`,
	);
};

/** Phát sau khi đánh dấu đã đọc ở bất kỳ đâu (trang Thông báo, chuông) — chuông của layout
 *  (useNotifications) nghe để cập nhật chấm đỏ / số chưa đọc. */
export const NOTIFICATIONS_CHANGED_EVENT = 'rms:notifications-changed';
const announceChanged = <T,>(p: Promise<T>) =>
	p.then((r) => {
		window.dispatchEvent(new Event(NOTIFICATIONS_CHANGED_EVENT));
		return r;
	});

export const markNotificationRead = (id: string) =>
	announceChanged(apiClient.put<null>(`/notifications/${seg(id)}/read`, {}));

export const markAllNotificationsRead = () => announceChanged(apiClient.put<null>('/notifications/read-all', {}));

/** Số thông báo chưa đọc thật (đếm ở server, không giới hạn 50 bản như danh sách). */
export const getUnreadNotificationCount = () =>
	apiClient.get<{ count: number }>('/notifications/unread-count').then((r) => Number(r.count) || 0);

export const sendNotification = (payload: SendNotificationPayload) =>
	apiClient.post<{ sent: number }>('/notifications/send', payload);

export const adminGetNotifications = (params?: {
	page?: number;
	limit?: number;
	type?: string;
	search?: string;
}) => {
	return apiClient.get<AdminNotifListResponse>(`/notifications/admin${toQS(params ?? {})}`);
};

export const getBatchRecipients = (batchKey: string) =>
	apiClient.get<NotificationRecipient[]>(
		`/notifications/admin/${seg(batchKey)}/recipients`,
	);

export const deleteNotificationBatch = (batchKey: string) =>
	apiClient.delete<null>(`/notifications/admin/batch/${seg(batchKey)}`);
