import { apiClient } from '../../../shared/api/axios';
import { seg } from '../../../shared/api/path';
import type { EnrollmentEvent, ProgressStatus } from '../types/course.type';

/** Tab Học viên của khóa — thao tác hàng loạt trên người đã chọn + lịch sử 1 lượt ghi danh. */

export interface BulkProgressResult {
	updated: number;
	/** Không phải người đã duyệt / đã đúng tiến độ đó */
	skipped: number;
	failed: { id: string; name: string; error: string }[];
}

export const bulkEnrollmentProgress = (
	courseId: string,
	enrollmentIds: string[],
	data: { progress_status: ProgressStatus; progress_date?: string | null; progress_reason?: string | null },
) =>
	apiClient.post<BulkProgressResult>(`/courses/${seg(courseId)}/enrollments/bulk-progress`, {
		enrollment_ids: enrollmentIds,
		...data,
	});

export interface NotifyResult {
	sent: number;
	/** Tên người không có email */
	no_email: string[];
}

export const notifyEnrollments = (courseId: string, enrollmentIds: string[], subject: string, message: string) =>
	apiClient.post<NotifyResult>(`/courses/${seg(courseId)}/enrollments/notify`, {
		enrollment_ids: enrollmentIds,
		subject,
		message,
	});

export interface RemindResult {
	sent: number;
	/** Đã được nhắc trong ~20 giờ qua — không nhắc lại */
	recent: number;
	no_email: string[];
	/** Không cần nhắc (đã đủ hồ sơ / không có bản khai / không còn chờ duyệt) */
	not_needed: number;
}

export const remindEnrollmentDossier = (courseId: string, enrollmentIds: string[]) =>
	apiClient.post<RemindResult>(`/courses/${seg(courseId)}/enrollments/remind-dossier`, {
		enrollment_ids: enrollmentIds,
	});

export const getEnrollmentEvents = (enrollmentId: string) =>
	apiClient.get<EnrollmentEvent[]>(`/courses/enrollments/${seg(enrollmentId)}/events`);
