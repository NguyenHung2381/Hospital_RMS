import { confirmDialog } from '../../../shared/components/Dialog';
import { notify } from '../../../shared/utils/feedback';
import { submitTopic } from '../../topics/api/topicApi';
import type { Topic } from '../../topics/types/topic.type';

/** Hỏi xác nhận rồi nộp lại đề tài đang "Yêu cầu bổ sung". Trả true khi đã nộp. */
export async function resubmitTopic(topic: Topic, pendingFileCount: number): Promise<boolean> {
	const ok = await confirmDialog({
		title: 'Nộp lại đề tài?',
		message: pendingFileCount
			? `Còn ${pendingFileCount} file đã chọn nhưng chưa tải lên — các file này sẽ không có trong hồ sơ nộp lại.`
			: `Đề tài "${topic.title}" sẽ chuyển về "Chờ duyệt" và người duyệt nhận thông báo.`,
		confirmLabel: 'Nộp lại',
	});
	if (!ok) return false;
	try {
		await submitTopic(topic.id);
	} catch (e) {
		notify.error(e instanceof Error ? e.message : 'Nộp lại đề tài thất bại');
		return false;
	}
	notify.success(`Đã nộp lại đề tài "${topic.title}", chờ phê duyệt`);
	return true;
}
