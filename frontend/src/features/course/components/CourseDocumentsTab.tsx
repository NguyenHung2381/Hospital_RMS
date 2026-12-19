import { useUploadPolicy } from '@/shared/hooks/useUploadPolicy';
import { useId, useState } from 'react';
import { DownloadSvg, FileSvg, LinkSvg, PlusSvg, TrashSvg, UploadSvg } from '@/assets/icons';
import { Badge, confirmDialog, FileDropzone, ToggleField } from '@/shared/components';
import type { DocumentSource } from '../api/courseApi';
import { DOC_TYPE_CFG, EXAM_TYPE_CFG, type CourseDocument, type DocType, type SourceType } from '../types/course.type';
import styles from './CourseDocumentsTab.module.css';

const formatSize = (bytes: number) =>
	bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/** Dòng tài liệu: của khóa (CourseDocument) hoặc của chương trình đào tạo (không có doc_type). */
export type DocumentItem = Omit<CourseDocument, 'doc_type' | 'exam_type'> & {
	doc_type?: DocType;
	exam_type?: CourseDocument['exam_type'];
	program_name?: string;
};

// Chỉ còn tài liệu học tập — kiểm tra/thi làm ở bước "Thi & kiểm tra" (đề online).
// Đề/đáp án dạng file tải lên trước đây vẫn hiện trong danh sách, kèm nhãn.
// Dùng chung cho tài liệu chương trình (Chương trình đào tạo › Tài liệu). Không truyền
// onAdd ⇒ ẩn form tải lên, không truyền onRemove ⇒ ẩn nút xóa (danh sách chỉ xem).
export function CourseDocumentsTab({
	documents,
	busy = false,
	onAdd,
	onRemove,
	onOpen,
	emptyText = 'Chưa có tài liệu nào.',
	ownerLabel = 'khóa học',
}: {
	documents: DocumentItem[];
	busy?: boolean;
	onAdd?: (source: DocumentSource, data: { doc_type: DocType; title: string; is_public: boolean }) => Promise<boolean>;
	onRemove?: (docId: string) => void;
	onOpen?: (docId: string) => void;
	emptyText?: string;
	/** Nơi chứa tài liệu, hiện trong hộp xác nhận xóa — "khóa học" hoặc "chương trình" */
	ownerLabel?: string;
}) {
	// Tài liệu theo Cấu hình hệ thống + video/audio bài giảng (allowMedia ở backend)
	const uploadPolicy = useUploadPolicy({ allowMedia: true });
	const titleId = useId();
	const [title, setTitle] = useState('');
	const [isPublic, setIsPublic] = useState(true);
	const [sourceType, setSourceType] = useState<SourceType>('file');
	const [file, setFile] = useState<File | null>(null);
	const [externalUrl, setExternalUrl] = useState('');
	const [formError, setFormError] = useState('');
	// Danh sách là thứ người dùng tìm ⇒ đứng trước; form tải lên chỉ mở sẵn khi chưa có tài liệu nào.
	const [formOpen, setFormOpen] = useState(documents.length === 0);

	const submit = async () => {
		setFormError('');
		let source: DocumentSource;
		if (sourceType === 'file') {
			if (!file) return setFormError('Vui lòng chọn file cần tải lên.');
			const err = uploadPolicy.check(file);
			if (err) return setFormError(err);
			source = { type: 'file', file };
		} else {
			const url = externalUrl.trim();
			if (!/^https?:\/\//i.test(url)) return setFormError('Đường dẫn phải bắt đầu bằng http:// hoặc https://');
			source = { type: 'link', external_url: url };
		}
		if (!onAdd) return;
		const ok = await onAdd(source, {
			doc_type: 'material',
			// Để trống → backend dùng tên file làm tiêu đề.
			title: title.trim() || (sourceType === 'link' ? 'Liên kết' : ''),
			is_public: isPublic,
		});
		if (ok) {
			setTitle('');
			setExternalUrl('');
			setFile(null);
			setFormOpen(false);
		}
	};

	return (
		<>
			{onAdd && !formOpen && (
				<div className={styles.addRow}>
					<button
						type='button'
						className={styles.addBtn}
						onClick={() => setFormOpen(true)}
					>
						<PlusSvg aria-hidden='true' /> Thêm tài liệu
					</button>
				</div>
			)}
			{onAdd && formOpen && (
				<div className={styles.uploadCard}>
					<div className={styles.field}>
						<div className={styles.labelRow}>
							<span className={styles.label}>
								Nguồn <span className={styles.req}>*</span>
							</span>
							<div className={styles.segmentSm}>
								<button
									type='button'
									className={`${styles.segBtn} ${sourceType === 'file' ? styles.segBtnActive : ''}`}
									aria-pressed={sourceType === 'file'}
									onClick={() => setSourceType('file')}
								>
									<UploadSvg /> Tải file
								</button>
								<button
									type='button'
									className={`${styles.segBtn} ${sourceType === 'link' ? styles.segBtnActive : ''}`}
									aria-pressed={sourceType === 'link'}
									onClick={() => setSourceType('link')}
								>
									<LinkSvg /> Dán link
								</button>
							</div>
						</div>
						{sourceType === 'file' ? (
							<FileDropzone
								accept={uploadPolicy.accept}
								value={file}
								onChange={(f) => {
									setFile(f);
									setFormError('');
								}}
								disabled={busy}
							/>
						) : (
							<input
								className={styles.input}
								aria-label='Đường dẫn tài liệu'
								placeholder='https://...'
								value={externalUrl}
								onChange={(e) => {
									setExternalUrl(e.target.value);
									setFormError('');
								}}
							/>
						)}
					</div>

					<div className={styles.field}>
						<label className={styles.label} htmlFor={titleId}>Tiêu đề</label>
						<input
							id={titleId}
							className={styles.input}
							placeholder={sourceType === 'file' ? 'Để trống sẽ dùng tên file' : 'VD: Bài giảng Hồi sức cơ bản'}
							value={title}
							onChange={(e) => setTitle(e.target.value)}
						/>
					</div>

					<div className={styles.footer}>
						{/* Công tắc gạt như các tùy chọn bật/tắt khác (không dùng ô tích trơn của trình duyệt) */}
						<ToggleField
							layout='inline'
							label='Công khai cho học viên'
							help='Bật: học viên đã được duyệt xem và tải được tài liệu ở cổng học viên. Tắt: chỉ cán bộ quản lý khóa xem được.'
							checked={isPublic}
							onChange={setIsPublic}
						/>
						{formError && <span className={styles.formError}>{formError}</span>}
						{documents.length > 0 && (
							<button
								type='button'
								className={styles.cancelBtn}
								disabled={busy}
								onClick={() => {
									setFormOpen(false);
									setFormError('');
								}}
							>
								Hủy
							</button>
						)}
						<button
							type='button'
							className={styles.submitBtn}
							disabled={busy}
							onClick={submit}
						>
							<UploadSvg /> {busy ? 'Đang tải lên...' : 'Tải lên'}
						</button>
					</div>
				</div>
			)}

			{documents.length === 0 ? (
				<div className={styles.empty}>{emptyText}</div>
			) : (
				<div className={styles.list}>
					{documents.map((doc) => (
						<div
							key={doc.id}
							className={styles.row}
						>
							<div className={styles.rowIcon}>{doc.source_type === 'link' ? <LinkSvg /> : <FileSvg />}</div>
							<div className={styles.rowMain}>
								<a
									href={doc.source_type === 'link' ? (doc.external_url ?? '#') : (doc.file_url ?? '#')}
									target='_blank'
									rel='noreferrer'
									className={styles.rowTitle}
									onClick={() => onOpen?.(doc.id)}
								>
									{doc.title}
								</a>
								<div className={styles.rowMeta}>
									{doc.doc_type && doc.doc_type !== 'material' && (
										<Badge tone='amber'>
											{DOC_TYPE_CFG[doc.doc_type]}
											{doc.exam_type ? ` · ${EXAM_TYPE_CFG[doc.exam_type]}` : ''}
										</Badge>
									)}
									{doc.program_name && <Badge tone='blue'>{doc.program_name}</Badge>}
									{!doc.is_public && <Badge tone='gray'>Chưa công khai</Badge>}
									<span>
										{doc.source_type === 'link'
											? 'Liên kết ngoài'
											: `${doc.file_name ?? ''}${doc.file_size ? ` · ${formatSize(doc.file_size)}` : ''}`}
									</span>
									<span className={styles.downloads}>
										<DownloadSvg /> {doc.download_count}
									</span>
								</div>
							</div>
							{onRemove && (
								<button
									type='button'
									className={styles.iconBtn}
									title='Xóa'
									aria-label={`Xóa tài liệu ${doc.title}`}
									disabled={busy}
									onClick={async () => {
										const ok = await confirmDialog({
											title: 'Xóa tài liệu?',
											message: `Xóa "${doc.title}" khỏi ${ownerLabel}? Học viên sẽ không xem/tải được nữa.`,
											confirmLabel: 'Xóa tài liệu',
											tone: 'danger',
										});
										if (ok) onRemove(doc.id);
									}}
								>
									<TrashSvg />
								</button>
							)}
						</div>
					))}
				</div>
			)}
		</>
	);
}
