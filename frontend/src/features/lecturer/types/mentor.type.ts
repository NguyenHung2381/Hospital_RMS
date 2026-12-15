/** Người hướng dẫn thực hành (GET /practice-mentors) — 1 dòng / 1 nhân sự */
export interface PracticeMentor {
	user_id: string;
	staff_number: number | null;
	full_name: string;
	is_active: boolean;
	/** Khoa hướng dẫn đã ghi riêng (Phụ lục 1); null = theo khoa nhân sự */
	mentor_department_id: string | null;
	/** Khoa hướng dẫn hiệu lực (khoa riêng, trống thì khoa nhân sự) */
	department_id: string | null;
	department_name: string | null;
	staff_department_id: string | null;
	staff_department_name: string | null;
	experience_years: number | null;
	note: string | null;
	qualification: string | null;
	license_no: string | null;
	issued_date: string | null;
	practice_scope: string | null;
	adjusted_scope: string | null;
	/** Số học viên đang kèm hôm nay */
	load_today: number;
}

export interface PracticeMentorListResponse {
	data: PracticeMentor[];
	pagination: { page: number; limit: number; total: number };
	/** Số học viên tối đa 1 NHD kèm cùng lúc (cấu hình PRACTICE_MENTOR_MAX_TRAINEES) */
	max_load: number;
}

export interface PracticeMentorFormData {
	user_id: string;
	/** '' = theo khoa nhân sự */
	department_id: string;
	experience_years: string;
	note: string;
}

export type MentorIssue = '' | 'dept_diff' | 'inactive' | 'no_license';

export interface MentorImportRow {
	row: number;
	user_id: string;
	staff_number: number;
	full_name: string;
	status: 'new' | 'changed';
	department_name: string | null;
	staff_department_name: string | null;
	experience_years: number | null;
	changes: { field: 'department' | 'experience_years'; old: string | number | null; new: string | number | null }[];
	warnings: string[];
}

export interface MentorImportResult {
	dry_run: boolean;
	summary: { total: number; new: number; changed: number; unchanged: number; removed: number; skipped: number };
	rows?: MentorImportRow[];
	removed: { user_id: string; staff_number: number; full_name: string; department_name: string | null }[] | number;
	written?: number;
	skipped: { row: number; staff_no: string; full_name: string; reason: string }[];
	warnings: string[];
}
