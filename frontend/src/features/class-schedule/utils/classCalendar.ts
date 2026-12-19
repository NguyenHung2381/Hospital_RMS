import { COLOR_PRESETS } from '../../schedule/types/schedule.type';
import type { CalDay } from '../../schedule/types/calendarView.type';
import { buildMonthWeeks } from '../../schedule/utils/calendarViewHelpers';
import { parseDate } from '../../../shared/utils/formatDate';
import type {
	CalendarSession,
	CourseMonthSummary,
	SessionEvent,
} from '../types/classSchedule.type';

export interface ClassMonthData {
	month: number;
	weeks: CalDay[][];
	sessionsByDay: Map<string, SessionEvent[]>;
	courseSummary: CourseMonthSummary[];
}

export const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;

/** Màu cố định theo mã khóa học — cùng 1 khóa luôn cùng màu ở mọi chế độ xem. */
export function courseColor(courseId: string): string {
	let h = 0;
	for (let i = 0; i < courseId.length; i++) h = (h * 31 + courseId.charCodeAt(i)) >>> 0;
	return COLOR_PRESETS[h % COLOR_PRESETS.length];
}

/**
 * Lịch của 1 khóa (nhúng trong trang khóa): mọi buổi cùng 1 khóa ⇒ tô theo khóa là 1 màu cả lịch,
 * không nói được gì. Tô theo tình trạng: đã học xám, chưa đặt giờ vàng (việc còn thiếu), sắp học xanh.
 */
export function sessionStatusColor(s: CalendarSession, now = new Date()): string {
	const end = new Date(`${s.session_date.slice(0, 10)}T${(s.end_time ?? '23:59').slice(0, 5)}:00`);
	if (end <= now) return '#5b6878';
	if (!s.start_time) return '#b45309';
	return '#08803d';
}

export type SessionColorFn = (s: CalendarSession) => string;
const byCourseColor: SessionColorFn = (s) => courseColor(s.course_id);

const ATTENDANCE_LABEL = { present: 'Có mặt', late: 'Muộn', absent: 'Vắng' } as const;

export const sessionTitle = (s: CalendarSession) =>
	`${s.subject_name || s.course_name}${s.attendance_status ? ` · ${ATTENDANCE_LABEL[s.attendance_status]}` : ''}`;

export const sessionTime = (s: CalendarSession) =>
	s.start_time ? `${s.start_time}${s.end_time ? `–${s.end_time}` : ''}` : '';

function buildSessionsByDay(sessions: CalendarSession[], colorOf: SessionColorFn): Map<string, SessionEvent[]> {
	const byDay = new Map<string, SessionEvent[]>();
	sessions.forEach((session) => {
		const d = parseDate(session.session_date);
		if (!d) return;
		const k = dayKey(d);
		if (!byDay.has(k)) byDay.set(k, []);
		byDay.get(k)!.push({ session, color: colorOf(session) });
	});
	// API đã sắp theo ngày + giờ bắt đầu; buổi chưa có giờ xếp cuối ngày
	byDay.forEach((list) =>
		list.sort((a, b) => (a.session.start_time ?? '99').localeCompare(b.session.start_time ?? '99')),
	);
	return byDay;
}

function summarizeMonth(sessions: CalendarSession[], year: number, m: number): CourseMonthSummary[] {
	const byCourse = new Map<string, CourseMonthSummary>();
	sessions.forEach((s) => {
		const d = parseDate(s.session_date);
		if (!d || d.getFullYear() !== year || d.getMonth() !== m) return;
		const cur = byCourse.get(s.course_id);
		if (cur) cur.count++;
		else byCourse.set(s.course_id, {
			course: { id: s.course_id, name: s.course_name },
			count:  1,
			color:  courseColor(s.course_id),
		});
	});
	return [...byCourse.values()].sort((a, b) => b.count - a.count);
}

/** 12 thẻ tháng cho chế độ Năm (chấm buổi học + tóm tắt số buổi theo khóa). */
export function computeClassMonths(
	sessions: CalendarSession[],
	year: number,
	colorOf: SessionColorFn = byCourseColor,
): ClassMonthData[] {
	const sessionsByDay = buildSessionsByDay(sessions, colorOf);
	return Array.from({ length: 12 }, (_, m) => ({
		month:         m,
		weeks:         buildMonthWeeks(year, m),
		sessionsByDay,
		courseSummary: summarizeMonth(sessions, year, m),
	}));
}
