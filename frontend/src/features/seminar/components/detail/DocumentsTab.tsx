import { useState } from 'react';
import { EditSvg, EyeSvg, FileSvg, PaperclipSvg, PlusSvg, TrashSvg } from '@/assets/icons';
import { confirmDialog, DatePicker, FileDropzone, FormField, Modal, ModalActions } from '@/shared/components';
import { FileViewerModal, type DocumentViewFile } from '@/shared/components/FileViewerModal';
import tbl from '@/shared/components/Table/Table.module.css';
import { useUploadPolicy } from '@/shared/hooks/useUploadPolicy';
import { showToast } from '@/shared/utils/feedback';
import { formatDate, toIsoDate } from '@/shared/utils/formatDate';
import { createSeminarDocument, deleteSeminarDocument, updateSeminarDocument } from '../../api/seminarApi';
import type { Seminar, SeminarDocument, SeminarDocumentForm, SeminarFile } from '../../types/seminar.type';
import sem from '../../pages/Seminar.module.css';
import s from './Detail.module.css';
import type { SeminarPerms } from './types';

/** Chỉ loại mở xem được ngay trên trang (FileViewerModal) — khớp backend DOCUMENT_FILE_EXTENSIONS */
const ACCEPT = '.pdf,.docx,.png,.jpg,.jpeg,.webp';

const viewFile = (f: SeminarFile): DocumentViewFile => ({
	url: f.file_url,
	name: f.file_name,
	isWord: /\.docx$/i.test(f.file_name),
});

/**
 * Tab "Văn bản": lưu các văn bản liên quan của sự kiện (quyết định, kế hoạch, công văn…) —
 * số văn bản, trích yếu, ngày ban hành, file đính kèm (bấm để xem ngay trên trang).
 */
export function DocumentsTab({
	seminar,
	perms,
	onRefresh,
}: {
	seminar: Seminar;
	perms: SeminarPerms;
	onRefresh: () => void;
}) {
	const docs = seminar.documents ?? [];
	// undefined = đóng, null = thêm mới
	const [editing, setEditing] = useState<SeminarDocument | null | undefined>(undefined);
	const [viewer, setViewer] = useState<DocumentViewFile | null>(null);

	const remove = (d: SeminarDocument) =>
		void confirmDialog({
			title: `Xóa văn bản "${d.doc_no}"?`,
			message: d.file ? 'File đính kèm của văn bản cũng bị xóa.' : 'Không hoàn tác được.',
			tone: 'danger',
			confirmLabel: 'Xóa văn bản',
			onConfirm: async () => {
				await deleteSeminarDocument(seminar.id, d.id);
				showToast('success', `Đã xóa văn bản ${d.doc_no}`);
				onRefresh();
			},
		});

	return (
		<div className={sem.tableCard}>
			<div className={sem.tableHeader}>
				<div className={sem.tableHeaderLeft}>
					<span className={sem.tableTitle}>Văn bản liên quan</span>
					<span className={sem.tableCount}>{docs.length} văn bản</span>
				</div>
				{perms.canUpdate && (
					<div className={sem.tableControls}>
						<button
							type='button'
							className={sem.btnPrimary}
							onClick={() => setEditing(null)}
						>
							<PlusSvg /> Thêm văn bản
						</button>
					</div>
				)}
			</div>
			<div className={sem.tableWrap}>
				<table className={sem.table}>
					<thead>
						<tr>
							<th className={tbl.thIdx}>STT</th>
							<th>Số văn bản</th>
							<th>Trích yếu</th>
							<th>Ngày ban hành</th>
							<th>File đính kèm</th>
							{perms.canUpdate && (
								<th
									className={sem.thRight}
									aria-label='Thao tác'
								/>
							)}
						</tr>
					</thead>
					<tbody>
						{docs.length === 0 ? (
							<tr>
								<td colSpan={6}>
									<div className={sem.emptyState}>
										<div className={sem.emptyDesc}>
											{perms.canUpdate
												? 'Chưa có văn bản — thêm quyết định, kế hoạch, công văn… kèm file.'
												: 'Chưa có văn bản nào.'}
										</div>
									</div>
								</td>
							</tr>
						) : (
							docs.map((d, i) => (
								<tr key={d.id}>
									<td className={sem.tdIdx}>{i + 1}</td>
									<td className={s.nowrap}>
										<b>{d.doc_no}</b>
									</td>
									<td>{d.title || <span className={sem.muted}>—</span>}</td>
									<td className={s.nowrap}>{formatDate(d.issue_date) ?? <span className={sem.muted}>—</span>}</td>
									<td>
										{d.file ? (
											<button
												type='button'
												className={s.fileLink}
												onClick={() => setViewer(viewFile(d.file!))}
												title={`Xem file: ${d.file.file_name}`}
											>
												<FileSvg aria-hidden='true' />
												<span className={s.fileName}>{d.file.file_name}</span>
											</button>
										) : (
											<span className={sem.muted}>Chưa có file</span>
										)}
									</td>
									{perms.canUpdate && (
										<td className={sem.tdRight}>
											<span className={s.statusGroup}>
												<button
													type='button'
													className={s.btnUndo}
													onClick={() => setEditing(d)}
													aria-label={`Sửa văn bản ${d.doc_no}`}
													title='Sửa'
												>
													<EditSvg />
												</button>
												<button
													type='button'
													className={s.btnUndo}
													onClick={() => remove(d)}
													aria-label={`Xóa văn bản ${d.doc_no}`}
													title='Xóa'
												>
													<TrashSvg />
												</button>
											</span>
										</td>
									)}
								</tr>
							))
						)}
					</tbody>
				</table>
			</div>

			{editing !== undefined && (
				<DocumentFormModal
					seminarId={seminar.id}
					doc={editing}
					onClose={() => setEditing(undefined)}
					onSaved={onRefresh}
					onOpenFile={(f) => setViewer(viewFile(f))}
				/>
			)}
			{viewer && (
				<FileViewerModal
					file={viewer}
					onClose={() => setViewer(null)}
				/>
			)}
		</div>
	);
}

function DocumentFormModal({
	seminarId,
	doc,
	onClose,
	onSaved,
	onOpenFile,
}: {
	seminarId: string;
	/** null = thêm mới */
	doc: SeminarDocument | null;
	onClose: () => void;
	onSaved: () => void;
	onOpenFile: (f: SeminarFile) => void;
}) {
	const { maxSizeMB } = useUploadPolicy();
	const [start] = useState<SeminarDocumentForm>(() => ({
		doc_no: doc?.doc_no ?? '',
		title: doc?.title ?? '',
		issue_date: toIsoDate(doc?.issue_date ?? null),
	}));
	const [form, setForm] = useState(start);
	const [file, setFile] = useState<File | null>(null);
	const [removeFile, setRemoveFile] = useState(false);
	const [error, setError] = useState<string | undefined>();
	const [saving, setSaving] = useState(false);
	const set = (k: keyof SeminarDocumentForm, v: string) => {
		setForm((f) => ({ ...f, [k]: v }));
		if (k === 'doc_no') setError(undefined);
	};
	const dirty = JSON.stringify(form) !== JSON.stringify(start) || !!file || removeFile;
	const current = doc?.file ?? null;

	const submit = async () => {
		if (!form.doc_no.trim()) return setError('Vui lòng nhập số văn bản');
		setSaving(true);
		try {
			if (doc) await updateSeminarDocument(seminarId, doc.id, form, file, removeFile);
			else await createSeminarDocument(seminarId, form, file);
			showToast('success', `Đã lưu văn bản ${form.doc_no.trim()}`);
			onSaved();
			onClose();
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Lưu văn bản thất bại');
		} finally {
			setSaving(false);
		}
	};

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			icon={<PaperclipSvg />}
			title={doc ? 'Sửa văn bản' : 'Thêm văn bản'}
			subtitle={doc ? doc.doc_no : 'Văn bản liên quan của sự kiện'}
			className={sem.modal}
			bodyClassName={sem.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() => void submit()}
					loading={saving}
					confirmLabel={doc ? 'Lưu thay đổi' : 'Thêm văn bản'}
				/>
			}
		>
			<div className={sem.formGrid}>
				<FormField
					label='Số văn bản'
					required
					error={error}
				>
					<input
						className={sem.formInput}
						value={form.doc_no}
						maxLength={100}
						placeholder='VD: 123/QĐ-BV'
						onChange={(e) => set('doc_no', e.target.value)}
						autoFocus
					/>
				</FormField>
				<FormField label='Ngày ban hành'>
					<DatePicker
						value={form.issue_date}
						onChange={(v) => set('issue_date', v)}
					/>
				</FormField>
				<FormField
					label='Trích yếu'
					className={sem.full}
				>
					<textarea
						className={sem.formInput}
						value={form.title}
						maxLength={500}
						rows={2}
						placeholder='VD: Quyết định tổ chức hội nghị khoa học thường niên'
						onChange={(e) => set('title', e.target.value)}
					/>
				</FormField>
				<FormField
					label='File đính kèm'
					className={sem.full}
				>
					{current && !removeFile && !file && (
						<div className={s.fileCurrent}>
							<FileSvg aria-hidden='true' />
							<span className={s.fileName}>{current.file_name}</span>
							<button
								type='button'
								className={s.btnUndo}
								onClick={() => onOpenFile(current)}
							>
								<EyeSvg aria-hidden='true' /> Xem
							</button>
							<button
								type='button'
								className={s.btnUndo}
								disabled={saving}
								onClick={() => setRemoveFile(true)}
							>
								<TrashSvg aria-hidden='true' /> Bỏ file
							</button>
						</div>
					)}
					{current && removeFile && !file && (
						<div className={s.fileCurrent}>
							<span className={s.fileName}>File “{current.file_name}” sẽ bị bỏ khi lưu.</span>
							<button
								type='button'
								className={s.btnUndo}
								onClick={() => setRemoveFile(false)}
							>
								Hoàn tác
							</button>
						</div>
					)}
					<FileDropzone
						value={file}
						onChange={(f) => {
							setFile(f);
							setRemoveFile(false);
						}}
						accept={ACCEPT}
						hint={`PDF, Word (.docx) hoặc ảnh — tối đa ${maxSizeMB}MB${current ? '. Chọn file mới sẽ thay file hiện có' : ''}`}
						maxSizeMB={maxSizeMB}
						compact
						disabled={saving}
					/>
				</FormField>
			</div>
		</Modal>
	);
}
