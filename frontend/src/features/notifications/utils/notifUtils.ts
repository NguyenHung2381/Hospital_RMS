import { relativeStamp } from '../../../shared/utils/formatDate';
import type { Notification as ApiNotif } from '../api/notificationApi';
import type { NotifCategory } from '../types/notification.type';

export interface Notif {
	id: string;
	type: NotifCategory;
	title: string;
	desc: string;
	time: string;
	read: boolean;
}

export const NOTIF_TYPE_MAP: Record<string, NotifCategory> = {
	topic_approved: 'approval',
	topic_rejected: 'approval',
	topic_submitted: 'approval',
	topic_supplement_requested: 'approval',
	supplement_opened: 'approval',
	supplement_closed: 'approval',
	deadline_reminder: 'warning',
	practice_rotation: 'warning',
	practice_completed: 'system',
	warning: 'warning',
	member_added: 'topic',
	account_granted: 'system',
	leave_request_submitted: 'approval',
	leave_request_reviewed: 'approval',
	tuition_submitted: 'approval',
	tuition_confirmed: 'approval',
	tuition_rejected: 'warning',
	tuition_bank_unmatched: 'approval',
	broadcast: 'system',
	sign_request: 'approval',
	sign_request_completed: 'approval',
	sign_request_rejected: 'warning',
	sign_request_cancelled: 'system',
	signing_account: 'system',
};

/**
 * Điều kiện lọc phía server cho 1 danh mục. "Hệ thống" còn gồm mọi loại chưa khai báo
 * (toNotif xếp chúng vào system), nên lọc bằng cách loại các loại thuộc danh mục khác.
 */
export function categoryTypeFilter(category: NotifCategory): { types?: string[]; exclude_types?: string[] } {
	const entries = Object.entries(NOTIF_TYPE_MAP);
	if (category === 'system') return { exclude_types: entries.filter(([, c]) => c !== 'system').map(([t]) => t) };
	return { types: entries.filter(([, c]) => c === category).map(([t]) => t) };
}

export function toNotif(n: ApiNotif): Notif {
	return {
		id: n.id,
		type: NOTIF_TYPE_MAP[n.type] ?? 'system',
		title: n.title,
		desc: n.message ?? '',
		time: relativeStamp(n.created_at),
		read: n.is_read,
	};
}
