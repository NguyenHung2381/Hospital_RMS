import { apiClient } from '@/shared/api/axios';
import {
	LICENSE_FIELDS,
	type LicenseImportResult,
	type StaffLicense,
	type StaffLicenseFormData,
	type StaffLicenseListResponse,
	type StaffMentor,
} from '../types/staffLicense.type';
import { seg } from '../../../shared/api/path';

export interface StaffLicenseListParams {
	page: number;
	limit: number;
	search?: string;
	department_id?: string;
	has_license?: string;
	mentor_eligible?: string;
	practitioner_title?: string;
}

export const getStaffLicenses = (params: StaffLicenseListParams) => {
	const entries = Object.entries(params)
		.filter(([, v]) => v !== undefined && v !== '')
		.map(([k, v]) => [k, String(v)] as [string, string]);
	return apiClient.get<StaffLicenseListResponse>(`/staff-licenses?${new URLSearchParams(entries).toString()}`);
};

// Ô để trống → null (xóa giá trị cũ)
const toPayload = (form: StaffLicenseFormData) => ({
	...Object.fromEntries(LICENSE_FIELDS.map((f) => [f, form[f].trim() || null])),
	mentor_eligible: form.mentor_eligible,
	practitioner_title: form.practitioner_title || null,
	field_ids: form.field_ids,
});

export const createStaffLicense = (form: StaffLicenseFormData) =>
	apiClient.post<StaffLicense>('/staff-licenses', { user_id: form.user_id, ...toPayload(form) });

export const updateStaffLicense = (id: string, form: StaffLicenseFormData) =>
	apiClient.put<StaffLicense>(`/staff-licenses/${seg(id)}`, toPayload(form));

export const deleteStaffLicense = (id: string) => apiClient.delete<null>(`/staff-licenses/${seg(id)}`);

// expected: mã các thay đổi đã xem trước (changes[].token) — khi xác nhận, máy chủ chỉ ghi
// đúng những thay đổi này, trường bị người khác sửa sau lúc xem trước được giữ nguyên.
// markMentor: file là danh sách người hướng dẫn thực hành đủ điều kiện (Phụ lục 1) ⇒ đánh dấu
// mọi nhân sự khớp là NHD đủ điều kiện.
export const downloadStaffLicenseTemplate = () => apiClient.postBlob('/staff-licenses/import-template', {});

export const importStaffLicensesExcel = (file: File, dryRun: boolean, expected?: string[], markMentor = false) => {
	const form = new FormData();
	form.append('dry_run', dryRun ? '1' : '0');
	if (markMentor) form.append('mark_mentor', '1');
	if (expected) form.append('expected', JSON.stringify(expected));
	form.append('file', file);
	return apiClient.postForm<LicenseImportResult>('/staff-licenses/import-excel', form);
};

export interface MentorSearchParams {
	search?: string;
	department_id?: string;
	licensed_only?: boolean;
	limit?: number;
}

// Tìm người hướng dẫn thực hành / nhân sự có CCHN (gõ MNV, tên hoặc số CCHN)
export const searchMentors = ({ licensed_only, ...rest }: MentorSearchParams = {}) => {
	const entries = Object.entries({ ...rest, licensed_only: licensed_only ? '1' : undefined })
		.filter(([, v]) => v !== undefined && v !== '')
		.map(([k, v]) => [k, String(v)] as [string, string]);
	return apiClient.get<StaffMentor[]>(`/staff-licenses/mentors?${new URLSearchParams(entries).toString()}`);
};
