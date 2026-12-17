import { apiClient } from '@/shared/api/axios';
import { seg } from '@/shared/api/path';
import type {
	MentorImportResult,
	MentorIssue,
	PracticeMentor,
	PracticeMentorFormData,
	PracticeMentorListResponse,
} from '../types/mentor.type';

export interface MentorListParams {
	page: number;
	limit: number;
	search?: string;
	department_id?: string;
	issue?: MentorIssue;
}

export const getPracticeMentors = (params: MentorListParams) => {
	const entries = Object.entries(params)
		.filter(([, v]) => v !== undefined && v !== '')
		.map(([k, v]) => [k, String(v)] as [string, string]);
	return apiClient.get<PracticeMentorListResponse>(`/practice-mentors?${new URLSearchParams(entries).toString()}`);
};

// Ô trống: khoa ⇒ theo khoa nhân sự, số năm / ghi chú ⇒ xoá
const toPayload = (form: PracticeMentorFormData) => ({
	department_id: form.department_id || null,
	experience_years: form.experience_years.trim() === '' ? null : Number(form.experience_years),
	note: form.note.trim() || null,
});

export const createPracticeMentor = (form: PracticeMentorFormData) =>
	apiClient.post<PracticeMentor>('/practice-mentors', { user_id: form.user_id, ...toPayload(form) });

export const updatePracticeMentor = (userId: string, form: PracticeMentorFormData) =>
	apiClient.put<PracticeMentor>(`/practice-mentors/${seg(userId)}`, toPayload(form));

export const deletePracticeMentor = (userId: string) => apiClient.delete<null>(`/practice-mentors/${seg(userId)}`);

/** Nhập Phụ lục 1. removeMissing: bỏ khỏi danh sách những NHD không có trong file. */
export const importPracticeMentorsExcel = (file: File, dryRun: boolean, removeMissing: boolean) => {
	const form = new FormData();
	form.append('dry_run', dryRun ? '1' : '0');
	if (removeMissing) form.append('remove_missing', '1');
	form.append('file', file);
	return apiClient.postForm<MentorImportResult>('/practice-mentors/import-excel', form);
};
