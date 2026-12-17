import { useCallback, useEffect, useState } from 'react';
import { ErrorState } from '@/shared/components';
import { notify } from '@/shared/utils/feedback';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { CourseDocumentsTab } from '../../course/components/CourseDocumentsTab';
import {
	addProgramDocument,
	getProgramDocuments,
	incrementProgramDocumentDownload,
	removeProgramDocument,
	type DocumentSource,
} from '../api/trainingProgramApi';
import type { ProgramDocument } from '../types/trainingProgram.type';
import styles from '../pages/TrainingPrograms.module.css';

/**
 * Tab "Tài liệu" của chương trình đào tạo: tài liệu học tập gán 1 lần ở đây, mọi khóa
 * học áp dụng chương trình tự lấy về (tab "Tài liệu" của khóa, cổng học viên).
 */
export function ProgramDocumentsPanel({
	programId,
	showNote = true,
}: {
	programId: string;
	/** false: trang gọi tự để giải thích trong icon (?) (tab Tài liệu của khóa học) */
	showNote?: boolean;
}) {
	const [docs, setDocs] = useState<ProgramDocument[]>([]);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');

	const load = useCallback(
		() =>
			getProgramDocuments(programId)
				.then((r) => {
					setDocs(r);
					setError('');
				})
				.catch((err) => setError(err instanceof Error ? err.message : 'Không thể tải tài liệu'))
				.finally(() => setLoading(false)),
		[programId],
	);
	useEffect(() => {
		load();
	}, [load]);
	useRealtimeUpdate(['program_document'], load);

	const add = async (source: DocumentSource, data: { title: string; is_public: boolean }) => {
		setBusy(true);
		try {
			await addProgramDocument(programId, source, { title: data.title, is_public: data.is_public });
			notify.success('Đã thêm tài liệu');
			await load();
			return true;
		} catch (err) {
			notify.error(err instanceof Error ? err.message : 'Thêm tài liệu thất bại');
			return false;
		} finally {
			setBusy(false);
		}
	};

	const remove = async (docId: string) => {
		setBusy(true);
		try {
			await removeProgramDocument(docId);
			notify.success('Đã xóa tài liệu');
			await load();
		} catch (err) {
			notify.error(err instanceof Error ? err.message : 'Xóa thất bại');
		} finally {
			setBusy(false);
		}
	};

	const open = (docId: string) => {
		incrementProgramDocumentDownload(docId).catch(() => {});
		setDocs((prev) => prev.map((d) => (d.id === docId ? { ...d, download_count: d.download_count + 1 } : d)));
	};

	if (loading) return <div className={styles.subEmpty}>Đang tải...</div>;
	if (error)
		return (
			<ErrorState
				desc={error}
				onRetry={() => {
					setLoading(true);
					load();
				}}
			/>
		);

	return (
		<>
			{showNote && (
				<p className={styles.programDocsNote}>
					Mọi khóa học áp dụng chương trình này dùng chung các tài liệu dưới đây. Tài liệu công khai thì học viên đã
					được duyệt xem được ở cổng học viên.
				</p>
			)}
			<CourseDocumentsTab
				documents={docs}
				busy={busy}
				onAdd={add}
				onRemove={remove}
				onOpen={open}
				emptyText='Chương trình chưa có tài liệu nào.'
				ownerLabel='chương trình'
			/>
		</>
	);
}
