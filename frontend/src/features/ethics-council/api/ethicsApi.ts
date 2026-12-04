import { apiClient } from '@/shared/api/axios';
import { seg } from '@/shared/api/path';
import type {
	CertificateFileKind,
	CertificateFormData,
	DecisionFormData,
	EthicsCertificate,
	EthicsDecision,
	EthicsInvitation,
	EthicsListParams,
	EthicsListResponse,
	EthicsProcedure,
	InvitationFormData,
	ProcedureFormData,
	TopicOption,
} from '../types/ethics.type';

const query = (params: object) =>
	new URLSearchParams(
		Object.entries(params)
			.filter(([, v]) => v !== undefined && v !== '')
			.map(([k, v]) => [k, String(v)] as [string, string]),
	).toString();

// Ô để trống → null (xóa giá trị cũ)
const nullable = <T extends object>(form: T) =>
	Object.fromEntries(Object.entries(form).map(([k, v]) => [k, typeof v === 'string' ? v.trim() || null : v]));

const fileForm = (file: File) => {
	const form = new FormData();
	form.append('file', file);
	return form;
};

// ─── Danh mục 1 file: Quyết định, Thư mời họp, Quy trình ─────────────────────
/** API chung của danh mục chỉ có 1 file đính kèm (/ethics/<path>, /ethics/<path>/:id/file) */
const singleFileCatalog = <T, F extends object>(path: string) => ({
	list: (params: EthicsListParams) => apiClient.get<EthicsListResponse<T>>(`/ethics/${path}?${query(params)}`),
	create: (form: F) => apiClient.post<T>(`/ethics/${path}`, nullable(form)),
	update: (id: string, form: F) => apiClient.put<T>(`/ethics/${path}/${seg(id)}`, nullable(form)),
	remove: (id: string) => apiClient.delete<null>(`/ethics/${path}/${seg(id)}`),
	uploadFile: (id: string, file: File) => apiClient.postForm<T>(`/ethics/${path}/${seg(id)}/file`, fileForm(file)),
	removeFile: (id: string) => apiClient.delete<T>(`/ethics/${path}/${seg(id)}/file`),
});

export const decisionApi = singleFileCatalog<EthicsDecision, DecisionFormData>('decisions');
export const invitationApi = singleFileCatalog<EthicsInvitation, InvitationFormData>('invitations');
export const procedureApi = singleFileCatalog<EthicsProcedure, ProcedureFormData>('procedures');
export type SingleFileCatalogApi<T, F extends object> = ReturnType<typeof singleFileCatalog<T, F>>;

// ─── Giấy chứng nhận ─────────────────────────────────────────────────────────
const CERT_FILE_PATH: Record<CertificateFileKind, string> = {
	minutes: 'minutes-file',
	certificate: 'certificate-file',
	research: 'research-file',
};

export const getCertificates = (params: EthicsListParams) =>
	apiClient.get<EthicsListResponse<EthicsCertificate>>(`/ethics/certificates?${query(params)}`);

export const createCertificate = (form: CertificateFormData) =>
	apiClient.post<EthicsCertificate>('/ethics/certificates', nullable(form));

export const updateCertificate = (id: string, form: CertificateFormData) =>
	apiClient.put<EthicsCertificate>(`/ethics/certificates/${seg(id)}`, nullable(form));

export const deleteCertificate = (id: string) => apiClient.delete<null>(`/ethics/certificates/${seg(id)}`);

export const uploadCertificateFile = (id: string, kind: CertificateFileKind, file: File) =>
	apiClient.postForm<EthicsCertificate>(`/ethics/certificates/${seg(id)}/${CERT_FILE_PATH[kind]}`, fileForm(file));

export const removeCertificateFile = (id: string, kind: CertificateFileKind) =>
	apiClient.delete<EthicsCertificate>(`/ethics/certificates/${seg(id)}/${CERT_FILE_PATH[kind]}`);

export const searchEthicsTopics = (search: string) =>
	apiClient.get<TopicOption[]>(`/ethics/topic-options?${query({ search })}`);
