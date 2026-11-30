export interface TrainingKpi {
	open_courses: number;
	total_courses: number;
	total_trainees: number;
	total_lecturers: number;
	pending_enrollments: number;
	certificates_issued: number;
	certificates_expiring: number;
	trainees_this_year: number;
	sessions_next_7_days: number;
}

export interface TopFullCourse {
	id: string;
	name: string;
	capacity: number;
	approved_count: number;
	fill_rate: number;
}

export type ActiveCourseStatus = 'in_progress' | 'enrolling' | 'upcoming';

export interface ActiveCourse {
	id: string;
	name: string;
	status: ActiveCourseStatus;
	start_date: string | null;
	end_date: string | null;
	enrollment_end_date: string | null;
	is_rolling: boolean;
	training_type_name: string | null;
	approved_count: number;
	pending_count: number;
}

export interface TrainingStats {
	kpi: TrainingKpi;
	/** Tối đa 8 khóa mỗi trạng thái — tổng số thật nằm ở courses_by_status. */
	active_courses?: ActiveCourse[];
	top_full_courses: TopFullCourse[];
	trainees_by_type: { name: string; cnt: number }[];
	enrollment_trend: { month: string; cnt: number }[];
	courses_by_status: { status: string; cnt: number }[];
}
