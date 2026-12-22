import type { AttendanceMode } from '@/shared/utils/attendanceMode';
import type { TrainingMethod } from '@/shared/utils/attendanceMethods';

/** Nhóm trang danh mục: NCKH (/admin/categories…) và Đào tạo (/admin/trainee-types…). */
export type CatalogGroup = 'research' | 'training';

export type CatalogTab =
	| 'categories'
	| 'levels'
	| 'round-types'
	| 'trainee-types'
	| 'training-forms'
	| 'training-types'
	| 'hospital-training-topics'
	| 'seminar-event-types'
	| 'professional-fields'
	| 'practice-forms'
	| 'sending-units'
	| 'trainee-document-types';

export type ModalType = 'add' | 'edit' | 'delete' | null;

export interface CatalogItem {
	id: string;
	name: string;
	description: string | null;
	created_at: string;
	/** Tab "Phân loại": ký hiệu đứng đầu mã đề tài; thiếu thì chưa đăng ký được đề tài */
	abbr?: string | null;
	/** Tab "Loại giấy tờ": loại khóa (training_types.id) bắt buộc nộp, cách nhau dấu phẩy */
	required_for_types?: string | null;
	display_order?: number;
	/** Tab "Loại hình đào tạo": kiểu chấm công + mẫu ca tuần mặc định của khóa thuộc loại hình */
	attendance_mode?: AttendanceMode;
	shift_pattern_id?: number | null;
	/** Phương thức điểm danh được phép ('qr,device'); null = mọi phương thức đang bật trên hệ thống */
	attendance_methods?: string | null;
}

export interface CatalogFormData {
	name: string;
	description: string;
	/** Chỉ tab "Phân loại". */
	abbr?: string;
	/** Chỉ dùng cho tab "Loại đợt": danh sách cấp độ được phép. */
	level_ids?: string[];
	/** Chỉ tab "Loại giấy tờ": mã tự đặt (lúc thêm), loại khóa bắt buộc, thứ tự. */
	id?: string;
	required_for_types?: string | null;
	display_order?: number;
	/** Chỉ tab "Loại hình đào tạo". */
	attendance_mode?: AttendanceMode;
	shift_pattern_id?: number | null;
	attendance_methods?: TrainingMethod[];
}

export interface LevelOption {
	id: string;
	name: string;
}

export interface CatalogListResponse {
	data: CatalogItem[];
	pagination: { page: number; limit: number; total: number };
}
