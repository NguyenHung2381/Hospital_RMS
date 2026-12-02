import { ROTATION_PHASE_LABEL, type RotationPhase } from '@/features/course/types/course.type';
import { formatDateVN } from '@/shared/utils/formatDate';

/** Đủ thông tin để vẽ 1 đoạn — dùng chung cho PracticeSegment (danh sách) và EnrollmentRotation (hồ sơ). */
export interface BarSegment {
	id: string;
	round_title: string | null;
	department_name: string | null;
	start_date: string | null;
	end_date: string | null;
	phase: RotationPhase;
	mentor_name?: string | null;
}

/** Tên khoa ngắn để ghi trên đoạn: bỏ chữ "Khoa" đầu. */
export const segmentName = (g: Pick<BarSegment, 'department_name' | 'round_title'>) =>
	(g.department_name || g.round_title || 'Chưa chọn khoa').replace(/^\s*khoa\s+/i, '');

export const segmentLabel = (g: BarSegment) =>
	`${segmentName(g)} · ${g.start_date ? `${formatDateVN(g.start_date)} – ${formatDateVN(g.end_date)}` : 'chưa có ngày'} · ${ROTATION_PHASE_LABEL[g.phase]}${g.mentor_name ? ` · NHD ${g.mentor_name}` : ''}`;
