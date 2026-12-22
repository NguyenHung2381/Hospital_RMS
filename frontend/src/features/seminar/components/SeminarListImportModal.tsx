import { useState } from 'react';
import { CheckSvg, DownloadSvg, UploadSvg } from '@/assets/icons';
import { Badge, FileDropzone, HelpTip, Modal, ModalCancelButton } from '@/shared/components';
import { InlineLoading } from '@/shared/components/Loading';
import m from '@/shared/components/Modal/Modal.module.css';
import { downloadSeminarImportTemplate, importSeminarsExcel } from '../api/seminarApi';
import { useSeminarEventTypes } from '../hooks/useSeminarEventTypes';
import type { SeminarListImportResult, SeminarListImportRow } from '../types/seminar.type';
import { saveBlob } from '@/shared/utils/saveBlob';
import styles from '../pages/Seminar.module.css';
import imp from './ImportModal.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { Pagination } from '@/shared/components/Table/Pagination';
import { fmtDate } from './detail/detailUtils';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';

const fmtTime = (r: SeminarListImportRow) => {
	if (r.start_date) {
		return r.end_date && r.end_date !== r.start_date
			? `${fmtDate(r.start_date)} – ${fmtDate(r.end_date)}`
			: fmtDate(r.start_date);
	}
	return r.date_text || (r.event_year ? String(r.event_year) : '—');
};

// Nhập DANH SÁCH hội thảo/hội nghị từ Excel: chọn file → dry-run xem trước
// (dòng lỗi / trùng bị bỏ qua) → xác nhận nhập các dòng hợp lệ.
export function SeminarListImportModal({
	onClose,
	onDone,
}: {
	onClose: () => void;
	onDone: () => void;
}) {
	const { typeName } = useSeminarEventTypes();
	const [file, setFile] = useState<File | null>(null);
	const { loading, run } = useAsyncAction();
	const [error, setError] = useState('');
	const [preview, setPreview] = useState<SeminarListImportResult | null>(null);
	const [result, setResult] = useState<SeminarListImportResult | null>(null);
	const [downloading, setDownloading] = useState(false);

	const onPickFile = async (f: File | null) => {
		setFile(f);
		setResult(null);
		setPreview(null);
		setError('');
		if (!f) return;
		await run(async () => {
			setPreview(await importSeminarsExcel(f, true));
		}, 'Đọc file thất bại', setError);
	};

	const commit = async () => {
		if (!file) return;
		setError('');
		await run(async () => {
			setResult(await importSeminarsExcel(file, false));
			onDone();
		}, 'Nhập danh sách thất bại', setError);
	};

	const downloadTemplate = async () => {
		setDownloading(true);
		try {
			saveBlob(await downloadSeminarImportTemplate(), 'mau-nhap-hoi-thao.xlsx');
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Tải file mẫu thất bại');
		} finally {
			setDownloading(false);
		}
	};

	const rows = preview?.rows ?? [];
	const pg = useClientPaging(rows);
	const s = preview?.summary;

	return (
		<Modal
			open
			onClose={onClose}
			icon={<UploadSvg />}
			title='Nhập hội thảo / hội nghị từ Excel'
			className={styles.modal}
			bodyClassName={`${styles.modalBody} ${imp.body}`}
			footer={
				<>
					<ModalCancelButton
						className={styles.btnCancel}
						onClick={onClose}
						disabled={loading}
					>
						{result ? 'Đóng' : 'Hủy'}
					</ModalCancelButton>
					{!result && (
						<button
							type='button'
							className={styles.btnPrimary}
							onClick={commit}
							disabled={loading || !s || s.importable === 0}
						>
							{loading && <span className={styles.spinner} />}
							Nhập {s?.importable || ''} sự kiện
						</button>
					)}
				</>
			}
		>
			{!result && (
				<>
					<div className={m.formGroup}>
						<div className={imp.fileHead}>
							<span className={m.formLabelRow}>
								<span className={m.formLabel}>File Excel (.xlsx)</span>
								<HelpTip>
									Dùng file mẫu hoặc file "Xuất Excel" của hệ thống. Bắt buộc: cột Tên hội thảo/hội nghị. Dòng
									trùng tên và năm với dữ liệu đã có sẽ bị bỏ qua.
								</HelpTip>
							</span>
							<button
								type='button'
								className={styles.btnGhost}
								onClick={downloadTemplate}
								disabled={downloading}
							>
								{downloading ? <span className={styles.spinner} /> : <DownloadSvg />}
								Tải file mẫu
							</button>
						</div>
						<FileDropzone
							value={file}
							onChange={onPickFile}
							accept='.xlsx'
							disabled={loading}
						/>
					</div>

					{loading && <InlineLoading label='Đang đọc file…' />}
					{error && <div className={styles.fieldError}>{error}</div>}

					{s && (
						<>
							<div className={`${styles.noticeBox} ${s.importable > 0 ? styles.noticeOk : styles.noticeWarn}`}>
								<CheckSvg />
								<span>
									Đọc được <b>{s.total}</b> dòng · <b>{s.importable}</b> sẽ được nhập
									{s.duplicates > 0 && <> · {s.duplicates} trùng</>}
									{s.invalid > 0 && <> · {s.invalid} có lỗi</>}
								</span>
							</div>

							<div className={styles.importPreview}>
								<table className={styles.table}>
									<thead>
										<tr>
											<th className={tbl.thIdx}>Dòng</th>
											<th>Tên hội thảo / hội nghị</th>
											<th>Hình thức</th>
											<th>Thời gian</th>
											<th>Địa điểm</th>
											<th>CME</th>
											<th>Trạng thái</th>
										</tr>
									</thead>
									<tbody>
										{pg.paged.map((r) => {
											const bad = r.errors.length > 0;
											return (
												<tr
													key={r.row}
													style={bad || r.duplicate ? { opacity: 0.65 } : undefined}
												>
													<td className={styles.tdIdx}>{r.row}</td>
													<td>
														<span className={tbl.cellTitle}>{r.title}</span>
														{[...r.errors, ...r.warnings].map((w, j) => (
															<div
																key={j}
																className={styles.rowWarn}
															>
																{w}
															</div>
														))}
													</td>
													<td>{typeName(r.event_type)}</td>
													<td>{fmtTime(r)}</td>
													<td>{r.location || <span className={styles.muted}>—</span>}</td>
													<td>
														{r.grants_cme ? (
															`Có${r.cme_default_credits != null ? ` · ${r.cme_default_credits} TC` : ''}`
														) : (
															<span className={styles.muted}>—</span>
														)}
													</td>
													<td>
														{bad ? (
															<Badge tone='red'>Lỗi</Badge>
														) : r.duplicate ? (
															<Badge tone='amber'>Trùng</Badge>
														) : (
															<Badge tone='green'>Hợp lệ</Badge>
														)}
													</td>
												</tr>
											);
										})}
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
							Đã nhập <b>{result.inserted}</b> sự kiện
							{result.summary.duplicates > 0 && <>, bỏ qua {result.summary.duplicates} dòng trùng</>}
							{result.summary.invalid > 0 && <>, {result.summary.invalid} dòng lỗi</>}.
						</span>
					</div>
					{result.failures && result.failures.length > 0 && (
						<ul className={styles.warnList}>
							{result.failures.map((w, i) => (
								<li key={i}>{w}</li>
							))}
						</ul>
					)}
				</>
			)}
		</Modal>
	);
}
