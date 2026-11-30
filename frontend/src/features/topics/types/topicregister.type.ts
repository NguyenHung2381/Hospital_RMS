import type { CustomValues } from '@/shared/formConfig/types';
import type { ArticleType, MemberRole, TopicStatus } from './topic.type';

export interface PendingMember {
	id: string;
	ho_ten: string;
	staff_number: string;
	email?: string;
	phone_number?: string;
	chuc_vu: string;
	role: MemberRole;
	department_id?: string;
}

export interface RegisterForm {
	article_type: ArticleType;
	title: string;
	description: string;
	staff_number: string;
	round_id: string;
	category_id: string;
	department_id: string;
	doi: string;
	publish_date: string;
}

export interface PendingTopic {
	localId: string;
	article_type: ArticleType;
	title: string;
	description: string;
	staff_number: string;
	round_id: string;
	category_id: string;
	department_id: string;
	doi: string;
	publish_date: string;
	members: PendingMember[];
	attachments: File[];
	/** Giá trị trường tùy chỉnh (Cấu hình form) */
	custom: CustomValues;
	/**
	 * Mã đề tài đã tạo ở lần gửi trước mà phần sau (thành viên / tệp) còn lỗi — gửi lại
	 * thì không tạo đề tài nữa, chỉ lưu phần còn trong `members` / `attachments`.
	 */
	createdId?: string;
	/** Phần chưa lưu được ở lần gửi gần nhất, hiện cho người dùng */
	lastError?: string;
}

export interface MyTopic {
	id: string;
	title: string;
	status: TopicStatus;
	created_at: string;
}
