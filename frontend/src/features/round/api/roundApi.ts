import { apiClient } from '../../../shared/api/axios';
import type {
	DeadlineType,
	LevelOption,
	ResearchRound,
	RoundDeadline,
	RoundForm,
	RoundStatus,
	RoundType,
	SupplementField,
} from '../types/round.type';
import { seg } from '../../../shared/api/path';

export interface RoundListParams {
	page?: number;
	limit?: number;
	year?: number;
	status?: RoundStatus;
	public_token?: string;
}

interface RoundListResponse {
	data: ResearchRound[];
	pagination: { page: number; limit: number; total: number };
}

export interface CreateRoundPayload {
	name: string;
	year: number;
	round_number: number;
	round_type_id: string;
	start_date: string; // yyyy-mm-dd
	end_date: string; // yyyy-mm-dd
	status?: RoundStatus;
	level_ids?: string[];
	/** Mốc thời gian tạo cùng lúc với đợt (giai đoạn đánh số theo thứ tự). */
	deadlines?: DeadlinePayload[];
}

export interface UpdateRoundPayload {
	name?: string;
	year?: number;
	round_number?: number;
	round_type_id?: string;
	start_date?: string; // yyyy-mm-dd
	end_date?: string; // yyyy-mm-dd
	status?: RoundStatus;
	level_ids?: string[];
}

export interface DeadlinePayload {
	name: string;
	start_date?: string | null; // yyyy-mm-dd
	deadline_date: string; // yyyy-mm-dd
	deadline_type?: DeadlineType | null;
	/** Chỉ gửi khi deadline_type === 'supplement'. */
	supplement_fields?: SupplementField[] | null;
}

/**
 * Lưu 1 mốc: 'create' = chỉ thêm (số mốc đã có ⇒ 409, không ghi đè mốc người khác vừa tạo);
 * 'update' = chỉ sửa mốc đang có (không còn ⇒ 404).
 */
export type DeadlineSavePayload = DeadlinePayload & { mode: 'create' | 'update' };

/**
 * Số mốc cho lần "Thêm": nối sau mốc lớn nhất; đã dùng tới mốc 9 (giới hạn) thì lấp số trống
 * nhỏ nhất (vd. đã xóa mốc 4). null = đủ 9 mốc.
 */
export const nextDeadlinePhase = (deadlines: { phase: number }[], max = 9): number | null => {
	const used = new Set(deadlines.map((d) => d.phase));
	const top = Math.max(0, ...used);
	if (top < max) return top + 1;
	for (let p = 1; p <= max; p++) if (!used.has(p)) return p;
	return null;
};

// dd/mm/yyyy → yyyy-mm-dd
function toApiDate(s: string): string {
	if (!s) return '';
	const [d, m, y] = s.split('/');
	return `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

export function formToPayload(form: RoundForm): CreateRoundPayload {
	return {
		name: form.name,
		year: form.year,
		round_number: form.round_number,
		round_type_id: form.round_type_id,
		start_date: toApiDate(form.start_date),
		end_date: toApiDate(form.end_date),
		status: form.status,
		level_ids: form.level_ids,
		// Chỉ có khi tạo mới — khi sửa, mốc được quản lý ở tab "Cài đặt".
		...(form.deadlines.length
			? {
					deadlines: form.deadlines.map((d) => ({
						name: d.name,
						start_date: d.start_date ? toApiDate(d.start_date) : null,
						deadline_date: toApiDate(d.deadline_date),
						deadline_type: d.deadline_type ?? null,
						supplement_fields:
							d.deadline_type === 'supplement'
								? (d.supplement_fields ?? null)
								: null,
					})),
				}
			: {}),
	};
}

export const getRounds = (params?: RoundListParams) => {
	const entries = Object.entries(params ?? {})
		.filter(([, v]) => v !== undefined && v !== '')
		.map(([k, v]) => [k, String(v)] as [string, string]);
	const qs = entries.length
		? '?' + new URLSearchParams(entries).toString()
		: '';
	return apiClient.get<RoundListResponse>(`/research-rounds${qs}`);
};

export const createRound = (payload: CreateRoundPayload) =>
	apiClient.post<ResearchRound>('/research-rounds', payload);

export const updateRound = (id: string, payload: UpdateRoundPayload) =>
	apiClient.put<ResearchRound>(`/research-rounds/${seg(id)}`, payload);

export const deleteRound = (id: string) =>
	apiClient.delete<null>(`/research-rounds/${seg(id)}`);

export const getRoundTypes = () =>
	apiClient
		.get<{ data: RoundType[]; pagination: unknown }>('/round-types?limit=0')
		.then((res) => res.data);

// ─── Cấp độ đề tài ─────────────────────────────────────────────────────────────
export const getAllLevels = () =>
	apiClient
		.get<{ data: LevelOption[] }>('/levels?limit=0')
		.then((res) => res.data);

/** Cấp độ mặc định của loại đợt — gợi ý sẵn khi tạo đợt. */
export const getRoundTypeLevelIds = (roundTypeId: string) =>
	apiClient.get<string[]>(`/round-types/${seg(roundTypeId)}/levels`);

// ─── Deadline API ──────────────────────────────────────────────────────────────
export const getDeadlines = (roundId: string) =>
	apiClient.get<RoundDeadline[]>(`/research-rounds/${seg(roundId)}/deadlines`);

export const upsertDeadline = (
	roundId: string,
	phase: number,
	payload: DeadlineSavePayload,
) =>
	apiClient.post<RoundDeadline>(
		`/research-rounds/${seg(roundId)}/deadlines/${seg(phase)}`,
		payload,
	);

export const deleteDeadline = (roundId: string, phase: number) =>
	apiClient.delete<null>(`/research-rounds/${seg(roundId)}/deadlines/${seg(phase)}`);
