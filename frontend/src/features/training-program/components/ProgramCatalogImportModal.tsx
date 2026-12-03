import { FormField } from '@/shared/components/Input/FormField';
import { useState, type CSSProperties } from 'react';
import { CheckSvg, UploadSvg } from '@/assets/icons';
import { FileDropzone, Modal } from '@/shared/components';
import { ImportTemplateNote } from '@/shared/components/Excel/ImportTemplateNote';
import { InlineLoading } from '@/shared/components/Loading';
import {
	downloadProgramCatalogTemplate,
	importProgramCatalog,
	type CatalogImportResult,
	type CatalogImportStatus,
} from '../api/trainingProgramApi';
import styles from '../pages/TrainingPrograms.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';

const STATUS_TAG: Record<CatalogImportStatus, { label: string; style?: CSSProperties }> = {
	new: { label: 'Mới', style: { background: 'var(--tone-green-bg)', color: 'var(--tone-green-fg)' } },
	update: { label: 'Cập nhật' },
	// Không ghi dòng này — lý do nằm trong danh sách cảnh báo
	skipped: { label: 'Bỏ qua', style: { background: 'var(--tone-red-bg)', color: 'var(--tone-red-fg)' } },
};

const StatusTag = ({ status }: { status: CatalogImportStatus }) => (
	<span className={styles.badge} style={STATUS_TAG[status].style}>
		{STATUS_TAG[status].label}
	</span>
);

// Nhập danh mục chương trình + vòng thực hành từ file Excel của phòng Đào tạo
// (sheet "Mã CT" và "Bài học"): chọn file → xem trước → xác nhận. Backend cập
// nhật theo mã nên nhập lại nhiều lần an toàn — xem programCatalogImportService.
export function ProgramCatalogImportModal({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
	const [file, setFile] = useState<File | null>(null);
	const { loading, run } = useAsyncAction();
	const [error, setError] = useState('');
	const [preview, setPreview] = useState<CatalogImportResult | null>(null);
	const [result, setResult] = useState<CatalogImportResult | null>(null);

	const onPickFile = async (f: File | null) => {
		setFile(f);
		setResult(null);
		setPreview(null);
		setError('');
		if (!f) return;
		await run(async () => {
			setPreview(await importProgramCatalog(f, true));
		}, 'Đọc file thất bại', setError);
	};

	const commit = async () => {
		if (!file) return;
		setError('');
		await run(async () => {
			setResult(await importProgramCatalog(file, false));
			onImported();
		}, 'Nhập danh mục thất bại', setError);
	};

	const s = preview?.summary;
	const warnings = (result ?? preview)?.warnings ?? [];

	return (
		<Modal
			open
			onClose={onClose}
			icon={<UploadSvg />}
			title='Nhập danh mục chương trình'
			subtitle='Chương trình đào tạo và vòng thực hành GPHN'
			size='xl'
			bodyClassName={styles.modalBody}
			footer={
				<>
					<button type='button'
						className={styles.btnCancel}
						onClick={onClose}
						disabled={loading}
					>
						{result ? 'Đóng' : 'Hủy'}
					</button>
					{!result && (
						<button type='button'
							className={styles.btnConfirm}
							onClick={commit}
							disabled={loading || !s?.programs_total}
						>
							{loading ? <span className={styles.spinner} /> : <UploadSvg />}
							Nhập {s ? `${s.programs_total} chương trình, ${s.lessons_total} vòng` : ''}
						</button>
					)}
				</>
			}
		>
			{!result && (
				<>
					<ImportTemplateNote
						download={downloadProgramCatalogTemplate}
						fileName='mau-nhap-danh-muc-chuong-trinh.xlsx'
						onError={setError}
					>
						Bắt buộc: <b>Mã</b> và <b>Tên chương trình</b>. Trùng mã thì cập nhật; ô để trống giữ nguyên dữ liệu cũ.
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

					{s && preview && (
						<>
							<div
								className={`${styles.noticeBox} ${styles.noticeOk}`}
								style={{ marginTop: 12 }}
							>
								<CheckSvg />
								<span>
									<b>{s.programs_total}</b> chương trình ({s.programs_new} mới
									{s.programs_skipped > 0 && `, ${s.programs_skipped} bỏ qua`}) · <b>{s.lessons_total}</b> vòng thực
									hành ({s.lessons_new} mới{s.lessons_skipped > 0 && `, ${s.lessons_skipped} bỏ qua`}) ·{' '}
									{warnings.length} cảnh báo.
								</span>
							</div>
							{warnings.length > 0 && (
								<ul className={styles.warnList}>
									{warnings.map((w, i) => (
										<li key={i}>{w}</li>
									))}
								</ul>
							)}

							{!!preview.lessons?.length && (
								<div className={styles.importPreview}>
									<table className={styles.table}>
										<thead>
											<tr>
												<th>Chương trình</th>
												<th>Vòng</th>
												<th>Thời lượng</th>
												<th>Khoa được chọn</th>
												<th />
											</tr>
										</thead>
										<tbody>
											{preview.lessons.map((l) => (
												<tr key={l.row}>
													<td>{l.program_code}</td>
													<td>
														<span className={tbl.cellTitle}>{l.code}</span>
														<div className={styles.descText}>{l.title}</div>
													</td>
													<td>{l.duration ?? '—'}</td>
													<td>
														{l.departments.map((d) => d.name).join(', ') || '—'}
														{l.allow_split && <div className={styles.descText}>Chia thời gian cho nhiều khoa</div>}
													</td>
													<td>
														<StatusTag status={l.status} />
													</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							)}

							<div className={styles.importPreview}>
								<table className={styles.table}>
									<thead>
										<tr>
											<th>Mã</th>
											<th>Chương trình</th>
											<th>Thời lượng</th>
											<th>Khoa phụ trách</th>
											<th />
										</tr>
									</thead>
									<tbody>
										{preview.programs?.map((p) => (
											<tr key={p.row}>
												<td>{p.code}</td>
												<td>
													<span className={tbl.cellTitle}>{p.name}</span>
													{p.target_audience && <div className={styles.descText}>{p.target_audience}</div>}
												</td>
												<td>{p.duration ?? '—'}</td>
												<td>{p.department_name ?? p.department_note ?? '—'}</td>
												<td>
													<StatusTag status={p.status} />
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						</>
					)}
				</>
			)}

			{result && (
				<>
					<div className={`${styles.noticeBox} ${styles.noticeOk}`}>
						<CheckSvg />
						<span>
							Chương trình: <b>{result.programs_created}</b> mới, <b>{result.programs_updated}</b> cập nhật ·
							Vòng: <b>{result.lessons_created}</b> mới, <b>{result.lessons_updated}</b> cập nhật ·{' '}
							<b>{result.links_created}</b> lượt gắn vòng vào chương trình.
						</span>
					</div>
					{warnings.length > 0 && (
						<ul className={styles.warnList}>
							{warnings.map((w, i) => (
								<li key={i}>{w}</li>
							))}
						</ul>
					)}
				</>
			)}
		</Modal>
	);
}
