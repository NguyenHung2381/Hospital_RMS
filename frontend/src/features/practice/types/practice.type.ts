import type { PracticeRecordRow, RotationPhase, RotationResult } from '@/features/course/types/course.type';

/** Mã "chưa chọn chương trình" (backend practiceRecordService.NO_PROGRAM). */
export const NO_PROGRAM = 'none';

/** 1 vòng khoa của hồ sơ — 1 đoạn trên thanh tiến độ (GET /courses/practice-records?segments=1). */
export interface PracticeSegment {
	id: string;
	seq: number;
	round_title: string | null;
	department_id: string | null;
	department_name: string | null;
	start_date: string | null;
	end_date: string | null;
	duration_text: string | null;
	result: RotationResult;
	attempt_no: number;
	mentor_user_id: string | null;
	mentor_name: string | null;
	mentor_phone: string | null;
	phase: RotationPhase;
	notice_date: string | null;
}

export interface PracticeRecordWithSegments extends PracticeRecordRow {
	trainee_dob: string | null;
	trainee_qualification: string | null;
	progress_date: string | null;
	segments: PracticeSegment[];
}

/** Vân tay trên máy chấm công (GET /courses/practice-records/fingerprints); không có dòng = chưa có gì trên máy. */
export interface PracticeFingerprint {
	trainee_id: string;
	/** Số ngón đã lấy; 0 = chưa lấy. */
	fingers: number;
	/** Máy đã có mã của học viên (dù chưa có vân tay). */
	on_device: boolean;
	devices: string[];
}

export interface PracticeProgramRound {
	id: string;
	title: string;
	duration_value: number | null;
	duration_unit: 'day' | 'week' | 'month' | null;
	/** Tên các khoa được đi, cách nhau dấu phẩy (rỗng = không giới hạn). */
	departments: string;
}

export interface PracticeProgramCounts {
	total: number;
	/** Còn phải theo dõi: chờ duyệt + chưa xếp lịch + đang thực hành. */
	open: number;
	pending: number;
	unscheduled: number;
	practicing: number;
	completed: number;
	dropped: number;
	other: number;
	switch_soon: number;
	/** Đang thực hành, có vòng đã qua ngày kết thúc mà chưa đánh giá. */
	awaiting: number;
	ending: number;
	overdue: number;
	not_started: number;
}

/** Chương trình GPHN + mẫu vòng + số hồ sơ (GET /courses/practice-programs). */
export interface PracticeProgram {
	id: string;
	code: string | null;
	name: string;
	duration_value: number | null;
	duration_unit: 'day' | 'week' | 'month' | null;
	display_order: number;
	rounds: PracticeProgramRound[];
	counts: PracticeProgramCounts;
}

export interface PracticeReportProgram {
	id: string;
	code: string | null;
	name: string;
	practicing: number;
	started: number;
	completed: number;
	dropped: number;
}

export interface PracticeReportRow {
	id: string;
	practice_code: string | null;
	trainee_name: string;
	trainee_dob: string | null;
	trainee_qualification: string | null;
	program_id: string | null;
	program_code: string | null;
	program_name: string | null;
	start_date: string | null;
	end_date: string | null;
	sending_unit: string | null;
	stage: PracticeRecordRow['stage'];
	practicing: boolean;
	started: boolean;
	completed: boolean;
	dropped: boolean;
}

/** Báo cáo năm 01/10 năm trước → 30/09 (GET /courses/practice-report?year=). */
export interface PracticeReport {
	year: number;
	from: string;
	to: string;
	programs: PracticeReportProgram[];
	total: { practicing: number; started: number; completed: number; dropped: number };
	rows: PracticeReportRow[];
}
