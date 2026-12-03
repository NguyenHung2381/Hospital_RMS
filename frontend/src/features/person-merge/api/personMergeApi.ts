import { apiClient } from '../../../shared/api/axios';
import type {
	FieldChoice,
	MergeCandidateDetail,
	MergeListResponse,
	MergeReason,
	MergeResult,
	MergeStats,
	MergeStatus,
	Side,
} from '../types/personMerge.type';
import { seg } from '../../../shared/api/path';
import { queryString } from '@/shared/api/path';

export interface MergeListParams {
	status: MergeStatus;
	reason?: MergeReason | '';
	search?: string;
	page?: number;
	limit?: number;
}

export const getMergeCandidates = (p: MergeListParams) =>
	apiClient.get<MergeListResponse>(`/persons/merge-candidates${queryString({ ...p })}`);

export const getMergeStats = () => apiClient.get<MergeStats>('/persons/merge-candidates/stats');

export const getMergeCandidate = (id: number) =>
	apiClient.get<MergeCandidateDetail>(`/persons/merge-candidates/${seg(id)}`);

export const mergeCandidate = (id: number, body: { keep: Side; fields: FieldChoice; note?: string }) =>
	apiClient.post<MergeResult>(`/persons/merge-candidates/${seg(id)}/merge`, body);

export const rejectCandidate = (id: number, note?: string) =>
	apiClient.post<{ id: number; status: MergeStatus }>(`/persons/merge-candidates/${seg(id)}/reject`, { note });

export const reopenCandidate = (id: number) =>
	apiClient.post<{ id: number; status: MergeStatus }>(`/persons/merge-candidates/${seg(id)}/reopen`, {});
