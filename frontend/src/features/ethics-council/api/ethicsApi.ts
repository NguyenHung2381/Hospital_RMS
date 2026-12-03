import { apiClient } from '@/shared/api/axios';
import { seg } from '@/shared/api/path';
import type {
	CertificateFileKind,
	CertificateFormData,
	DecisionFormData,
	EthicsCertificate,
	EthicsDecision,
	EthicsListParams,
	EthicsListResponse,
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

// ─── Quyết định Hội đồng ─────────────────────────────────────────────────────
export const getDecisions = (params: EthicsListParams) =>
	apiClient.get<EthicsListResponse<EthicsDecision>>(`/ethics/decisions?${query(params)}`);

export const createDecision = (form: DecisionFormData) =>
	apiClient.post<EthicsDecision>('/ethics/decisions', nullable(form));

export const updateDecision = (id: string, form: DecisionFormData) =>
	apiClient.put<EthicsDecision>(`/ethics/decisions/${seg(id)}`, nullable(form));

export const deleteDecision = (id: string) => apiClient.delete<null>(`/ethics/decisions/${seg(id)}`);

export const uploadDecisionFile = (id: string, file: File) =>
	apiClient.postForm<EthicsDecision>(`/ethics/decisions/${seg(id)}/file`, fileForm(file));

export const removeDecisionFile = (id: string) => apiClient.delete<EthicsDecision>(`/ethics/decisions/${seg(id)}/file`);

// ─── Giấy chứng nhận ─────────────────────────────────────────────────────────
const CERT_FILE_PATH: Record<CertificateFileKind, string> = {
	minutes: 'minutes-file',
	certificate: 'certificate-file',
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
