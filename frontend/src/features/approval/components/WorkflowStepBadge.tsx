import { useQuery } from '@tanstack/react-query';
import { Badge } from '@/shared/components';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { getTopicWorkflowStatus } from '../api/approval';

interface WorkflowStepBadgeProps {
	topicId: string;
}

// Đề tài đang chờ duyệt theo quy trình nhiều bước: hiện đang ở bước mấy ("Bước 2/3 · Giám đốc
// duyệt"). Không bật quy trình (API trả null) hoặc lỗi tải ⇒ không hiện gì — đường duyệt 1 bước.
export function WorkflowStepBadge({ topicId }: WorkflowStepBadgeProps) {
	const { data, refetch } = useQuery({
		queryKey: ['workflows', 'status', 'topics', topicId],
		queryFn: () => getTopicWorkflowStatus(topicId),
		staleTime: 30_000,
		retry: false,
	});
	// Bước giữa chỉ phát sự kiện workflow_instance (đề tài chưa đổi trạng thái)
	useRealtimeUpdate(['topic', 'workflow_instance'], () => {
		void refetch();
	});

	if (!data || !data.total_steps) return null;
	if (data.status === 'approved' || data.status === 'rejected') {
		return <Badge tone='gray'>Quy trình duyệt đã kết thúc</Badge>;
	}
	const stepNo = data.status === 'in_progress' ? (data.current_step ?? 1) : 1;
	const step = data.steps.find((s) => s.step_order === stepNo);
	return (
		<Badge tone='blue'>
			Bước {stepNo}/{data.total_steps}
			{step?.name ? ` · ${step.name}` : ''}
		</Badge>
	);
}
