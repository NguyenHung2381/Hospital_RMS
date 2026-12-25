import type { CustomValues } from '@/shared/formConfig';

export type ModalType = 'add' | 'edit' | 'delete' | null;

export interface Lecturer {
	id: string;
	user_id: string | null;
	user_full_name: string | null;
	username: string | null;
	staff_number: number | null;
	full_name: string;
	specialty: string | null;
	is_external: boolean;
	phone: string | null;
	email: string | null;
	is_active: boolean;
	created_at: string;
	/** Học hàm (GS, PGS) / học vị (TS, ThS, BS…) — nhập qua file Excel điền thông tin */
	academic_rank?: string | null;
	academic_degree?: string | null;
	/** DATE 'YYYY-MM-DD' */
	dob?: string | null;
	/** 'male' | 'female' | 'other' */
	gender?: string | null;
	// Hồ sơ CCHN của tài khoản liên kết (chỉ đọc)
	license_no: string | null;
	license_issued_date: string | null;
	license_issuing_authority: string | null;
	license_practice_scope: string | null;
	/** Trường tùy chỉnh (Cấu hình form 'lecturer') */
	custom?: CustomValues;
}

export interface LecturerFromStaffResult {
	created: Lecturer[];
	skipped: { user_id: string; full_name: string | null; reason: string }[];
	/** Lỗi hệ thống (không phải lý do nghiệp vụ) — chưa thêm được, cần thử lại. Máy chủ cũ không gửi. */
	failed?: { user_id: string; full_name: string | null; reason: string }[];
}

export interface LecturerFormData {
	full_name: string;
	specialty: string;
	is_external: boolean;
	phone: string;
	email: string;
	/** Có khi gửi từ LecturerFormModal ⇒ server kiểm theo Cấu hình form */
	custom?: CustomValues;
}

/** Số tiết giảng của 1 giảng viên ở 1 khóa (GET /lecturers/teaching-hours) */
export interface TeachingHoursRow {
	lecturer_id: string;
	lecturer_name: string;
	staff_number: number | null;
	is_external: boolean;
	course_id: string;
	course_name: string;
	/** Năm bắt đầu khóa */
	course_year: number;
	course_status: string;
	start_date: string | null;
	end_date: string | null;
	/** Số tiết khi dạy đủ các buổi đã xếp */
	planned_hours: number;
	/** Phần ứng với các buổi đã diễn ra */
	taught_hours: number;
}

export interface LecturerListResponse {
	data: Lecturer[];
	pagination: { page: number; limit: number; total: number };
}

export const EMPTY_FORM: LecturerFormData = {
	full_name: '',
	specialty: '',
	is_external: false,
	phone: '',
	email: '',
};
