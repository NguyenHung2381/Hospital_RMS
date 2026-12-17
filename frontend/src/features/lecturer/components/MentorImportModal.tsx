import { useState } from 'react';
import { CheckSvg, UploadSvg, WarnSvg } from '@/assets/icons';
import { Badge, FileDropzone, FormField, Modal, ToggleField } from '@/shared/components';
import { InlineLoading } from '@/shared/components/Loading';
import { Pagination } from '@/shared/components/Table/Pagination';
import tbl from '@/shared/components/Table/Table.module.css';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { importPracticeMentorsExcel } from '../api/mentorApi';
import type { MentorImportResult } from '../types/mentor.type';
// Cùng kiểu hộp thoại nhập Excel của màn Hồ sơ hành nghề
import styles from '../../staff-license/pages/StaffLicenses.module.css';

const FIELD_LABELS = { department: 'Khoa hướng dẫn', experience_years: 'Số năm kinh nghiệm' } as const;

// Nhập Phụ lục 1 "Danh sách người hướng dẫn thực hành": chọn file → xem trước thêm mới / đổi khoa,
// số năm / bỏ khỏi danh sách → xác nhận ghi.
export function MentorImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
	const [file, setFile] = useState<File | null>(null);
	const [removeMissing, setRemoveMissing] = useState(false);
	const { loading, run } = useAsyncAction();
	const [error, setError] = useState('');
	const [preview, setPreview] = useState<MentorImportResult | null>(null);
	const [result, setResult] = useState<MentorImportResult | null>(null);

	const load = async (f: File | null, remove = removeMissing) => {
		setFile(f);
		setPreview(null);
		setResult(null);
		setError('');
		if (!f) return;
		await run(async () => setPreview(await importPracticeMentorsExcel(f, true, remove)), 'Đọc file thất bại', setError);
	};

	const commit = async () => {
		if (!file) return;
		setError('');
		await run(async () => {
			setResult(await importPracticeMentorsExcel(file, false, removeMissing));
			onDone();
		}, 'Nhập danh sách thất bại', setError);
	};

	const rows = preview?.rows ?? [];
	const removed = Array.isArray(preview?.removed) ? preview.removed : [];
	const pg = useClientPaging(rows);
	const s = preview?.summary;
	const notes = [
		...(preview?.skipped ?? []).map((x) => `Dòng ${x.row} (${x.full_name || x.staff_no}): ${x.reason} — bỏ qua`),
		...(preview?.warnings ?? []),
	];
	const writeCount = rows.length + removed.length;

	return (
		<Modal
			open
			onClose={onClose}
			dirty={!!preview && !result}
			icon={<UploadSvg />}
			title='Nhập Phụ lục 1 — người hướng dẫn thực hành'
			subtitle='Khớp nhân sự theo MNV, ghi khoa hướng dẫn và số năm kinh nghiệm'
			className={`${styles.modal} ${styles.modalWide}`}
			bodyClassName={styles.modalBody}
			footer={
				<>
					<button type='button' className={styles.btnCancel} onClick={onClose} disabled={loading}>
						{result ? 'Đóng' : 'Hủy'}
					</button>
					{!result && (
						<button
							type='button'
							className={styles.btnConfirm}
							onClick={commit}
							disabled={loading || writeCount === 0}
						>
							{loading ? <span className={styles.spinner} /> : <UploadSvg />}
							Cập nhật {writeCount || ''} người
						</button>
					)}
				</>
			}
		>
			{result ? (
				<>
					<div className={`${styles.noticeBox} ${styles.noticeOk}`}>
						<CheckSvg />
						<span>
							Đã ghi <b>{result.written ?? 0}</b> người hướng dẫn
							{typeof result.removed === 'number' && result.removed > 0 && (
								<>
									{' '}
									· bỏ <b>{result.removed}</b> người khỏi danh sách
								</>
							)}
							.
						</span>
					</div>
					{result.warnings.length > 0 && (
						<ul className={styles.warnList}>
							{result.warnings.map((w, i) => (
								<li key={i}>{w}</li>
							))}
						</ul>
					)}
				</>
			) : (
				<>
					<div className={tbl.cellSub}>
						File cần cột <b>MNV</b>, <b>Họ và tên</b>, <b>Khoa/phòng/TT</b> (khoa hướng dẫn) và{' '}
						<b>Số năm kinh nghiệm</b>. Các cột CCHN trong Phụ lục 1 không được ghi — CCHN cập nhật ở màn Hồ sơ hành
						nghề. Ô khoa không nhận ra được thì giữ khoa đang có và báo lại bên dưới.
					</div>
					<ToggleField
						label='Bỏ khỏi danh sách những người không có trong file'
						help='Bật khi file là danh sách đầy đủ đã được duyệt. Vòng thực hành đã gán những người này giữ nguyên, chỉ là không chọn mới được.'
						checked={removeMissing}
						disabled={loading}
						onChange={(next) => {
							setRemoveMissing(next);
							if (file) void load(file, next);
						}}
					/>
					<FormField label='File Excel (.xlsx)'>
						<FileDropzone value={file} onChange={(f) => load(f)} accept='.xlsx' disabled={loading} />
					</FormField>

					{loading && <InlineLoading label='Đang đọc file…' />}
					{error && <div className={styles.fieldError}>{error}</div>}

					{s && (
						<>
							<div className={`${styles.noticeBox} ${s.skipped > 0 || notes.length > 0 ? styles.noticeWarn : styles.noticeOk}`}>
								{s.skipped > 0 || notes.length > 0 ? <WarnSvg /> : <CheckSvg />}
								<span>
									Đọc <b>{s.total}</b> dòng · <b>{s.new}</b> thêm mới · <b>{s.changed}</b> thay đổi · {s.unchanged}{' '}
									không đổi
									{removeMissing && (
										<>
											{' '}
											· <b>{s.removed}</b> bỏ khỏi danh sách
										</>
									)}{' '}
									· {s.skipped} bỏ qua.
								</span>
							</div>

							{notes.length > 0 && (
								<ul className={styles.warnList}>
									{notes.map((w, i) => (
										<li key={i}>{w}</li>
									))}
								</ul>
							)}

							{rows.length > 0 && (
								<>
									<div className={styles.importPreview}>
										<table className={styles.table}>
											<thead>
												<tr>
													<th className={tbl.thIdx}>Dòng</th>
													<th>MNV</th>
													<th>Họ tên</th>
													<th>Thay đổi</th>
												</tr>
											</thead>
											<tbody>
												{pg.paged.map((r) => (
													<tr key={r.row}>
														<td className={tbl.tdIdx}>{r.row}</td>
														<td className={tbl.cellCode}>{r.staff_number}</td>
														<td>
															<span className={tbl.cellTitle}>{r.full_name}</span>
															{r.status === 'new' && (
																<Badge tone='green' style={{ marginLeft: 6 }}>
																	Mới
																</Badge>
															)}
														</td>
														<td>
															{r.status === 'new' ? (
																<div className={tbl.cellSub}>
																	{r.department_name ?? '—'}
																	{r.experience_years != null ? ` · ${r.experience_years} năm kinh nghiệm` : ''}
																</div>
															) : (
																r.changes.map((c) => (
																	<div key={c.field} className={tbl.cellSub}>
																		{FIELD_LABELS[c.field]}: <s>{c.old ?? '—'}</s> → <b>{c.new ?? '—'}</b>
																	</div>
																))
															)}
														</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
									<Pagination {...pg.pagination} itemLabel='dòng' />
								</>
							)}

							{removed.length > 0 && (
								<>
									<div className={tbl.cellSub}>
										Bỏ khỏi danh sách ({removed.length}):{' '}
										{removed.map((m) => `${m.full_name} (MNV ${m.staff_number})`).join(', ')}
									</div>
								</>
							)}
						</>
					)}
				</>
			)}
		</Modal>
	);
}
