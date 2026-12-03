import { useState } from 'react';
import { CheckSvg, UploadSvg, WarnSvg } from '@/assets/icons';
import { Badge, FileDropzone, Modal, Toggle } from '@/shared/components';
import { ImportTemplateNote } from '@/shared/components/Excel/ImportTemplateNote';
import { FormField } from '@/shared/components/Input/FormField';
import { InlineLoading } from '@/shared/components/Loading';
import { Pagination } from '@/shared/components/Table/Pagination';
import tbl from '@/shared/components/Table/Table.module.css';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { formatDateOr } from '@/shared/utils';
import { downloadStaffLicenseTemplate, importStaffLicensesExcel } from '../api/staffLicenseApi';
import { IMPORT_FIELD_LABELS, type LicenseImportResult } from '../types/staffLicense.type';
import styles from '../pages/StaffLicenses.module.css';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';

const GENDER_LABELS: Record<string, string> = { male: 'Nam', female: 'Nữ', other: 'Khác' };
// Giá trị cũ / mới: chuỗi, số (số năm kinh nghiệm) hoặc true/false (NHD đủ điều kiện)
const fmt = (field: string, v: string | number | boolean | null) =>
	field === 'mentor_eligible'
		? v
			? 'Có'
			: 'Không'
		: field.endsWith('_date') || field === 'date_of_birth'
			? formatDateOr(v as string | null)
			: field === 'gender'
				? (GENDER_LABELS[String(v ?? '')] ?? v ?? '—')
				: String(v ?? '—');

// Cập nhật CCHN từ file "Danh sách người hành nghề": chọn file → dry-run liệt kê
// các dòng mới/thay đổi so với hệ thống → xác nhận ghi.
export function StaffLicenseImportModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
	const [file, setFile] = useState<File | null>(null);
	const { loading, run } = useAsyncAction();
	const [error, setError] = useState('');
	const [preview, setPreview] = useState<LicenseImportResult | null>(null);
	const [result, setResult] = useState<LicenseImportResult | null>(null);
	// File là Phụ lục 1 "Danh sách người hướng dẫn thực hành" ⇒ đánh dấu NHD đủ điều kiện
	const [markMentor, setMarkMentor] = useState(false);

	const onPickFile = async (f: File | null, mark = markMentor) => {
		setFile(f);
		setResult(null);
		setPreview(null);
		setError('');
		if (!f) return;
		await run(async () => {
			setPreview(await importStaffLicensesExcel(f, true, undefined, mark));
		}, 'Đọc file thất bại', setError);
	};

	const commit = async () => {
		if (!file || !preview) return;
		setError('');
		await run(async () => {
			// Gửi kèm đúng các thay đổi đang hiển thị: ai sửa hồ sơ sau lúc xem trước thì không bị file đè
			const expected = (preview.rows ?? []).flatMap((r) => r.changes.map((c) => c.token));
			setResult(await importStaffLicensesExcel(file, false, expected, markMentor));
			onDone();
		}, 'Cập nhật thất bại', setError);
	};

	const rows = preview?.rows ?? [];
	const pg = useClientPaging(rows);
	const s = preview?.summary;
	const notes = [
		...(preview?.skipped ?? []).map((x) => `Dòng ${x.row} (${x.full_name}): ${x.reason} — bỏ qua`),
		...(preview?.warnings ?? []),
	];

	return (
		<Modal
			open
			onClose={onClose}
			// Đã có bản xem trước chưa ghi → đóng phải hỏi (mất kết quả đối chiếu)
			dirty={!!preview && !result}
			icon={<UploadSvg />}
			title='Cập nhật CCHN từ Excel'
			subtitle='Khớp nhân sự theo MNV'
			className={`${styles.modal} ${styles.modalWide}`}
			bodyClassName={styles.modalBody}
			footer={
				<>
					<button type='button' className={styles.btnCancel} onClick={onClose} disabled={loading}>
						{result ? 'Đóng' : 'Hủy'}
					</button>
					{!result && (
						<button type='button' className={styles.btnConfirm} onClick={commit} disabled={loading || rows.length === 0}>
							{loading ? <span className={styles.spinner} /> : <UploadSvg />}
							Cập nhật {rows.length || ''} hồ sơ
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
							Đã cập nhật <b>{result.written}</b> hồ sơ CCHN.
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
					<ImportTemplateNote
						download={downloadStaffLicenseTemplate}
						fileName='mau-cap-nhat-cchn.xlsx'
						onError={setError}
					>
						Bắt buộc: <b>MNV</b> và <b>Số CCHN</b>. Ô để trống giữ nguyên dữ liệu cũ; MNV chưa có trong hệ thống sẽ bị
						bỏ qua.
					</ImportTemplateNote>

					<FormField
						label='Danh sách người hướng dẫn thực hành (Phụ lục 1)'
						hint='Bật khi file là danh sách người hướng dẫn: chỉ đánh dấu những người trong file là đủ điều kiện hướng dẫn, không sửa thông tin CCHN.'
					>
						<Toggle
							on={markMentor}
							disabled={loading}
							onChange={() => {
								const next = !markMentor;
								setMarkMentor(next);
								if (file) void onPickFile(file, next);
							}}
							label='File là danh sách người hướng dẫn thực hành đủ điều kiện'
						/>
					</FormField>

					<FormField label='File Excel (.xlsx)'>
						<FileDropzone value={file} onChange={(f) => onPickFile(f)} accept='.xlsx' disabled={loading} />
					</FormField>

					{loading && <InlineLoading label='Đang đọc file…' />}
					{error && <div className={styles.fieldError}>{error}</div>}

					{s && (
						<>
							{/* Có dòng bỏ qua → khung vàng để người dùng đọc danh sách lý do bên dưới */}
							<div
								className={`${styles.noticeBox} ${s.skipped > 0 ? styles.noticeWarn : styles.noticeOk}`}
								style={{ marginTop: 12 }}
							>
								{s.skipped > 0 ? <WarnSvg /> : <CheckSvg />}
								<span>
									Đọc <b>{s.total}</b> dòng · <b>{s.new}</b> hồ sơ mới · <b>{s.changed}</b> thay đổi ·{' '}
									{s.unchanged} không đổi · {s.skipped} bỏ qua.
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
															{r.changes.map((c) => (
																<div key={c.field} className={tbl.cellSub}>
																	{IMPORT_FIELD_LABELS[c.field]}: {r.status === 'changed' && <s>{fmt(c.field, c.old)}</s>} →{' '}
																	<b>{fmt(c.field, c.new)}</b>
																</div>
															))}
														</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
									<Pagination {...pg.pagination} itemLabel='dòng' />
								</>
							)}
						</>
					)}
				</>
			)}
		</Modal>
	);
}
