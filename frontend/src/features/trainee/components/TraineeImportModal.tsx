import { FormField } from '@/shared/components/Input/FormField';
import { useState } from 'react';
import { CheckSvg, UploadSvg } from '@/assets/icons';
import { FileDropzone, Modal } from '@/shared/components';
import { ImportTemplateNote } from '@/shared/components/Excel/ImportTemplateNote';
import { InlineLoading } from '@/shared/components/Loading';
import { downloadTraineeImportTemplate, importTraineesExcel } from '../api/traineeApi';
import type { TraineeImportResult } from '../types/trainee.type';
import styles from '../pages/Trainees.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { usePermission } from '@/shared/hooks/usePermission';
import { Pagination } from '@/shared/components/Table/Pagination';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';

// Nhập học viên hàng loạt từ Excel: chọn file → dry-run xem trước từng dòng
// (khớp đối tượng học viên/khoa/phòng) → xác nhận nhập. Mirror
// ParticipantImportModal.tsx (seminar) — cùng cơ chế dry_run/commit ở backend.
export function TraineeImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
	// Khớp theo CCCD lộ CCCD nào có hồ sơ ⇒ backend chỉ nhận file có CCCD từ người được xem CCCD
	const canUseCccd = usePermission().has('trainees:read_sensitive');
	const [file, setFile] = useState<File | null>(null);
	const { loading, run } = useAsyncAction();
	const [error, setError] = useState('');
	const [preview, setPreview] = useState<TraineeImportResult | null>(null);
	const [result, setResult] = useState<TraineeImportResult | null>(null);

	const runDryRun = async (f: File) => {
		setError('');
		setPreview(null);
		await run(async () => {
			setPreview(await importTraineesExcel(f, true));
		}, 'Đọc file thất bại', setError);
	};

	const onPickFile = (f: File | null) => {
		setFile(f);
		setResult(null);
		if (f) runDryRun(f);
	};

	const commit = async () => {
		if (!file) return;
		setError('');
		await run(async () => {
			const res = await importTraineesExcel(file, false);
			setResult(res);
			onDone();
		}, 'Nhập danh sách thất bại', setError);
	};

	const rows = preview?.rows ?? [];
	const pg = useClientPaging(rows);
	const s = preview?.summary;

	return (
		<Modal
			open
			onClose={onClose}
			// Đã có bản xem trước chưa ghi → đóng phải hỏi (mất kết quả đối chiếu)
			dirty={!!preview && !result}
			icon={<UploadSvg />}
			title='Nhập học viên từ Excel'
			subtitle='Xem trước từng dòng rồi mới nhập'
			className={styles.modal}
			bodyClassName={styles.modalBody}
			footer={
				<>
					<button type='button' className={styles.btnCancel} onClick={onClose} disabled={loading}>
						{result ? 'Đóng' : 'Hủy'}
					</button>
					{!result && (
						<button type='button' className={styles.btnConfirm} onClick={commit} disabled={loading || !preview || rows.length === 0}>
							{loading ? <span className={styles.spinner} /> : <UploadSvg />}
							Nhập {rows.length || ''} dòng
						</button>
					)}
				</>
			}
		>
			{!result && (
				<>
					<ImportTemplateNote
						download={downloadTraineeImportTemplate}
						fileName='mau-nhap-hoc-vien.xlsx'
						onError={setError}
					>
						Bắt buộc: <b>Họ và tên</b>.{' '}
						{canUseCccd ? (
							'Học viên trùng CCCD sẽ được cập nhật, còn lại thêm mới.'
						) : (
							<>
								Để trống cột <b>CCCD</b> (cần quyền xem dữ liệu nhạy cảm) — mọi dòng sẽ được thêm mới.
							</>
						)}
					</ImportTemplateNote>

					<FormField label='File Excel (.xlsx)'>
						<FileDropzone
							value={file}
							onChange={onPickFile}
							accept='.xlsx'
							disabled={loading}
						/>
					</FormField>

					{loading && <InlineLoading label='Đang đọc file…' />}
					{error && <div className={styles.fieldError}>{error}</div>}

					{s && (
						<>
							<div className={`${styles.noticeBox} ${styles.noticeOk}`} style={{ marginTop: 12 }}>
								<CheckSvg />
								<span>
									Đọc được <b>{s.total}</b> dòng · {s.new} học viên mới · {s.update} cập nhật (trùng CCCD) · {s.matched_type} khớp đối tượng ·{' '}
									{s.matched_department} khớp khoa/phòng.
								</span>
							</div>

							{preview!.warnings.length > 0 && (
								<ul className={styles.warnList}>
									{preview!.warnings.slice(0, 50).map((w, i) => (
										<li key={i}>{w}</li>
									))}
									{preview!.warnings.length > 50 && (
										<li>…và {preview!.warnings.length - 50} cảnh báo khác</li>
									)}
								</ul>
							)}

							<div className={styles.importPreview}>
								<table className={styles.table}>
									<thead>
										<tr>
											<th className={tbl.thIdx}>STT</th>
											<th>Họ tên</th>
											<th>Thao tác</th>
<th>Đối tượng</th>
											<th>Khoa/phòng</th>
											<th>SĐT</th>
											<th>Email</th>
										</tr>
									</thead>
									<tbody>
										{pg.paged.map((r, i) => (
											<tr key={r.row}>
												<td className={styles.tdIdx}>{pg.offset + i + 1}</td>
												<td>
													<span className={tbl.cellTitle}>{r.full_name}</span>
													{r.warnings.map((w, j) => (
														<div key={j} className={styles.rowWarn}>
															{w}
														</div>
													))}
												</td>
												<td>{r.action === 'new' ? 'Thêm mới' : r.action === 'update' ? 'Cập nhật' : 'Trùng dòng trên'}</td>
<td>{r.trainee_type_raw || '—'}</td>
												<td>{r.department_raw || '—'}</td>
												<td>{r.phone || '—'}</td>
												<td>{r.email || '—'}</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
							<Pagination
								{...pg.pagination}
								itemLabel='dòng'
							/>
						</>
					)}
				</>
			)}

			{result && (
				<>
					<div className={`${styles.noticeBox} ${styles.noticeOk}`}>
						<CheckSvg />
						<span>
							Đã thêm <b>{result.inserted}</b> học viên mới, cập nhật <b>{result.updated ?? 0}</b> học viên đã có.
						</span>
					</div>
					{result.warnings.length > 0 && (
						<ul className={styles.warnList}>
							{result.warnings.slice(0, 50).map((w, i) => (
								<li key={i}>{w}</li>
							))}
						</ul>
					)}
				</>
			)}
		</Modal>
	);
}
