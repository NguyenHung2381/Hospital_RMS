import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { FileTextSvg, TrashSvg } from '@/assets/icons';
import { Badge, Button, Card, confirmDialog, ErrorState, FileDropzone, InlineLoading } from '@/shared/components';
import { ApiError } from '@/shared/api/http';
import { useUploadPolicy } from '@/shared/hooks/useUploadPolicy';
import { notify } from '@/shared/utils/feedback';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { myTraineeDocumentsApi, type DocumentChecklist } from '../../trainee/api/traineeRecordApi';
import styles from '../pages/SelfService.module.css';

const STATE: Record<DocumentChecklist['state'], { label: string; tone: 'green' | 'amber' | 'red' }> = {
	done: { label: 'Đã nộp', tone: 'green' },
	pending: { label: 'Chờ duyệt', tone: 'amber' },
	missing: { label: 'Chưa nộp', tone: 'red' },
};

/**
 * Hồ sơ học viên của tôi: nộp 1 file PDF đầy đủ thông tin — chờ phòng Đào tạo duyệt.
 * Tài khoản không gắn hồ sơ học viên thì ẩn.
 */
export function MyTraineeDocumentsCard({ empty = null }: { empty?: ReactNode } = {}) {
	const uploadPolicy = useUploadPolicy();
	const [data, setData] = useState<DocumentChecklist | null | undefined>(undefined);
	const [file, setFile] = useState<File | null>(null);
	const [busy, setBusy] = useState(false);
	const [loadError, setLoadError] = useState('');

	const load = useCallback(() => {
		myTraineeDocumentsApi
			.get()
			.then((d) => {
				setData(d);
				setLoadError('');
			})
			.catch((e) => {
				// 404 = tài khoản không gắn hồ sơ học viên → ẩn thẻ; lỗi khác phải báo, không giả làm "không có"
				if (e instanceof ApiError && e.status === 404) setData(null);
				else setLoadError(e instanceof Error ? e.message : 'Không tải được hồ sơ học viên');
			});
	}, []);
	useEffect(load, [load]);
	useRealtimeUpdate('trainee_document', load);

	if (loadError && data === undefined)
		return (
			<ErrorState
				desc={loadError}
				onRetry={() => {
					setLoadError('');
					load();
				}}
			/>
		);
	if (data === undefined) return <InlineLoading label='Đang tải hồ sơ học viên…' />;
	if (!data) return <>{empty}</>;
	const state = STATE[data.state];

	const upload = async () => {
		if (!file) return;
		setBusy(true);
		try {
			setData(await myTraineeDocumentsApi.upload(file));
			setFile(null);
			notify.success('Đã nộp, chờ phòng Đào tạo duyệt');
		} catch (err) {
			notify.error(err instanceof Error ? err.message : 'Nộp hồ sơ thất bại');
		} finally {
			setBusy(false);
		}
	};

	const withdraw = async (docId: string, fileName: string) => {
		const ok = await confirmDialog({
			title: 'Rút lại hồ sơ đã nộp?',
			message: `File "${fileName}" sẽ bị xóa khỏi hồ sơ; muốn nộp lại phải tải file lên từ đầu.`,
			confirmLabel: 'Rút lại',
			tone: 'danger',
		});
		if (!ok) return;
		setBusy(true);
		try {
			setData(await myTraineeDocumentsApi.remove(docId));
			notify.success('Đã rút lại file');
		} catch (err) {
			notify.error(err instanceof Error ? err.message : 'Rút lại thất bại');
		} finally {
			setBusy(false);
		}
	};

	return (
		<Card>
			<Card.Header
				icon={<FileTextSvg />}
				title='Hồ sơ học viên'
				sub='Nộp 1 file PDF gộp đủ thông tin (CCCD, bằng cấp, ảnh thẻ...)'
				actions={
					<Badge
						tone={state.tone}
						dot
					>
						{state.label}
					</Badge>
				}
			/>
			<Card.Body>
				<div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
					<div style={{ flex: 1, minWidth: 200 }}>
						<FileDropzone
							compact
							accept='.pdf,application/pdf'
							hint='Chỉ nhận file PDF'
							maxSizeMB={uploadPolicy.maxSizeMB}
							value={file}
							onChange={setFile}
							disabled={busy}
						/>
					</div>
					<Button
						size='sm'
						loading={busy}
						disabled={!file}
						onClick={() => void upload()}
					>
						{data.documents.length ? 'Nộp bản mới' : 'Nộp'}
					</Button>
				</div>
				{data.documents.length > 0 && (
					<div
						className={styles.list}
						style={{ marginTop: 12 }}
					>
						{data.documents.map((d) => (
							<div
								key={d.id}
								className={styles.meta}
								style={{ alignItems: 'center' }}
							>
								<span>
									{d.doc_type_name && <b>{d.doc_type_name} · </b>}
									{d.file_name}
								</span>
								<Badge tone={d.status === 'approved' ? 'green' : d.status === 'pending' ? 'amber' : 'red'}>
									{d.status === 'approved' ? 'Đã duyệt' : d.status === 'pending' ? 'Chờ duyệt' : 'Bị từ chối'}
								</Badge>
								{d.review_note && <span>Lý do: {d.review_note}</span>}
								{d.status !== 'approved' && (
									<Button
										size='sm'
										variant='secondary'
										icon={<TrashSvg />}
										disabled={busy}
										onClick={() => void withdraw(d.id, d.file_name)}
									>
										Rút lại
									</Button>
								)}
							</div>
						))}
					</div>
				)}
			</Card.Body>
		</Card>
	);
}
