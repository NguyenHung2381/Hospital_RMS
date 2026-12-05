import { apiClient } from '../../../shared/api/axios';
import { seg } from '../../../shared/api/path';

/** Thông báo cơ sở cập nhật kiến thức y khoa liên tục — Phụ lục IV TT 32/2023 (khoản 5 Điều 9). */
export type NoticeRecipients = 'moh' | 'moh_doh';

export interface CmeNotice {
	id: string;
	notice_no: string | null;
	notice_date: string;
	recipients: NoticeRecipients;
	recipients_label: string;
	facility_name: string | null;
	facility_address: string | null;
	facility_phone: string | null;
	head_name: string | null;
	lecturers_summary: string | null;
	capability: string | null;
	management: string | null;
	sent_at: string | null;
	note: string | null;
	program_ids: string[];
	program_names: string;
	signed_file_name: string | null;
	signed_file_url: string | null;
	evidence_file_name: string | null;
	evidence_file_url: string | null;
}

export interface CmeNoticeForm {
	notice_no: string;
	notice_date: string;
	recipients: NoticeRecipients;
	facility_name: string;
	facility_address: string;
	facility_phone: string;
	head_name: string;
	lecturers_summary: string;
	capability: string;
	management: string;
	sent_at: string;
	note: string;
	program_ids: string[];
}

export const RECIPIENT_OPTIONS: { id: NoticeRecipients; label: string }[] = [
	{ id: 'moh', label: 'Bộ Y tế (cơ sở thuộc Bộ)' },
	{ id: 'moh_doh', label: 'Bộ Y tế và Sở Y tế (cơ sở thuộc Sở quản lý)' },
];

export const getCmeNotices = () => apiClient.get<CmeNotice[]>('/cme-notices');

export const createCmeNotice = (data: CmeNoticeForm) => apiClient.post<CmeNotice>('/cme-notices', data);

export const updateCmeNotice = (id: string, data: Partial<CmeNoticeForm>) =>
	apiClient.put<CmeNotice>(`/cme-notices/${seg(id)}`, data);

export const deleteCmeNotice = (id: string) => apiClient.delete<null>(`/cme-notices/${seg(id)}`);

export const uploadCmeNoticeFile = (id: string, kind: 'signed' | 'evidence', file: File) => {
	const form = new FormData();
	form.append('file', file);
	return apiClient.postForm<CmeNotice>(`/cme-notices/${seg(id)}/files/${kind}`, form);
};

export const downloadCmeNoticePdf = (id: string) => apiClient.postBlob(`/cme-notices/${seg(id)}/pdf`, {});

export const getLecturerSuggestion = () =>
	apiClient.get<{ text: string }>('/cme-notices/lecturer-suggestion').then((r) => r.text);
