import { apiClient } from '../../../shared/api/axios';

/** Sổ cấp giấy chứng nhận toàn viện (TT 32/2023 Điều 9 khoản 4). */
export type CertificateSource = 'course' | 'seminar' | 'manual';

export interface CertificateRegisterRow {
	source: CertificateSource;
	source_label: string;
	ref_id: string;
	parent_id: string | null;
	cert_no: string;
	issue_date: string | null;
	full_name: string;
	dob: string | null;
	organization: string | null;
	activity: string | null;
	credits: number | null;
	status: 'active' | 'revoked';
	revoked_at: string | null;
	revoke_reason: string | null;
}

export interface CertificateRegisterFilter {
	year: number | '';
	source: CertificateSource | '';
	status: 'active' | 'revoked' | '';
	search: string;
}

const params = (f: CertificateRegisterFilter) => {
	const qs = new URLSearchParams();
	if (f.year) qs.set('year', String(f.year));
	if (f.source) qs.set('source', f.source);
	if (f.status) qs.set('status', f.status);
	if (f.search.trim()) qs.set('search', f.search.trim());
	return qs.toString();
};

export const getCertificateRegister = (f: CertificateRegisterFilter) =>
	apiClient.get<CertificateRegisterRow[]>(`/cme-certificates/register?${params(f)}`);

export const exportCertificateRegister = (f: CertificateRegisterFilter) =>
	apiClient.postBlob('/cme-certificates/register/export', {
		year: f.year || null,
		source: f.source || null,
		status: f.status || null,
		search: f.search.trim() || null,
	});
