import { TRAINEE_HOME } from '../../../app/router/authHelpers';
import { formatDateRange } from '@/shared/utils/formatDate';
import type { MyEnrolledCourse } from '../../portal/api/meApi';

/** "16/11/2026 → 20/11/2026"; thiếu 1 đầu thì "Từ 16/11/2026" / "Đến …" (không để "16/11/2026 – …"). */
export const dateRange = (a: string | null, b: string | null) => formatDateRange(a, b) ?? 'Chưa xếp lịch';

/** Thời gian học của mình: khóa GPHN mở liên tục theo hồ sơ thực hành, khóa thường theo khóa. */
export const courseDates = (
	c: Pick<MyEnrolledCourse, 'is_rolling' | 'practice_start' | 'practice_end' | 'start_date' | 'end_date'>,
) => (c.is_rolling ? dateRange(c.practice_start ?? null, c.practice_end ?? null) : dateRange(c.start_date, c.end_date));

export const coursePath = (id: string, tab?: string) =>
	`${TRAINEE_HOME}/khoa-hoc/${id}${tab ? `?tab=${tab}` : ''}`;
