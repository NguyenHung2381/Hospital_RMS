import { apiClient } from '@/shared/api/axios';
import { TRAINING_TYPE, type Course } from '@/features/course/types/course.type';
import type { PracticeProgram, PracticeRecordWithSegments, PracticeReport } from '../types/practice.type';

/** Chương trình GPHN + mẫu vòng + số hồ sơ theo giai đoạn / mốc. */
export const getPracticePrograms = () => apiClient.get<PracticeProgram[]>('/courses/practice-programs');

/** Hồ sơ của 1 chương trình (hoặc NO_PROGRAM), kèm các vòng để vẽ thanh tiến độ. */
export const getProgramRecords = (programId: string) =>
	apiClient.get<PracticeRecordWithSegments[]>(
		`/courses/practice-records?${new URLSearchParams({ program_id: programId, segments: '1' }).toString()}`,
	);

/** Báo cáo năm báo cáo `year` (01/10 năm trước → 30/09); bỏ trống = năm đang chạy. */
export const getPracticeReport = (year?: number) =>
	apiClient.get<PracticeReport>(`/courses/practice-report${year ? `?year=${year}` : ''}`);

export const exportPracticeReport = (year: number) => apiClient.postBlob('/courses/practice-report/export', { year });

/** Hồ sơ của MỌI chương trình kèm các vòng (thẻ "Tất cả"). */
export const getAllPracticeRecords = () =>
	apiClient.get<PracticeRecordWithSegments[]>('/courses/practice-records?segments=1');

/** Đợt đăng ký GPHN = 1 khóa GPHN: thời gian nhận đăng ký + các chương trình được mở + link/QR. */
export interface RegistrationRoundInput {
	name: string;
	/** Nhận đăng ký liên tục (không giới hạn ngày). */
	is_rolling: boolean;
	enrollment_start_date: string | null;
	enrollment_end_date: string | null;
	/** Hiện trên trang đăng ký công khai (tắt = ngừng nhận). */
	is_public_registration: boolean;
	program_ids: string[];
}

/** Tạo / sửa đợt — gửi thẳng các cột của khóa (không qua Cấu hình form khóa học). */
export const saveRegistrationRound = (id: string | null, data: Partial<RegistrationRoundInput>) =>
	id
		? apiClient.put<Course>(`/courses/${encodeURIComponent(id)}`, data)
		: apiClient.post<Course>('/courses', { ...data, training_type_id: TRAINING_TYPE.GPHN, status: 'draft' });
