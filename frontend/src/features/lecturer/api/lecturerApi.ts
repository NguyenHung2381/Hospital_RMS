import { apiClient } from '../../../shared/api/axios';
import type {
	Lecturer,
	LecturerFormData,
	LecturerFromStaffResult,
	LecturerListResponse,
	TeachingHoursRow,
} from '../types/lecturer.type';
import { seg } from '../../../shared/api/path';

export interface LecturerListParams {
	page?: number;
	limit?: number;
	search?: string;
	active_only?: boolean | string;
}

// Không truyền params → giữ hành vi cũ: lấy toàn bộ giảng viên (kể cả đã vô hiệu hóa).
export const getLecturers = (params?: LecturerListParams) => {
	const merged = { limit: 0, active_only: 'false', ...params };
	const entries = Object.entries(merged)
		.filter(([, v]) => v !== undefined && v !== '')
		.map(([k, v]) => [k, String(v)] as [string, string]);
	return apiClient.get<LecturerListResponse>(`/lecturers?${new URLSearchParams(entries).toString()}`);
};

export const getTeachingHours = () => apiClient.get<TeachingHoursRow[]>('/lecturers/teaching-hours');

export const createLecturer = (form: LecturerFormData) =>
	apiClient.post<Lecturer>('/lecturers', {
		full_name: form.full_name,
		specialty: form.specialty || null,
		is_external: form.is_external,
		phone: form.phone || null,
		email: form.email || null,
		...(form.custom ? { custom: form.custom, form_variant: 'admin' } : {}),
	});

export const updateLecturer = (id: string, form: LecturerFormData) =>
	apiClient.put<Lecturer>(`/lecturers/${seg(id)}`, {
		full_name: form.full_name,
		specialty: form.specialty || null,
		is_external: form.is_external,
		phone: form.phone || null,
		email: form.email || null,
		...(form.custom ? { custom: form.custom, form_variant: 'admin' } : {}),
	});

/** Trường giảng viên ghi được từ file Excel điền thông tin (PUT chỉ đổi trường có gửi). */
export interface LecturerExcelFields {
	full_name?: string;
	specialty?: string;
	is_external?: boolean;
	phone?: string;
	email?: string;
	academic_rank?: string;
	academic_degree?: string;
	/** 'YYYY-MM-DD' */
	dob?: string;
	gender?: string;
}
/** Nhập file Excel: dòng không có Mã GV ⇒ tạo mới */
export const createLecturerFromExcel = (data: LecturerExcelFields & { full_name: string }) =>
	apiClient.post<Lecturer>('/lecturers', { is_external: false, ...data });
/** Nhập file Excel: dòng có Mã GV ⇒ chỉ cập nhật ô đã điền (ô trống giữ nguyên dữ liệu cũ) */
export const patchLecturer = (id: string, data: LecturerExcelFields) =>
	apiClient.put<Lecturer>(`/lecturers/${seg(id)}`, data);

// Thêm giảng viên từ nhân sự — thông tin lấy từ tài khoản và hồ sơ CCHN
export const createLecturersFromStaff = (userIds: string[]) =>
	apiClient.post<LecturerFromStaffResult>('/lecturers/from-staff', { user_ids: userIds });

export const deleteLecturer = (id: string) => apiClient.delete<null>(`/lecturers/${seg(id)}`);
