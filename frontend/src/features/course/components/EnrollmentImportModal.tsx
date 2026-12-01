import { useState } from 'react';
import { CheckSvg, DownloadSvg, InfoSvg, UploadSvg } from '@/assets/icons';
import { Badge, FileDropzone, Modal, ModalActions } from '@/shared/components';
import type { BadgeTone } from '@/shared/components/Badge/badgeTone';
import { FormField } from '@/shared/components/Input/FormField';
import { SearchableSelect } from '@/shared/components/Input/SearchableSelect';
import { InlineLoading } from '@/shared/components/Loading';
import { Pagination } from '@/shared/components/Table/Pagination';
import tbl from '@/shared/components/Table/Table.module.css';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { usePermission } from '@/shared/hooks/usePermission';
import { formatDateVN } from '@/shared/utils/formatDate';
import { fileTitle, saveBlob } from '@/shared/utils/saveBlob';
import {
	downloadEnrollmentImportTemplate,
	importEnrollments,
	type EnrollmentImportResult,
	type EnrollmentImportRow,
	type EnrollmentImportStatus,
} from '../api/courseApi';
import type { CourseProgramLink } from '../types/course.type';
import styles from '../pages/Courses.module.css';
import m from './SessionLecturerImportModal.module.css';

const STATUS: Record<EnrollmentImportStatus, { label: string; tone: BadgeTone }> = {
	enroll: { label: 'Ghi danh', tone: 'blue' },
	new: { label: 'Tạo hồ sơ + ghi danh', tone: 'teal' },
	approve: { label: 'Duyệt', tone: 'blue' },
	exists: { label: 'Đã ghi danh', tone: 'gray' },
	skipped: { label: 'Bỏ qua', tone: 'red' },
	done: { label: 'Đã ghi danh', tone: 'green' },
	failed: { label: 'Lỗi', tone: 'red' },
};
const MATCH_LABEL: Record<NonNullable<EnrollmentImportRow['match']>, string> = {
	staff: 'khớp mã NV',
	cccd: 'khớp CCCD',
	name_dob: 'khớp họ tên + ngày sinh',
	name_phone: 'khớp họ tên + SĐT',
};

function Row({ r, showProgram }: { r: EnrollmentImportRow; showProgram: boolean }) {
	const muted = r.status === 'exists' || r.status === 'skipped';
	const who = r.trainee_id
		? `${r.trainee_id} · ${r.match ? MATCH_LABEL[r.match] : ''}`
		: r.user_id
			? 'Nhân viên nội viện — tạo hồ sơ học viên'
			: r.status === 'skipped'
				? '—'
				: 'Học viên mới — tạo hồ sơ';
	const errorNote = r.status === 'skipped' || r.status === 'failed';
	return (
		<tr className={muted ? m.rowMuted : undefined}>
			<td className={m.tdRow}>{r.row}</td>
			<td>
				<span className={tbl.cellTitle}>{r.full_name}</span>
				{r.dob && <div className={tbl.cellSub}>{formatDateVN(r.dob)}</div>}
				{r.warnings.map((w, i) => (
					<div key={i} className={m.rowWarn}>
						{w}
					</div>
				))}
			</td>
			{showProgram && <td className={m.nowrap}>{r.program_label ?? '—'}</td>}
			<td className={tbl.cellSub}>{who}</td>
			<td>
				<Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
				{r.note && <div className={errorNote ? m.note : tbl.cellSub}>{r.note}</div>}
			</td>
		</tr>
	);
}

// Nhập danh sách học viên vào khóa từ Excel: tải file mẫu → chọn file → xem trước từng dòng
// (khớp học viên có sẵn theo Mã NV / CCCD / họ tên + ngày sinh / họ tên + SĐT, không thấy thì tạo
// hồ sơ) → xác nhận ghi danh. Xem enrollmentImportService (backend).
export function EnrollmentImportModal({
	courseId,
	courseName,
	programLinks,
	programId,
	onClose,
	onImported,
}: {
	courseId: string;
	courseName?: string;
	programLinks: CourseProgramLink[];
	/** Chương trình đang chọn ở danh sách — mặc định cho các dòng không ghi cột "Chương trình". */
	programId?: string | null;
	onClose: () => void;
	onImported: () => void;
}) {
	const multi = programLinks.length > 1;
	// Khớp theo CCCD lộ CCCD nào có hồ sơ ⇒ backend chỉ nhận file có CCCD từ người được xem CCCD
	const canUseCccd = usePermission().has('trainees:read_sensitive');
	const [program, setProgram] = useState(multi ? (programId ?? '') : '');
	const [file, setFile] = useState<File | null>(null);
	const [loading, setLoading] = useState(false);
	const [downloading, setDownloading] = useState(false);
	const [error, setError] = useState('');
	const [preview, setPreview] = useState<EnrollmentImportResult | null>(null);
	const [result, setResult] = useState<EnrollmentImportResult | null>(null);

	const shown = result ?? preview;
	const pg = useClientPaging(shown?.rows ?? []);

	const downloadTemplate = async () => {
		setDownloading(true);
		setError('');
		try {
			const blob = await downloadEnrollmentImportTemplate(courseId);
			saveBlob(blob, `Mẫu nhập học viên - ${fileTitle(courseName ?? '') || 'Khóa học'}.xlsx`);
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Không tải được file mẫu');
		} finally {
			setDownloading(false);
		}
	};

	const runPreview = async (f: File | null, prog: string) => {
		setPreview(null);
		setResult(null);
		setError('');
		if (!f) return;
		setLoading(true);
		try {
			setPreview(await importEnrollments(courseId, f, true, prog || null));
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Đọc file thất bại');
		} finally {
			setLoading(false);
		}
	};

	const commit = async () => {
		if (!file) return;
		setLoading(true);
		setError('');
		try {
			setResult(await importEnrollments(courseId, file, false, program || null));
			onImported();
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Nhập danh sách học viên thất bại');
		} finally {
			setLoading(false);
		}
	};

	const s = preview?.summary;
	const toApprove = s?.approve ?? 0;
	const toEnroll = s?.enroll ?? 0;
	const toWrite = toEnroll + toApprove;
	const warnings = shown?.warnings ?? [];
	const resultParts = [
		result?.approved && `${result.approved} đã duyệt`,
		result?.pending && `${result.pending} chờ duyệt`,
		result?.waitlisted && `${result.waitlisted} vào danh sách chờ`,
	].filter(Boolean);
	const programOptions = [
		{ id: '', name: 'Theo cột "Chương trình" trong file' },
		...programLinks.map((l) => ({
			id: l.program_id,
			name: l.program_code ? `${l.program_code} — ${l.program_name}` : l.program_name,
		})),
	];

	return (
		<Modal
			open
			onClose={onClose}
			size="xl"
			icon={<UploadSvg />}
			title="Nhập danh sách học viên (Excel)"
			subtitle="Ghi danh hàng loạt vào khóa học"
			bodyClassName={m.bodyGap}
			footer={
				result ? (
					<ModalActions onCancel={onClose} onConfirm={onClose} confirmLabel="Đóng" />
				) : (
					<ModalActions
						onCancel={onClose}
						onConfirm={() => void commit()}
						loading={loading}
						disabled={!toWrite}
						confirmLabel={
							toEnroll
								? `Ghi danh ${toEnroll} học viên${toApprove ? `, duyệt ${toApprove}` : ''}`
								: toApprove
									? `Duyệt ${toApprove} học viên`
									: 'Ghi danh'
						}
					/>
				)
			}
		>
			{!result && (
				<>
					<div className={`${styles.noticeBox} ${m.templateRow}`}>
						<InfoSvg />
						<span>
							{canUseCccd ? (
								<>
									Cột bắt buộc: <b>Họ và tên</b>. Nên có <b>CCCD</b> (hoặc <b>Mã NV</b> với nhân viên nội viện) để khớp
									đúng người; không có thì khớp theo họ tên + ngày sinh / SĐT.
								</>
							) : (
								<>
									Cột bắt buộc: <b>Họ và tên</b>. Để trống cột <b>CCCD</b> — nhập file có CCCD cần quyền xem dữ liệu nhạy
									cảm của học viên. Khớp người theo <b>Mã NV</b> (nhân viên nội viện) hoặc họ tên + ngày sinh / SĐT.
								</>
							)}{' '}
							Không tìm thấy thì <b>tạo hồ sơ học viên mới</b>{' '}
							từ các cột Ngày sinh, Giới tính, SĐT, Email, Khoa/phòng, Đối tượng, Trình độ…
							{multi && (
								<>
									{' '}
									Khóa nhiều chương trình: ghi cột <b>Chương trình</b> (mã) hoặc chọn bên dưới.
								</>
							)}{' '}
							Học viên đã có giữ nguyên hồ sơ; người đã ghi danh thì bỏ qua.
						</span>
						<button
							type="button"
							className={m.templateBtn}
							onClick={() => void downloadTemplate()}
							disabled={downloading}
						>
							<DownloadSvg /> {downloading ? 'Đang tạo…' : 'Tải file mẫu'}
						</button>
					</div>

					{multi && (
						<FormField label='Chương trình (dòng không ghi cột "Chương trình")'>
							<SearchableSelect
								options={programOptions}
								value={program}
								onChange={(v) => {
									setProgram(v);
									void runPreview(file, v);
								}}
								placeholder="Chọn chương trình"
								disabled={loading}
							/>
						</FormField>
					)}

					<FormField label="File Excel (.xlsx)">
						<FileDropzone
							value={file}
							onChange={(f) => {
								setFile(f);
								void runPreview(f, program);
							}}
							accept=".xlsx"
							disabled={loading}
						/>
					</FormField>
					{loading && <InlineLoading label={preview ? 'Đang ghi danh…' : 'Đang đọc file…'} />}
					{error && <div className={styles.fieldError}>{error}</div>}
				</>
			)}

			{shown && (
				<>
					<div className={`${styles.noticeBox} ${result || toWrite ? styles.noticeOk : ''} ${m.summary}`}>
						{result || toWrite ? <CheckSvg /> : <InfoSvg />}
						<span>
							{result ? (
								<>
									Đã ghi danh <b>{result.enrolled ?? 0}</b> học viên
									{resultParts.length > 0 && <> ({resultParts.join(', ')})</>}
									{!!result.trainees_created && (
										<>
											, tạo <b>{result.trainees_created}</b> hồ sơ học viên mới
										</>
									)}
									{!!result.failed && (
										<>
											, <b>{result.failed}</b> dòng lỗi
										</>
									)}
									.
								</>
							) : (
								<>
									<b>{s!.total}</b> dòng: <b>{s!.enroll}</b> sẽ ghi danh
									{s!.new_trainees > 0 && <> (tạo {s!.new_trainees} hồ sơ học viên mới)</>}
									{toApprove > 0 && (
										<>
											, <b>{toApprove}</b> đã ghi danh chờ duyệt sẽ được duyệt
										</>
									)}
									{s!.exists > 0 && <>, {s!.exists} đã ghi danh</>}
									{s!.skipped > 0 && (
										<>
											, <b>{s!.skipped}</b> bỏ qua
										</>
									)}
									.
								</>
							)}
						</span>
					</div>
					{warnings.length > 0 && (
						<ul className={styles.warnList}>
							{warnings.slice(0, 50).map((w, i) => (
								<li key={i}>{w}</li>
							))}
							{warnings.length > 50 && <li>…và {warnings.length - 50} cảnh báo khác</li>}
						</ul>
					)}
					{shown.rows.length > 0 && (
						<>
							<div className={styles.importPreview}>
								<table className={styles.table}>
									<thead>
										<tr>
											<th className={m.tdRow}>Dòng</th>
											<th>Họ tên</th>
											{programLinks.length > 0 && <th>Chương trình</th>}
											<th>Hồ sơ học viên</th>
											<th className={m.thStatus} />
										</tr>
									</thead>
									<tbody>
										{pg.paged.map((r) => (
											<Row key={r.row} r={r} showProgram={programLinks.length > 0} />
										))}
									</tbody>
								</table>
							</div>
							<Pagination {...pg.pagination} itemLabel="dòng" />
						</>
					)}
				</>
			)}
		</Modal>
	);
}
