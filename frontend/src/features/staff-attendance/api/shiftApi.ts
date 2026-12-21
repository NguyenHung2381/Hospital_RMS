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

/** Khung giờ của 2 dấu trong 1 ca ('HH:mm'): dấu 1 = vào, dấu 2 = ra */
export interface ShiftMarks {
	in_from: string;
	in_to: string;
	out_from: string;
	/** Ca trực: cùng ngày, hoặc tới 05:00 sáng hôm sau ('00:00' = nửa đêm). */
	out_to: string;
}
export type MarkErrors = Partial<Record<'mark1' | 'mark2', string>>;

/** Ca trực — cấu hình riêng, không xếp lịch: dấu 2 rơi vào khung của ca này là ngày trực. */
export interface DutyRule extends ShiftMarks {
	/** Du di đi muộn (phút). */
	grace_min: number;
}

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

export const dutyApi = {
	get: () => apiClient.get<DutyRule>(`${BASE}/duty`),
	update: (data: DutyRule) => apiClient.put<DutyRule>(`${BASE}/duty`, data),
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

const toHHmm = (min: number) => {
	const m = ((min % 1440) + 1440) % 1440;
	return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};
/** Số phút từ giờ a tới giờ b (qua nửa đêm thì sang ngày sau) */
const minutesBetween = (a: string, b: string) => (toMinutes(b) - toMinutes(a) + 1440) % 1440;

type ShiftTimes = Pick<WorkShift, 'start_time' | 'end_time' | 'checkin_before_min' | 'checkout_after_min'>;

/** Ca lưu giờ vào / ra + số phút được chấm sớm / muộn ⇔ khung dấu 1 kết thúc ở giờ vào, dấu 2 bắt đầu ở giờ ra */
export const shiftMarks = (s: ShiftTimes): ShiftMarks => ({
	in_from: toHHmm(toMinutes(s.start_time) - s.checkin_before_min),
	in_to: s.start_time,
	out_from: s.end_time,
	out_to: toHHmm(toMinutes(s.end_time) + s.checkout_after_min),
});
export const marksToShift = (w: ShiftMarks): ShiftTimes => ({
	start_time: w.in_to,
	end_time: w.out_from,
	checkin_before_min: minutesBetween(w.in_from, w.in_to),
	checkout_after_min: minutesBetween(w.out_from, w.out_to),
});
/** Khung dài nhất backend nhận (validateShift) */
export const MARK_MAX_MIN = 720;

/** Khớp backend utils/dutySettings.js ('HH:mm' so sánh được như chuỗi) */
export const dutyMarkErrors = (w: ShiftMarks): MarkErrors => {
	const e: MarkErrors = {};
	if (!w.in_from || !w.in_to) e.mark1 = 'Vui lòng nhập đủ khung giờ dấu 1';
	else if (w.in_from < '05:00') e.mark1 = 'Dấu 1 sớm nhất 05:00';
	else if (w.in_to <= w.in_from) e.mark1 = 'Giờ kết thúc dấu 1 phải sau giờ bắt đầu';
	if (!w.out_from || !w.out_to) e.mark2 = 'Vui lòng nhập đủ khung giờ dấu 2';
	else if (w.out_from <= w.in_to) e.mark2 = 'Dấu 2 phải sau khung giờ dấu 1';
	else if (w.out_to > '05:00' && w.out_to <= w.out_from) e.mark2 = 'Giờ kết thúc dấu 2 phải sau giờ bắt đầu, muộn nhất 05:00 hôm sau';
	return e;
};

/** Ca trong ngày kéo qua giờ bắt đầu trực ⇒ ngày học viên có mặt ở ca đó không ghi ca trực (backend assignDuty) */
export const shiftsCoveringDuty = (shifts: WorkShift[], dutyFrom: string) =>
	shifts.filter((s) => s.is_active && (s.end_time <= s.start_time || s.end_time > dutyFrom));
