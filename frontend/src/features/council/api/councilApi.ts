import { apiClient } from '../../../shared/api/axios';
import type {
	Council,
	CouncilForm,
	CouncilMember,
	CouncilSession,
	CouncilStatus,
	CouncilTopic,
	EligibleUser,
	SeatRole,
} from '../types/council.type';
import { seg } from '../../../shared/api/path';

export interface CouncilListParams {
	page?: number;
	limit?: number;
	round_id?: string;
	status?: CouncilStatus;
}

export interface CouncilStats {
	total: number;
	draft: number;
	finalized: number;
	topicSum: number;
}

interface CouncilListResponse {
	data: Council[];
	pagination: { page: number; limit: number; total: number };
	stats: CouncilStats;
}

export interface CreateCouncilPayload {
	round_id: string;
	name: string;
	specialty_group?: string | null;
	location?: string | null;
	defense_date?: string | null; // yyyy-mm-dd
}

export interface UpdateCouncilPayload extends Partial<CreateCouncilPayload> {
	status?: CouncilStatus;
}

export function formToPayload(form: CouncilForm): CreateCouncilPayload {
	return {
		round_id: form.round_id,
		name: form.name,
		specialty_group: form.specialty_group || null,
		location: form.location || null,
		defense_date: form.defense_date || null,
	};
}

export const getCouncils = (params?: CouncilListParams) => {
	const entries = Object.entries(params ?? {})
		.filter(([, v]) => v !== undefined && v !== '')
		.map(([k, v]) => [k, String(v)] as [string, string]);
	const qs = entries.length
		? '?' + new URLSearchParams(entries).toString()
		: '';
	return apiClient.get<CouncilListResponse>(`/councils${qs}`);
};

export const getCouncilById = (id: string) =>
	apiClient.get<Council>(`/councils/${seg(id)}`);

export const createCouncil = (payload: CreateCouncilPayload) =>
	apiClient.post<Council>('/councils', payload);

export const updateCouncil = (id: string, payload: UpdateCouncilPayload) =>
	apiClient.put<Council>(`/councils/${seg(id)}`, payload);

export const deleteCouncil = (id: string) =>
	apiClient.delete<null>(`/councils/${seg(id)}`);

export const addCouncilMember = (
	councilId: string,
	payload: { user_id?: string | null; external_reviewer_id?: string | null; role: SeatRole },
) => apiClient.post<CouncilMember>(`/councils/${seg(councilId)}/members`, payload);

export const updateCouncilMember = (
	councilId: string,
	memberId: string,
	payload: { user_id?: string | null; external_reviewer_id?: string | null; role?: SeatRole },
) =>
	apiClient.put<CouncilMember>(
		`/councils/${seg(councilId)}/members/${seg(memberId)}`,
		payload,
	);

export const removeCouncilMember = (councilId: string, memberId: string) =>
	apiClient.delete<null>(`/councils/${seg(councilId)}/members/${seg(memberId)}`);

export const getEligibleUsers = (
	councilId: string,
	search?: string,
	type: 'internal' | 'external' = 'internal',
) => {
	const qs = new URLSearchParams({ type });
	if (search) qs.set('search', search);
	return apiClient.get<EligibleUser[]>(
		`/councils/${seg(councilId)}/eligible-users?${qs.toString()}`,
	);
};

// ─── Topic assignment ───────────────────────────────────────────────────────
export const getUnassignedTopics = (roundId: string) =>
	apiClient.get<CouncilTopic[]>(
		`/councils/unassigned-topics?round_id=${encodeURIComponent(roundId)}`,
	);

export const assignCouncilTopics = (councilId: string, topicIds: string[]) =>
	apiClient.post<{ assigned: number }>(`/councils/${seg(councilId)}/topics`, {
		topic_ids: topicIds,
	});

export const unassignCouncilTopic = (councilId: string, topicId: string) =>
	apiClient.delete<null>(`/councils/${seg(councilId)}/topics/${seg(topicId)}`);

export const setCouncilTopicSession = (
	councilId: string,
	topicId: string,
	session: CouncilSession | null,
) =>
	apiClient.patch<null>(`/councils/${seg(councilId)}/topics/${seg(topicId)}`, {
		session,
	});

// ─── Ghế thay thế theo đề tài ────────────────────────────────────────────────
export const setCouncilSeatSubstitute = (
	councilId: string,
	topicId: string,
	role: SeatRole,
	userId: string,
) =>
	apiClient.put<null>(`/councils/${seg(councilId)}/topics/${seg(topicId)}/substitute`, {
		role,
		user_id: userId,
	});

export const removeCouncilSeatSubstitute = (
	councilId: string,
	topicId: string,
	role: SeatRole,
) =>
	apiClient.delete<null>(
		`/councils/${seg(councilId)}/topics/${seg(topicId)}/substitute/${seg(role)}`,
	);

// ─── Cổng đánh giá tiến độ của thành viên hội đồng ──────────────────────────
export type ProgressRating = 'on_track' | 'behind' | 'at_risk';

export const PROGRESS_RATING_LABELS: Record<ProgressRating, string> = {
	on_track: 'Đúng tiến độ',
	behind: 'Chậm tiến độ',
	at_risk: 'Nguy cơ không hoàn thành',
};

export interface ProgressReview {
	topic_id: string;
	user_id: string;
	role: SeatRole;
	progress_percent: number | null;
	rating: ProgressRating | null;
	comment: string | null;
	full_name: string | null;
}

export interface EvaluationFile {
	id: string;
	topic_id: string;
	file_name: string;
	file_url: string;
	file_size: number | null;
	created_by: string;
	uploaded_by_name: string | null;
	created_at: string;
}

export type Conclusion = 'pass' | 'fail' | 'revise';

export const CONCLUSION_LABELS: Record<Conclusion, string> = {
	pass: 'Đạt',
	fail: 'Không đạt',
	revise: 'Yêu cầu chỉnh sửa',
};

export interface TopicResult {
	topic_id: string;
	conclusion: Conclusion | null;
	general_comment: string | null;
	decided_by: string | null;
	decided_by_name: string | null;
	updated_at: string | null;
}

export interface ProgressTopic {
	id: string;
	my_role: SeatRole;
	title: string;
	session: CouncilSession | null;
	status: string;
	department_name: string | null;
	category_name: string | null;
	council_id: string;
	council_name: string;
	location: string | null;
	defense_date: string | null;
	/** 'finalized' ⇒ hội đồng đã chốt: server khóa đánh giá và kết luận */
	council_status?: string | null;
	round_name: string | null;
	round_year: number | null;
	reviews: ProgressReview[];
	evaluation_files: EvaluationFile[];
	minutes_files: EvaluationFile[];
	topic_files: EvaluationFile[];
	result: TopicResult | null;
}

export const getMyProgress = () =>
	apiClient.get<ProgressTopic[]>('/councils/my-progress');

/** Số đề tài user có ghế hội đồng — 0 nghĩa là không phải thành viên hội đồng nào. */
export const getMyProgressCount = () =>
	apiClient.get<{ count: number }>('/councils/my-progress/count');

export const saveProgressReview = (
	topicId: string,
	payload: {
		progress_percent: number | null;
		rating: ProgressRating | null;
		comment: string;
	},
) => apiClient.put<null>(`/councils/progress/${seg(topicId)}/review`, payload);

export const saveTopicResult = (
	topicId: string,
	payload: { conclusion: Conclusion | null; general_comment: string },
) => apiClient.put<null>(`/councils/progress/${seg(topicId)}/result`, payload);

export const uploadEvaluationFiles = (topicId: string, files: File[]) => {
	const form = new FormData();
	files.forEach((f) => form.append('files', f));
	return apiClient.postForm<{ batch_id: string; files_uploaded: number }>(
		`/councils/progress/${seg(topicId)}/files`,
		form,
	);
};

export const deleteEvaluationFile = (topicId: string, fileId: string) =>
	apiClient.delete<null>(`/councils/progress/${seg(topicId)}/files/${seg(fileId)}`);

export const uploadMinutesFiles = (topicId: string, files: File[]) => {
	const form = new FormData();
	files.forEach((f) => form.append('files', f));
	return apiClient.postForm<{ batch_id: string; files_uploaded: number }>(
		`/councils/progress/${seg(topicId)}/minutes`,
		form,
	);
};

export const deleteMinutesFile = (topicId: string, fileId: string) =>
	apiClient.delete<null>(`/councils/progress/${seg(topicId)}/minutes/${seg(fileId)}`);

export const uploadCommentImage = (topicId: string, file: File) => {
	const form = new FormData();
	form.append('image', file);
	return apiClient.postForm<{ url: string }>(
		`/councils/progress/${seg(topicId)}/comment-image`,
		form,
	);
};

// ─── Tự động phân công hội đồng ─────────────────────────────────────────────
export interface AutoAssignPayload {
	round_id: string;
	specialty_group: string | string[];
	min_size?: number;
	max_size?: number;
	// Giới hạn pool người ngoài viện được auto-fill vào ghế còn thiếu — bỏ
	// trống thì dùng cả danh bạ (mọi người ngoài viện cùng hệ chuyên môn).
	external_reviewer_ids?: string[];
}

export interface AutoAssignResult {
	councils_created: number;
	topics_assigned: number;
	warnings: string[];
	// Hệ lỗi khi lưu (đã rollback, chưa tạo gì) — các hệ khác vẫn đã lưu
	failed: { specialty_group: string; message: string }[];
}

export const autoAssignCouncils = (payload: AutoAssignPayload) =>
	apiClient.post<AutoAssignResult>('/councils/auto-assign', payload);

// ─── Nhập hội đồng từ file Excel lịch bảo vệ ────────────────────────────────
export interface ImportMatchedPerson {
	type: 'user' | 'external';
	id: string;
	full_name: string;
	department_name?: string | null;
	specialty_group?: string | null;
}

export interface ImportSeatPreview {
	role: SeatRole;
	raw_name: string;
	raw_dept: string;
	matched?: ImportMatchedPerson | null;
	error?: string;
	// Đã chọn được người nhưng còn mơ hồ (vd trùng tên chuyên gia ngoài viện)
	warning?: string;
}

export interface ImportTopicPreview {
	row: number;
	raw_title: string;
	session: CouncilSession | null;
	matched?: { id: string; title: string } | null;
	warning?: string;
	skip_assign?: boolean;
	// Ghế của dòng này lệch bộ gốc → ghế thay thế theo đề tài
	substitutes: ImportSeatPreview[];
}

export interface ImportCouncilPreview {
	name: string;
	location: string | null;
	specialty_group: string | null;
	duplicate: boolean;
	// Mã hội đồng đã có trong đợt với đúng bộ 5 người này (duplicate = true)
	duplicate_of?: string | null;
	// Số đề tài sẽ thực sự được gán (hội đồng mới) hoặc bổ sung (hội đồng đã có);
	// 0 ⇒ hội đồng này bị bỏ qua khi nhập
	topics_to_assign: number;
	seats: ImportSeatPreview[];
	topics: ImportTopicPreview[];
}

export interface ImportExcelResult {
	dry_run: boolean;
	councils?: ImportCouncilPreview[];
	topics_total?: number;
	topics_matched?: number;
	councils_created?: number;
	// Hội đồng đã có được bổ sung đề tài (bộ 5 người trùng)
	councils_extended?: number;
	topics_assigned?: number;
	warnings: string[];
}

export const downloadCouncilImportTemplate = (roundId: string) =>
	apiClient.postBlob('/councils/import-template', { round_id: roundId });

export const importCouncilsExcel = (
	roundId: string,
	file: File,
	dryRun: boolean,
) => {
	const form = new FormData();
	form.append('round_id', roundId);
	form.append('dry_run', dryRun ? '1' : '0');
	form.append('file', file);
	return apiClient.postForm<ImportExcelResult>('/councils/import-excel', form);
};

// ─── Xuất Excel lịch bảo vệ (theo mẫu chuẩn bệnh viện) ──────────────────────
export const exportCouncilSchedule = (payload: {
	round_id: string;
	fileName?: string;
	title?: string;
	subtitle?: string;
}) => apiClient.postBlob('/councils/export-excel', payload);

