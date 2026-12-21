import { deleteTopicFile } from '../api/topicApi';
import { settleAll } from '../../../shared/utils/runBulk';
import type { TopicFile } from '../types/topic.type';

export interface DeleteFilesResult {
	deletedIds: string[];
	failed: { file: TopicFile; message: string }[];
}

/**
 * Xóa nhiều file, mỗi file một yêu cầu, và gom kết quả từng file. Không dùng Promise.all:
 * một file lỗi làm cả lượt "thất bại" dù các file khác đã xóa xong trên server, danh sách
 * trên màn hình không được cập nhật.
 */
export async function deleteTopicFilesSettled(files: TopicFile[]): Promise<DeleteFilesResult> {
	const results = await settleAll(files, (f) => deleteTopicFile(f.id));
	const deletedIds: string[] = [];
	const failed: DeleteFilesResult['failed'] = [];
	results.forEach((r, i) => {
		if (r.status === 'fulfilled') deletedIds.push(files[i].id);
		else
			failed.push({
				file: files[i],
				message: r.reason instanceof Error && r.reason.message ? r.reason.message : 'Lỗi xóa file',
			});
	});
	return { deletedIds, failed };
}

/** "Chưa xóa được 2 file: a.pdf (lỗi …), b.docx (lỗi …)" */
export const describeFailedDeletes = (failed: DeleteFilesResult['failed']) =>
	`Chưa xóa được ${failed.length} file: ${failed.map((f) => `${f.file.file_name} (${f.message})`).join(', ')}`;
