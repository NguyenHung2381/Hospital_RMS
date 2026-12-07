import { apiClient } from '@/shared/api/axios';
import type { AttendanceMode } from '@/shared/utils/attendanceMode';

/** 1 = Thứ 2 … 7 = Chủ nhật. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

/** Ca làm. end_time <= start_time = qua đêm; bằng nhau = 24 giờ. */
export interface WorkShift {
	id: number;
	name: string;
	code: string;
	color: string | null;
	start_time: string;
	end_time: string;
	/** Được điểm danh vào sớm nhất trước giờ vào (phút). */
	checkin_before_min: number;
	/** Được điểm danh ra muộn nhất sau giờ ra (phút). */
	checkout_after_min: number;
	/** Du di đi muộn/về sớm (phút). */
	grace_min: number;
	is_active: boolean;
}
export type ShiftInput = Omit<WorkShift, 'id'>;

export type PatternDays = Record<Weekday, number[]>;
export interface ShiftPattern {
	id: number;
	name: string;
	days: PatternDays;
	is_default: boolean;
	/** Số khóa học (chưa hủy) gán mẫu này. */
	course_count: number;
	/** Loại hình đào tạo dùng mẫu này làm mặc định (cách nhau dấu phẩy). */
	training_type_names: string | null;
}
export type PatternInput = Pick<ShiftPattern, 'name' | 'days' | 'is_default'>;

/** Khóa học để gán mẫu ca tuần. */
export interface PatternCourse {
	id: string;
	name: string;
	start_date: string | null;
	end_date: string | null;
	is_rolling: boolean;
	shift_pattern_id: number | null;
	training_type_name: string | null;
	/** Mẫu của loại hình — khóa chưa gán mẫu riêng thì dùng mẫu này. */
	type_shift_pattern_id: number | null;
	/** Kiểu chấm công thực tế của khóa (khóa → loại hình → mặc định). */
	attendance_mode: AttendanceMode;
	/** Đã qua ngày kết thúc. */
	ended: boolean;
	trainee_count: number;
}

export const WEEKDAYS: { value: Weekday; label: string; long: string }[] = [
	{ value: 1, label: 'T2', long: 'Thứ 2' },
	{ value: 2, label: 'T3', long: 'Thứ 3' },
	{ value: 3, label: 'T4', long: 'Thứ 4' },
	{ value: 4, label: 'T5', long: 'Thứ 5' },
	{ value: 5, label: 'T6', long: 'Thứ 6' },
	{ value: 6, label: 'T7', long: 'Thứ 7' },
	{ value: 7, label: 'CN', long: 'Chủ nhật' },
];

/** Màu gợi ý cho ca (nền nhạt + chữ đậm cùng tông). */
export const SHIFT_COLORS = ['blue', 'green', 'amber', 'purple', 'pink', 'teal', 'red', 'gray'] as const;

const BASE = '/staff-attendance';

export const shiftApi = {
	list: () => apiClient.get<WorkShift[]>(`${BASE}/shifts`),
	create: (data: ShiftInput) => apiClient.post<WorkShift>(`${BASE}/shifts`, data),
	update: (id: number, data: ShiftInput) => apiClient.put<WorkShift>(`${BASE}/shifts/${id}`, data),
	remove: (id: number) => apiClient.delete<null>(`${BASE}/shifts/${id}`),
};

export const patternApi = {
	list: () => apiClient.get<ShiftPattern[]>(`${BASE}/patterns`),
	create: (data: PatternInput) => apiClient.post<ShiftPattern>(`${BASE}/patterns`, data),
	update: (id: number, data: PatternInput) => apiClient.put<ShiftPattern>(`${BASE}/patterns/${id}`, data),
	remove: (id: number) => apiClient.delete<null>(`${BASE}/patterns/${id}`),
	courses: () => apiClient.get<PatternCourse[]>(`${BASE}/patterns/courses`),
	setCourses: (id: number, courseIds: string[]) => apiClient.put<null>(`${BASE}/patterns/${id}/courses`, { course_ids: courseIds }),
};

// ─── Tiện ích hiển thị ───────────────────────────────────────

const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Độ dài ca (phút), khớp backend utils/attendanceShift.durationMin. */
export const durationMin = (s: Pick<WorkShift, 'start_time' | 'end_time'>) => {
	const d = toMinutes(s.end_time) - toMinutes(s.start_time);
	return d > 0 ? d : d + 1440;
};

export const describeDuration = (s: Pick<WorkShift, 'start_time' | 'end_time'>) => {
	const m = durationMin(s);
	const text = `${Math.floor(m / 60)}h${m % 60 ? String(m % 60).padStart(2, '0') : ''}`;
	if (m === 1440) return '24 giờ';
	return toMinutes(s.end_time) <= toMinutes(s.start_time) ? `${text} · qua đêm` : text;
};
