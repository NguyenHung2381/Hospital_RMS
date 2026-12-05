import { apiClient } from '../../../shared/api/axios';
import { seg } from '../../../shared/api/path';

/** Hồ sơ chương trình theo Phụ lục III Thông tư 32/2023/TT-BYT. */
export type DossierStatus = 'draft' | 'appraising' | 'issued' | 'suspended';
export type Committee = 'drafting' | 'appraisal';
export type DossierFileKind = 'consent' | 'appraisal_minutes' | 'issue_decision';

export interface DossierFile {
	id: string;
	file_name: string;
	file_url: string;
}

export interface CommitteeMember {
	id?: string;
	committee: Committee;
	role: string;
	user_id: string | null;
	full_name: string;
	position: string | null;
	qualification: string | null;
	review_file_id?: string | null;
	review_file_name?: string | null;
	review_file_url?: string | null;
}

export interface ChecklistItem {
	key: string;
	label: string;
	ok: boolean;
	hint: string;
}

export interface DossierFields {
	version: string | null;
	objectives: string | null;
	assessment_method: string | null;
	completion_criteria: string | null;
	lecturer_requirements: string | null;
	lecturer_min_degree: string | null;
	source_type: 'internal' | 'external' | null;
	source_org: string | null;
	consent_doc_no: string | null;
	consent_date: string | null;
	appraisal_date: string | null;
	appraisal_conclusion: string | null;
	appraisal_passed: boolean | null;
	issue_decision_no: string | null;
	issue_decision_date: string | null;
	needs_survey_id: string | null;
	needs_summary: string | null;
}

export interface ProgramDossier extends DossierFields {
	program_id: string;
	program_name: string;
	dossier_status: DossierStatus;
	status_label: string;
	published_at: string | null;
	needs_survey: { id: string; title: string; status: string } | null;
	files: Record<DossierFileKind, DossierFile | null>;
	members: CommitteeMember[];
	/** public_web: đăng lên trang công khai (khác is_public = học viên của khóa xem được) */
	documents: { id: string; title: string; public_web: boolean }[];
	doc_count: number;
	checklist: ChecklistItem[];
}

export const ROLE_LABEL: Record<Committee, Record<string, string>> = {
	drafting: { head: 'Tổ trưởng', deputy: 'Tổ phó', member: 'Thành viên' },
	appraisal: { chair: 'Chủ tịch', reviewer: 'Ủy viên phản biện', secretary: 'Thư ký', member: 'Ủy viên' },
};

/** Trình độ tối thiểu của giảng viên — khớp thang lecturerQualification ở backend. */
export const DEGREE_OPTIONS = [
	'Giáo sư',
	'Phó giáo sư',
	'Tiến sĩ',
	'Bác sĩ chuyên khoa II',
	'Thạc sĩ',
	'Bác sĩ chuyên khoa I',
	'Đại học',
	'Cao đẳng',
];

const base = (id: string) => `/training-programs/${seg(id)}/dossier`;

export const getDossier = (programId: string) => apiClient.get<ProgramDossier>(base(programId));

export const updateDossier = (programId: string, data: Partial<DossierFields>) =>
	apiClient.put<ProgramDossier>(base(programId), data);

export const setCommittee = (programId: string, committee: Committee, members: CommitteeMember[]) =>
	apiClient.put<ProgramDossier>(`${base(programId)}/committees/${committee}`, {
		// id: thành viên đã lưu — server giữ lại phiếu phản biện đã tải lên của người đó
		members: members.map(({ id, role, user_id, full_name, position, qualification }) => ({
			id,
			role,
			user_id,
			full_name,
			position,
			qualification,
		})),
	});

export const uploadDossierFile = (programId: string, kind: DossierFileKind, file: File) => {
	const form = new FormData();
	form.append('file', file);
	return apiClient.postForm<ProgramDossier>(`${base(programId)}/files/${kind}`, form);
};

export const uploadReviewFile = (programId: string, memberId: string, file: File) => {
	const form = new FormData();
	form.append('file', file);
	return apiClient.postForm<ProgramDossier>(`${base(programId)}/members/${seg(memberId)}/review-file`, form);
};

export const setDossierStatus = (programId: string, status: DossierStatus) =>
	apiClient.post<ProgramDossier>(`${base(programId)}/status`, { status });

export const setPublicDocuments = (programId: string, ids: string[]) =>
	apiClient.put<ProgramDossier>(`${base(programId)}/public-documents`, { ids });

export const setDossierPublished = (programId: string, published: boolean) =>
	apiClient.post<ProgramDossier>(`${base(programId)}/publish`, { published });
