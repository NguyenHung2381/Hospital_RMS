import { apiClient } from '../../../shared/api/axios';
import { seg } from '../../../shared/api/path';

/** Dữ liệu mất theo khi xóa khóa học + lý do chặn xóa (GET /courses/:id/delete-impact). */
export interface CourseDeleteImpact {
	id: string;
	name: string;
	enrollments: number;
	approved_enrollments: number;
	sessions: number;
	/** Buổi học có ngày ≤ hôm nay (giờ VN). */
	sessions_held: number;
	attendance_records: number;
	attendance_present: number;
	grades: number;
	can_delete: boolean;
	/** Câu giải thích vì sao không xóa được (giấy chứng nhận, CME, học phí, chốt sổ). */
	blockers: string[];
}

export const getCourseDeleteImpact = (id: string) =>
	apiClient.get<CourseDeleteImpact>(`/courses/${seg(id)}/delete-impact`);
