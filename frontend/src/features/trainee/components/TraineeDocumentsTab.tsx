import { useCallback, useEffect, useState } from 'react';
import { CheckSvg, PlusSvg, TrashSvg, XSvg } from '@/assets/icons';
import {
	Button,
	confirmDialog,
	ErrorState,
	FILE_CHECK_DISCLAIMER,
	FileCheckNote,
	FileDropzone,
	promptDialog,
} from '@/shared/components';
import { FileViewerModal } from '@/shared/components/FileViewerModal';
import { useUploadPolicy } from '@/shared/hooks/useUploadPolicy';
import { showToast } from '@/shared/utils/feedback';
import { formatDate } from '../../../shared/utils/formatDate';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { addTraineeDocument, removeTraineeDocument } from '../api/traineeDocumentApi';
import { traineeRecordApi, type ChecklistDocument, type DocumentChecklist } from '../api/traineeRecordApi';
import { TraineeDocStateBadge } from './TraineeDocState';
import { DOC_STATE_META } from '../utils/docState';
import styles from '../pages/Trainees.module.css';
import ds from '../pages/TraineeDetail.module.css';

// Xem trực tiếp trên web; đuôi khác (.doc, .xlsx...) vẫn mở/tải như cũ.
const PREVIEWABLE = /\.(pdf|docx|png|jpe?g|gif|webp|bmp)$/i;
const canPreview = (d: ChecklistDocument) => PREVIEWABLE.test(d.file_name);

const DOC_STATUS_LABEL: Record<ChecklistDocument['status'], string> = {
	approved: 'Đã duyệt',
	pending: 'Học viên tự nộp — chờ duyệt',
	rejected: 'Đã từ chối',
};

const PDF_ACCEPT = '.pdf,application/pdf';

// Khớp backend traineeProfilePdf.js: PROFILE_DOC_TYPE / REGISTRATION_DOC_TYPES
const PROFILE_DOC_TYPE = 'profile';
const REGISTRATION_DOC_TYPES = new Set(['national_id', 'degree', 'license', 'decision']);

type DocGroup = 'profile' | 'registration' | 'legacy';
const GROUP_LABEL: Record<DocGroup, string> = {
	profile: 'PDF tổng hợp',
	registration: 'Giấy tờ từ đơn đăng ký',
	legacy: 'Giấy tờ nộp theo loại (bản cũ)',
};
const groupOf = (d: ChecklistDocument): DocGroup =>
	d.doc_type === PROFILE_DOC_TYPE ? 'profile' : REGISTRATION_DOC_TYPES.has(d.doc_type) ? 'registration' : 'legacy';

/** Tên hiển thị kèm loại: "PDF tổng hợp" hoặc tên giấy tờ ("CCCD / CMND") */
const kindOf = (d: ChecklistDocument) => (groupOf(d) === 'profile' ? GROUP_LABEL.profile : (d.doc_type_name ?? 'Giấy tờ'));

/**
 * Tệp chờ duyệt kế tiếp sau `currentId` (theo thứ tự danh sách, hết thì vòng lại đầu) — chỉ
 * tệp xem được trên web, để cửa sổ xem chuyển thẳng sang mà không phải đóng ra tìm.
 */
const nextPendingAfter = (docs: ChecklistDocument[], currentId: string) => {
	const i = docs.findIndex((d) => d.id === currentId);
	const ordered = [...docs.slice(i + 1), ...docs.slice(0, Math.max(i, 0))];
	return ordered.find((d) => d.id !== currentId && d.status === 'pending' && canPreview(d)) ?? null;
};

/**
 * Tab "Giấy tờ": PDF tổng hợp (cán bộ tải lên / học viên tự nộp) + giấy tờ học viên nộp kèm
 * đơn đăng ký khóa đào tạo liên tục. Xem trực tiếp; tệp chờ duyệt duyệt / từ chối được ngay
 * trong cửa sổ xem, xong tự chuyển sang tệp chờ duyệt kế tiếp.
 */
export function TraineeDocumentsTab({ traineeId, canEdit }: { traineeId: string; canEdit: boolean }) {
	const uploadPolicy = useUploadPolicy();
	const [data, setData] = useState<DocumentChecklist | null>(null);
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);
	const [file, setFile] = useState<File | null>(null);
	// Theo mã tệp (không chép url): danh sách tải lại thì cửa sổ xem hiện đúng trạng thái mới
	const [viewerId, setViewerId] = useState<string | null>(null);

	const load = useCallback(
		() =>
			traineeRecordApi
				.checklist(traineeId)
				.then((d) => {
					setData(d);
					setError('');
				})
				.catch((err) => setError(err instanceof Error ? err.message : 'Không tải được giấy tờ học viên')),
		[traineeId],
	);
	useEffect(() => {
		void load();
	}, [load]);
	// Nộp / duyệt file (trainee_document) + tự kiểm tra chạy nền vừa có kết quả (doc_check)
	useRealtimeUpdate(['trainee_document', 'doc_check'], load);

	const run = async (fn: () => Promise<unknown>, ok: string) => {
		setBusy(true);
		try {
			await fn();
			showToast('success', ok);
			await load();
			return true;
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Thao tác thất bại');
			// Vd cán bộ khác vừa duyệt trước (409) — tải lại để thấy trạng thái thật
			void load();
			return false;
		} finally {
			setBusy(false);
		}
	};

	if (error) return <ErrorState desc={error} onRetry={() => void load()} />;
	if (!data) return <div className={styles.subEmpty}>Đang tải giấy tờ học viên…</div>;

	const docs = data.documents;
	const meta = DOC_STATE_META[data.state];
	const hasProfile = docs.some((d) => groupOf(d) === 'profile');
	const groups = (['profile', 'registration', 'legacy'] as DocGroup[])
		.map((g) => ({ group: g, items: docs.filter((d) => groupOf(d) === g) }))
		// Luôn hiện nhóm PDF tổng hợp (kèm câu "chưa có"); 2 nhóm kia chỉ hiện khi có tệp
		.filter((g) => g.group === 'profile' || g.items.length > 0);

	const review = async (doc: ChecklistDocument, status: 'approved' | 'rejected', fromViewer: boolean) => {
		let note: string | undefined;
		if (status === 'rejected') {
			const v = await promptDialog({
				title: `Từ chối ${kindOf(doc)}`,
				message: doc.file_name,
				label: 'Lý do từ chối (học viên sẽ thấy)',
				multiline: true,
				confirmLabel: 'Từ chối',
				tone: 'danger',
			});
			if (v === null) return;
			note = v;
		}
		// Chọn trước khi danh sách tải lại — tệp vừa xử lý không còn "chờ duyệt"
		const next = fromViewer ? nextPendingAfter(docs, doc.id) : null;
		const verb = status === 'approved' ? 'Đã duyệt' : 'Đã từ chối';
		const ok = await run(
			() => traineeRecordApi.reviewDocument(doc.id, status, note),
			next ? `${verb} ${doc.file_name}. Đang mở tệp chờ duyệt tiếp theo.` : `${verb} ${doc.file_name}.`,
		);
		if (ok && next) setViewerId(next.id);
	};

	const viewerDoc = viewerId ? (docs.find((d) => d.id === viewerId) ?? null) : null;
	const pendingLeft = docs.filter((d) => d.status === 'pending').length;

	return (
		<>
			<div className={ds.summary}>
				<TraineeDocStateBadge state={data.state} />
				<span>
					{meta.hint}. Giấy tờ học viên gồm PDF tổng hợp và các giấy tờ học viên nộp kèm đơn đăng ký khóa đào tạo
					liên tục.
				</span>
			</div>

			{canEdit && (
				<div className={ds.uploadBox}>
					<FileDropzone
						compact
						accept={PDF_ACCEPT}
						hint={hasProfile ? 'Chỉ nhận file PDF · các bản đã có vẫn được giữ' : 'Chỉ nhận file PDF'}
						maxSizeMB={uploadPolicy.maxSizeMB}
						value={file}
						onChange={setFile}
						disabled={busy}
						className={styles.subDropzone}
					/>
					<button
						type='button'
						className={styles.btnGhost}
						disabled={busy || !file}
						onClick={() =>
							void run(async () => {
								await addTraineeDocument(traineeId, file!);
								setFile(null);
							}, 'Đã thêm PDF tổng hợp')
						}
					>
						<PlusSvg /> Thêm PDF tổng hợp
					</button>
				</div>
			)}

			{groups.map(({ group, items }) => (
				<section
					key={group}
					className={ds.docGroup}
				>
					<h3 className={ds.docGroupTitle}>
						{GROUP_LABEL[group]}
						{items.length > 0 && <span className={ds.docGroupCount}>{items.length}</span>}
					</h3>
					<div className={styles.subList}>
						{items.map((doc) => (
							<div
								key={doc.id}
								className={styles.subRow}
							>
								<div className={styles.subRowMain}>
									<div className={ds.fileRow}>
										<a
											href={doc.file_url}
											target='_blank'
											rel='noreferrer'
											className={styles.docLink}
											title={canPreview(doc) ? 'Xem tệp' : 'Mở / tải tệp'}
											onClick={(e) => {
												if (!canPreview(doc)) return;
												e.preventDefault();
												setViewerId(doc.id);
											}}
										>
											{doc.file_name}
										</a>
										<span className={styles.subRowMeta}>
											{doc.doc_type_name && group !== 'profile' ? `${doc.doc_type_name} · ` : ''}
											{formatDate(doc.created_at)} · {DOC_STATUS_LABEL[doc.status]}
											{doc.review_note ? ` · ${doc.review_note}` : ''}
										</span>
										{canEdit && doc.status === 'pending' && (
											<>
												<button
													type='button'
													className={styles.btnGhost}
													disabled={busy}
													onClick={() => void review(doc, 'approved', false)}
												>
													<CheckSvg /> Duyệt
												</button>
												<button
													type='button'
													className={styles.btnGhost}
													disabled={busy}
													onClick={() => void review(doc, 'rejected', false)}
												>
													<XSvg /> Từ chối
												</button>
											</>
										)}
										{canEdit && (
											<button
												type='button'
												className={styles.actionBtn}
												title='Xóa file'
												aria-label={`Xóa file ${doc.file_name}`}
												disabled={busy}
												onClick={async () => {
													const ok = await confirmDialog({
														title: 'Xóa file giấy tờ?',
														message: `Xóa file "${doc.file_name}"?`,
														confirmLabel: 'Xóa',
														tone: 'danger',
													});
													if (ok) void run(() => removeTraineeDocument(doc.id), 'Đã xóa file');
												}}
											>
												<TrashSvg />
											</button>
										)}
										<FileCheckNote check={doc.check} />
									</div>
								</div>
							</div>
						))}
						{items.length === 0 && <div className={styles.subEmpty}>Chưa có PDF tổng hợp.</div>}
					</div>
				</section>
			))}
			{docs.some((d) => d.check) && <p className={styles.checkNote}>{FILE_CHECK_DISCLAIMER}</p>}

			{viewerDoc && (
				<FileViewerModal
					file={{
						url: viewerDoc.file_url,
						name: viewerDoc.file_name,
						isWord: /\.docx$/i.test(viewerDoc.file_name),
					}}
					meta={
						<>
							{kindOf(viewerDoc)} · {formatDate(viewerDoc.created_at)} · {DOC_STATUS_LABEL[viewerDoc.status]}
							{viewerDoc.review_note ? ` · ${viewerDoc.review_note}` : ''}
							{canEdit && pendingLeft > 0 ? ` · Còn ${pendingLeft} tệp chờ duyệt` : ''}
						</>
					}
					notice={viewerDoc.check ? <FileCheckNote check={viewerDoc.check} /> : undefined}
					actions={
						canEdit &&
						viewerDoc.status === 'pending' && (
							<>
								<Button
									size='sm'
									variant='secondary'
									icon={<XSvg />}
									disabled={busy}
									onClick={() => void review(viewerDoc, 'rejected', true)}
								>
									Từ chối…
								</Button>
								<Button
									size='sm'
									icon={<CheckSvg />}
									disabled={busy}
									onClick={() => void review(viewerDoc, 'approved', true)}
								>
									Duyệt tệp này
								</Button>
							</>
						)
					}
					onClose={() => setViewerId(null)}
				/>
			)}
		</>
	);
}
