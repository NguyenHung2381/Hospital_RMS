import { useState } from 'react';
import { CheckSvg, DownloadSvg, InfoSvg, UploadSvg } from '@/assets/icons';
import { Badge, FileDropzone, HelpTip, Modal, ModalActions, ToggleField } from '@/shared/components';
import type { BadgeTone } from '@/shared/components/Badge/badgeTone';
import { FormField } from '@/shared/components/Input/FormField';
import { InlineLoading } from '@/shared/components/Loading';
import tbl from '@/shared/components/Table/Table.module.css';
import { formatDateVN } from '@/shared/utils/formatDate';
import { fileTitle, saveBlob } from '@/shared/utils/saveBlob';
import {
	downloadSessionLecturerTemplate,
	importSessionLecturers,
	type SessionImportResult,
	type SessionImportOptions,
	type SessionImportRow,
	type SessionImportStatus,
	type TeachingPlanPerson,
} from '../api/courseApi';
import styles from '../pages/Courses.module.css';
import m from './SessionLecturerImportModal.module.css';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';

const STATUS: Record<SessionImportStatus, { label: string; tone: BadgeTone }> = {
	update: { label: 'Cập nhật', tone: 'blue' },
	create: { label: 'Tạo buổi', tone: 'green' },
	unchanged: { label: 'Không đổi', tone: 'gray' },
	skipped: { label: 'Bỏ qua', tone: 'red' },
	failed: { label: 'Lỗi', tone: 'red' },
};
const KIND_LABEL = { theory: 'LT', practice: 'TH' } as const;
// Thứ tự hiển thị T2 … CN; giá trị 0 = CN … 6 = T7 (khớp máy chủ)
const WEEKDAYS: [number, string][] = [
	[1, 'T2'],
	[2, 'T3'],
	[3, 'T4'],
	[4, 'T5'],
	[5, 'T6'],
	[6, 'T7'],
	[0, 'CN'],
];
const ALL_DAYS = WEEKDAYS.map(([d]) => d);

const rangeOf = (r: SessionImportRow) => {
	if (!r.from) return 'Mọi buổi';
	const time = r.start ? ` (${r.start})` : '';
	return r.from === r.to
		? `${formatDateVN(r.from)}${time}`
		: `${formatDateVN(r.from)} – ${formatDateVN(r.to ?? r.from)}`;
};

function Person({ p }: { p: TeachingPlanPerson }) {
	const sub = [p.staff_number != null && `MNV ${p.staff_number}`, p.is_new && 'tạo hồ sơ GV']
		.filter(Boolean)
		.join(' · ');
	return (
		<div>
			{p.name}
			{sub && <span className={m.personSub}> · {sub}</span>}
		</div>
	);
}

function Row({ r }: { r: SessionImportRow }) {
	const dates = r.dates ?? [];
	return (
		<tr className={r.status === 'unchanged' ? m.rowMuted : undefined}>
			<td className={m.tdRow}>{r.row}</td>
			<td>
				<span className={tbl.cellTitle}>{r.title || '—'}</span>
				{r.code && <div className={tbl.cellCode}>{r.code}</div>}
			</td>
			<td className={m.nowrap}>
				{r.kind ? <Badge tone={r.kind === 'practice' ? 'teal' : 'blue'}>{KIND_LABEL[r.kind]}</Badge> : '—'}
				<div className={tbl.cellSub}>{rangeOf(r)}</div>
			</td>
			<td>
				{r.mains?.length
					? r.mains.map((p, i) => (
							<Person
								key={i}
								p={p}
							/>
						))
					: '—'}
			</td>
			<td>
				{r.assistants?.length ? (
					r.assistants.map((p, i) => (
						<Person
							key={i}
							p={p}
						/>
					))
				) : (
					<span className={m.missing}>{r.mains?.length ? 'Không có' : '—'}</span>
				)}
			</td>
			<td>
				<Badge tone={STATUS[r.status].tone}>{STATUS[r.status].label}</Badge>
				{r.sessions != null && (
					<div
						className={tbl.cellSub}
						title={dates.join(', ')}
					>
						{r.status === 'create'
								? `${r.sessions} buổi mới${r.existing ? ` (đã có ${r.existing} buổi)` : ''}`
								: r.changed
									? `${r.changed}/${r.sessions} buổi đổi`
									: `${r.sessions} buổi`}
						{dates.length > 0 && `: ${dates.slice(0, 3).join(', ')}${dates.length > 3 ? '…' : ''}`}
					</div>
				)}
				{r.note && <div className={m.note}>{r.note}</div>}
			</td>
		</tr>
	);
}

// Nhập kế hoạch giảng dạy từ Excel: mỗi bài 1 khối dòng, mỗi dòng 1 phần LT / TH với giảng
// viên chính, trợ giảng (mã NV + họ tên) và thời gian giảng — áp cho các buổi ĐÃ XẾP của
// phần đó trong khoảng ngày. Tải file mẫu (điền sẵn theo lịch hiện có) → chọn file → xem
// trước → xác nhận. Xem sessionLecturerImportService.
export function SessionLecturerImportModal({
	courseId,
	courseName,
	programId,
	programName,
	onClose,
	onImported,
}: {
	courseId: string;
	courseName?: string;
	/** Đang làm việc trong 1 chương trình ⇒ file mẫu chỉ gồm bài của chương trình đó. */
	programId?: string | null;
	/** Tên chương trình đặt cho file tải về (chương trình đang lọc, hoặc chương trình duy nhất của khóa). */
	programName?: string | null;
	onClose: () => void;
	onImported: () => void;
}) {
	const [file, setFile] = useState<File | null>(null);
	const { loading, run } = useAsyncAction();
	const [downloading, setDownloading] = useState(false);
	const [error, setError] = useState('');
	const [preview, setPreview] = useState<SessionImportResult | null>(null);
	const [result, setResult] = useState<SessionImportResult | null>(null);
	// Tự tạo buổi cho phần chưa có buổi nào trong khoảng ngày (1 buổi / ngày, các thứ đã chọn)
	const [createMissing, setCreateMissing] = useState(false);
	const [weekdays, setWeekdays] = useState<number[]>(ALL_DAYS);
	// Kế hoạch chỉ ghi ngày bắt đầu mỗi phần ⇒ phần đó học tới trước ngày của phần kế tiếp
	const [chainDays, setChainDays] = useState(false);
	const options: SessionImportOptions = { createMissing, weekdays, chainDays };

	const downloadTemplate = async () => {
		setDownloading(true);
		setError('');
		try {
			const blob = await downloadSessionLecturerTemplate(courseId, programId);
			// Tên file theo tên chương trình; khóa nhiều chương trình chưa chọn thì theo tên khóa
			const name = fileTitle(programName || courseName || '') || 'Khóa học';
			saveBlob(blob, `Kế hoạch giảng dạy - ${name}.xlsx`);
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Không tải được file mẫu');
		} finally {
			setDownloading(false);
		}
	};

	const load = async (f: File | null, opts: SessionImportOptions = options) => {
		setPreview(null);
		setResult(null);
		setError('');
		if (!f || (opts.createMissing && !opts.weekdays?.length)) return;
		await run(async () => {
			setPreview(await importSessionLecturers(courseId, f, true, opts));
		}, 'Đọc file thất bại', setError);
	};
	const pick = (f: File | null) => {
		setFile(f);
		void load(f);
	};
	const toggleChain = (next: boolean) => {
		setChainDays(next);
		void load(file, { ...options, chainDays: next });
	};
	const toggleCreate = (next: boolean) => {
		setCreateMissing(next);
		void load(file, { ...options, createMissing: next });
	};
	const toggleDay = (d: number) => {
		const next = weekdays.includes(d) ? weekdays.filter((x) => x !== d) : [...weekdays, d];
		setWeekdays(next);
		void load(file, { ...options, weekdays: next });
	};

	const commit = async () => {
		if (!file) return;
		setError('');
		await run(async () => {
			setResult(await importSessionLecturers(courseId, file, false, options));
			onImported();
		}, 'Nhập kế hoạch giảng dạy thất bại', setError);
	};

	const s = preview?.summary;
	const changes = s?.sessions ?? 0;
	// Buổi đã đúng file nhưng phân công theo bài còn lệch (lần trước đồng bộ lỗi) ⇒ vẫn cho ghi
	const resync = s?.resync ?? 0;
	const newSessions = s?.new_sessions ?? 0;
	const canCommit = changes > 0 || resync > 0 || newSessions > 0;
	const confirmLabel =
		newSessions && changes
			? `Tạo ${newSessions} buổi, cập nhật ${changes} buổi`
			: newSessions
				? `Tạo ${newSessions} buổi`
				: changes
					? `Cập nhật ${changes} buổi`
					: resync
						? 'Đồng bộ phân công theo bài'
						: 'Cập nhật giảng viên';
	const shown = result ?? preview;
	const warnings = shown?.warnings ?? [];
	const failed = result?.rows.filter((r) => r.status === 'failed').length ?? 0;

	return (
		<Modal
			open
			onClose={onClose}
			size='xl'
			icon={<UploadSvg />}
			title='Nhập kế hoạch giảng dạy (Excel)'
			subtitle={programName || courseName}
			bodyClassName={m.body}
			footer={
				result ? (
					<ModalActions
						onCancel={onClose}
						onConfirm={onClose}
						confirmLabel='Đóng'
					/>
				) : (
					<ModalActions
						onCancel={onClose}
						onConfirm={() => void commit()}
						loading={loading}
						disabled={!canCommit}
						confirmLabel={confirmLabel}
					/>
				)
			}
		>
			{!result && (
				<>
					<div className={`${styles.noticeBox} ${m.templateRow}`}>
						<InfoSvg />
						<span>
							Mỗi dòng 1 phần <b>LT</b> hoặc <b>TH</b> của bài, gán cho các buổi đã có lịch trong Thời gian giảng.
							<HelpTip>
								Mỗi dòng ghi Giảng viên, Trợ giảng (kèm Mã NV; nhiều người cách nhau dấu ;) và Thời gian giảng.
								Nhiều giảng viên chính cùng đứng lớp thì ghi cả vào cột Giảng viên.
							</HelpTip>
						</span>
						<button
							type='button'
							className={m.templateBtn}
							onClick={() => void downloadTemplate()}
							disabled={downloading}
						>
							<DownloadSvg /> {downloading ? 'Đang tạo…' : 'Tải file mẫu'}
						</button>
					</div>

					<FormField label='File Excel (.xlsx)'>
						<FileDropzone
							value={file}
							onChange={(f) => void pick(f)}
							accept='.xlsx'
							disabled={loading}
						/>
					</FormField>
					<ToggleField
						label='Ô chỉ ghi 1 ngày: học tới trước ngày của phần kế tiếp'
						help='Dùng khi kế hoạch chỉ ghi ngày bắt đầu mỗi phần, ví dụ LT 28/11, TH 01/12 ⇒ LT học 28/11–30/11, TH từ 01/12 tới trước ngày bắt đầu của phần sau. Phần cuối học tới ngày kết thúc khóa. Ô đã ghi khoảng ngày hoặc kèm giờ giữ nguyên.'
						checked={chainDays}
						onChange={toggleChain}
						disabled={loading}
					/>
					<ToggleField
						label='Tự tạo buổi còn thiếu'
						help='Ngày nào trong Thời gian giảng chưa có buổi của phần đó sẽ được tạo 1 buổi (chỉ các thứ chọn bên dưới, trong thời gian khóa), đúng loại LT / TH, kèm giảng viên và trợ giảng của dòng. Buổi đã có giữ nguyên, chỉ cập nhật giảng viên. Muốn đặt giờ bắt đầu thì ghi kèm giờ, ví dụ "28/11/2026 (07:30)".'
						checked={createMissing}
						onChange={toggleCreate}
						disabled={loading}
					/>
					{createMissing && (
						<FormField
							label='Tạo buổi vào các thứ'
							error={weekdays.length ? undefined : 'Chọn ít nhất 1 thứ.'}
						>
							<div className={m.weekdays}>
								{WEEKDAYS.map(([d, label]) => {
									const on = weekdays.includes(d);
									return (
										<button
											key={d}
											type='button'
											aria-pressed={on}
											className={`${m.weekday} ${on ? m.weekdayOn : ''}`}
											onClick={() => toggleDay(d)}
											disabled={loading}
										>
											{label}
										</button>
									);
								})}
							</div>
						</FormField>
					)}
					{loading && <InlineLoading label={preview ? 'Đang cập nhật…' : 'Đang đọc file…'} />}
					{error && <div className={styles.fieldError}>{error}</div>}
				</>
			)}

			{shown && (
				<>
					<div className={`${styles.noticeBox} ${result || canCommit ? styles.noticeOk : ''} ${m.summary}`}>
						{result || canCommit ? <CheckSvg /> : <InfoSvg />}
						<span>
							{result ? (
								<>
									{(result.summary.created_sessions ?? 0) > 0 ? (
										<>
											Đã tạo <b>{result.summary.created_sessions}</b> buổi mới
											{(result.summary.updated_sessions ?? 0) > 0 && (
												<>
													, cập nhật giảng viên cho <b>{result.summary.updated_sessions}</b> buổi
												</>
											)}
										</>
									) : (
										<>
											Đã cập nhật giảng viên cho <b>{result.summary.updated_sessions ?? 0}</b> buổi
										</>
									)}
									{failed > 0 && <>, {failed} dòng lỗi</>}
									{result.summary.skipped > 0 && <>, bỏ qua {result.summary.skipped} dòng</>}.
								</>
							) : (
								<>
									<b>{s!.rows}</b> dòng: <b>{s!.update}</b> cập nhật (<b>{s!.sessions}</b> buổi)
									{newSessions > 0 && (
										<>
											, <b>{s!.create}</b> tạo buổi (<b>{newSessions}</b> buổi mới)
										</>
									)}
									, {s!.unchanged} không đổi
									{s!.skipped > 0 && (
										<>
											, <b>{s!.skipped}</b> bỏ qua
										</>
									)}
									{resync > 0 && (
										<>
											; <b>{resync}</b> bài sẽ đồng bộ lại phân công giảng viên theo bài
										</>
									)}
									.
								</>
							)}
						</span>
					</div>
					{warnings.length > 0 && (
						<ul className={styles.warnList}>
							{warnings.map((w, i) => (
								<li key={i}>{w}</li>
							))}
						</ul>
					)}
					{shown.rows.length > 0 && (
						<div className={styles.importPreview}>
							<table className={styles.table}>
								<thead>
									<tr>
										<th className={m.tdRow}>Dòng</th>
										<th>Bài học</th>
										<th>Phần · thời gian</th>
										<th>Giảng viên</th>
										<th>Trợ giảng</th>
										<th className={m.thStatus} />
									</tr>
								</thead>
								<tbody>
									{shown.rows.map((r) => (
										<Row
											key={r.row}
											r={r}
										/>
									))}
								</tbody>
							</table>
						</div>
					)}
				</>
			)}
		</Modal>
	);
}
