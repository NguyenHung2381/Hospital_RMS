import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditSvg, FilePdfSvg, FileTextSvg, PaperclipSvg, PlusSvg, TrashSvg } from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { Badge, Button, DatePicker, Modal, MultiSelect, TableEmpty, confirmDialog } from '@/shared/components';
import { RowAction, RowActions } from '@/shared/components/Table/TableToolbar';
import { ToolButton } from '@/shared/components/Table/TableTools';
import { useModules } from '@/shared/hooks/useModules';
import { usePermission } from '@/shared/hooks/usePermission';
import { notify } from '@/shared/utils/feedback';
import { saveBlob } from '@/shared/utils/saveBlob';
import { formatDateVN } from '../../../shared/utils/formatDate';
import tbl from '@/shared/components/Table/Table.module.css';
import { getTrainingPrograms } from '../../training-program/api/trainingProgramApi';
import type { TrainingProgram } from '../../training-program/types/trainingProgram.type';
import {
	RECIPIENT_OPTIONS,
	createCmeNotice,
	deleteCmeNotice,
	downloadCmeNoticePdf,
	getCmeNotices,
	getLecturerSuggestion,
	updateCmeNotice,
	uploadCmeNoticeFile,
	type CmeNotice,
	type CmeNoticeForm,
} from '../api/cmeNoticeApi';
import styles from './Seminar.module.css';

/**
 * Thông báo cơ sở cập nhật kiến thức y khoa liên tục (Phụ lục IV Thông tư 32/2023/TT-BYT,
 * khoản 5 Điều 9): lập nội dung, in PDF trình ký, lưu bản đã ký + ngày gửi + bằng chứng gửi.
 * Chương trình chưa có thông báo đã gửi ⇒ mở lớp có cảnh báo.
 */

const today = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
const d10 = (v: string | null) => (v ? String(v).slice(0, 10) : '');
const errMsg = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

const blankForm = (): CmeNoticeForm => ({
	notice_no: '',
	notice_date: today(),
	recipients: 'moh',
	facility_name: '',
	facility_address: '',
	facility_phone: '',
	head_name: '',
	lecturers_summary: '',
	capability: '',
	management: '',
	sent_at: '',
	note: '',
	program_ids: [],
});

const toForm = (n: CmeNotice): CmeNoticeForm => ({
	notice_no: n.notice_no ?? '',
	notice_date: d10(n.notice_date),
	recipients: n.recipients,
	facility_name: n.facility_name ?? '',
	facility_address: n.facility_address ?? '',
	facility_phone: n.facility_phone ?? '',
	head_name: n.head_name ?? '',
	lecturers_summary: n.lecturers_summary ?? '',
	capability: n.capability ?? '',
	management: n.management ?? '',
	sent_at: d10(n.sent_at),
	note: n.note ?? '',
	program_ids: n.program_ids,
});

const STATUS_NOTE: Record<string, string> = {
	draft: 'đang xây dựng',
	appraising: 'đang thẩm định',
	suspended: 'tạm ngừng',
};

function NoticeFormModal({
	notice,
	programs,
	onClose,
	onSaved,
}: {
	notice: CmeNotice | null;
	programs: TrainingProgram[];
	onClose: () => void;
	onSaved: () => void;
}) {
	const [form, setForm] = useState<CmeNoticeForm>(() => (notice ? toForm(notice) : blankForm()));
	const [busy, setBusy] = useState(false);
	const set = <K extends keyof CmeNoticeForm>(k: K, v: CmeNoticeForm[K]) => setForm((p) => ({ ...p, [k]: v }));
	// Công tắc Hồ sơ chương trình TT 32 tắt ⇒ không ghi chú trạng thái ban hành cạnh tên
	const dossierOn = useModules().program_dossier;

	const options = useMemo(
		() =>
			programs.map((p) => ({
				id: p.id,
				label:
					dossierOn && p.dossier_status && p.dossier_status !== 'issued'
						? `${p.name} (${STATUS_NOTE[p.dossier_status] ?? p.dossier_status})`
						: p.name,
			})),
		[programs, dossierOn],
	);

	// Đã gửi trước lần sửa này ⇒ hồ sơ lưu trữ: khóa danh sách chương trình, không bỏ ngày gửi
	const sentBefore = !!notice?.sent_at;

	const suggest = async () => {
		try {
			const text = await getLecturerSuggestion();
			if (!text) notify.error('Chưa có giảng viên đang hoạt động trong danh mục.');
			else set('lecturers_summary', text);
		} catch (err) {
			notify.error(errMsg(err, 'Không lấy được gợi ý'));
		}
	};

	const submit = async () => {
		if (!form.notice_date) {
			notify.error('Vui lòng nhập ngày thông báo.');
			return;
		}
		setBusy(true);
		try {
			if (notice) await updateCmeNotice(notice.id, form);
			else await createCmeNotice(form);
			notify.success(notice ? 'Đã lưu thông báo' : 'Đã tạo thông báo');
			onSaved();
		} catch (err) {
			notify.error(errMsg(err, 'Lưu thất bại'));
		} finally {
			setBusy(false);
		}
	};

	const input = (k: keyof CmeNoticeForm, label: string, placeholder?: string) => (
		<label className={styles.formGroup}>
			<span className={styles.formLabel}>{label}</span>
			<input
				className={styles.formInput}
				value={form[k] as string}
				placeholder={placeholder}
				onChange={(e) => set(k, e.target.value as never)}
			/>
		</label>
	);
	const area = (k: keyof CmeNoticeForm, label: string, extra?: React.ReactNode) => (
		<label className={`${styles.formGroup} ${styles.noticeFull}`}>
			<span className={styles.formLabel}>
				{label}
				{extra}
			</span>
			<textarea
				className={styles.formTextarea}
				rows={3}
				value={form[k] as string}
				onChange={(e) => set(k, e.target.value as never)}
			/>
		</label>
	);

	return (
		<Modal
			open
			onClose={onClose}
			size='lg'
			icon={<FileTextSvg />}
			title={notice ? 'Sửa thông báo cơ sở' : 'Lập thông báo cơ sở'}
			subtitle='Mẫu Phụ lục IV Thông tư 32/2023/TT-BYT'
			footer={
				<>
					<Button
						variant='secondary'
						onClick={onClose}
					>
						Hủy
					</Button>
					<Button
						disabled={busy}
						onClick={submit}
					>
						{notice ? 'Lưu' : 'Tạo thông báo'}
					</Button>
				</>
			}
		>
			<div className={styles.noticeGrid}>
				{input('notice_no', 'Số thông báo', 'VD: 123/TB-BV')}
				<div className={styles.formGroup}>
					<span className={styles.formLabel}>Ngày thông báo</span>
					<DatePicker
						aria-label='Ngày thông báo'
						value={form.notice_date}
						onChange={(v) => set('notice_date', v)}
					/>
				</div>
				<label className={`${styles.formGroup} ${styles.noticeFull}`}>
					<span className={styles.formLabel}>Nơi nhận</span>
					<select
						className={styles.formInput}
						value={form.recipients}
						onChange={(e) => set('recipients', e.target.value as CmeNoticeForm['recipients'])}
					>
						{RECIPIENT_OPTIONS.map((o) => (
							<option
								key={o.id}
								value={o.id}
							>
								{o.label}
							</option>
						))}
					</select>
				</label>
				<div className={`${styles.formGroup} ${styles.noticeFull}`}>
					<span className={styles.formLabel}>Chương trình thông báo</span>
					{sentBefore ? (
						<>
							<span>{notice?.program_names || 'Không có chương trình'}</span>
							<span className={styles.hint}>
								Thông báo đã gửi — không đổi danh sách chương trình. Chương trình khác thì lập thông báo mới.
							</span>
						</>
					) : (
						<>
							<MultiSelect
								aria-label='Chương trình thông báo'
								options={options}
								selected={new Set(form.program_ids)}
								onChange={(next) => set('program_ids', [...next])}
								placeholder='Chọn chương trình'
								searchable
							/>
							<span className={styles.hint}>
								Nên chọn chương trình đã ban hành. Tài liệu của chương trình tự in vào mục "Tài liệu".
							</span>
						</>
					)}
				</div>

				<div className={styles.noticeSection}>Thông tin đơn vị (để trống lấy theo Cài đặt → Cơ sở cấp giấy chứng nhận)</div>
				{input('facility_name', 'Tên cơ sở')}
				{input('head_name', 'Người đứng đầu')}
				{input('facility_address', 'Địa chỉ')}
				{input('facility_phone', 'Điện thoại')}

				<div className={styles.noticeSection}>Năng lực tổ chức</div>
				{area(
					'lecturers_summary',
					'Giảng viên',
					<button
						type='button'
						className={styles.noticeSuggest}
						onClick={suggest}
					>
						Lấy theo danh mục giảng viên
					</button>,
				)}
				{area('capability', 'Năng lực chuyên môn')}
				{area('management', 'Tổ chức quản lý')}

				<div className={styles.noticeSection}>Gửi thông báo</div>
				<div className={styles.formGroup}>
					<span className={styles.formLabel}>Ngày gửi</span>
					<DatePicker
						aria-label='Ngày gửi'
						value={form.sent_at}
						onChange={(v) => {
							if (sentBefore && !v) {
								notify.error('Thông báo đã gửi — chỉ sửa được ngày gửi, không bỏ trống.');
								return;
							}
							set('sent_at', v);
						}}
					/>
					<span className={styles.hint}>Có ngày gửi thì thông báo thành hồ sơ lưu trữ, không xóa được.</span>
				</div>
				{input('note', 'Ghi chú', 'VD: gửi qua hệ thống văn bản điện tử')}
			</div>
		</Modal>
	);
}

function UploadAction({
	label,
	onPick,
	children,
}: {
	label: string;
	onPick: (file: File) => void;
	children: React.ReactNode;
}) {
	const ref = useRef<HTMLInputElement>(null);
	return (
		<>
			<RowAction
				title={label}
				aria-label={label}
				onClick={() => ref.current?.click()}
			>
				{children}
			</RowAction>
			<input
				ref={ref}
				type='file'
				hidden
				accept='.pdf,.jpg,.jpeg,.png'
				onChange={(e) => {
					const f = e.target.files?.[0];
					e.target.value = '';
					if (f) onPick(f);
				}}
			/>
		</>
	);
}

export default function CmeNotices() {
	const canEdit = usePermission().has('training_programs:update');
	const [rows, setRows] = useState<CmeNotice[] | null>(null);
	const [programs, setPrograms] = useState<TrainingProgram[]>([]);
	const [error, setError] = useState('');
	const [editing, setEditing] = useState<CmeNotice | 'new' | null>(null);

	const load = useCallback(
		() =>
			getCmeNotices()
				.then((r) => {
					setRows(r);
					setError('');
				})
				.catch((err) => setError(errMsg(err, 'Không tải được danh sách thông báo'))),
		[],
	);
	useEffect(() => {
		load();
		getTrainingPrograms()
			.then((r) => setPrograms(r.data))
			.catch(() => setPrograms([]));
	}, [load]);
	useRealtimeUpdate(['cme_notice'], load);

	const pdf = async (n: CmeNotice) => {
		try {
			saveBlob(await downloadCmeNoticePdf(n.id), `thong-bao-co-so-cme-${d10(n.notice_date)}.pdf`);
		} catch (err) {
			notify.error(errMsg(err, 'Không tạo được PDF'));
		}
	};
	const upload = (n: CmeNotice, kind: 'signed' | 'evidence') => async (file: File) => {
		try {
			await uploadCmeNoticeFile(n.id, kind, file);
			notify.success(kind === 'signed' ? 'Đã lưu bản đã ký' : 'Đã lưu bằng chứng gửi');
			load();
		} catch (err) {
			notify.error(errMsg(err, 'Tải tệp thất bại'));
		}
	};
	const remove = async (n: CmeNotice) => {
		if (!(await confirmDialog({ title: 'Xóa thông báo này?', tone: 'danger', confirmLabel: 'Xóa' }))) return;
		try {
			await deleteCmeNotice(n.id);
			notify.success('Đã xóa thông báo');
			load();
		} catch (err) {
			notify.error(errMsg(err, 'Xóa thất bại'));
		}
	};

	// Chương trình đã ban hành nhưng chưa có trong thông báo đã gửi nào ⇒ nhắc lập thông báo
	const dossierOn = useModules().program_dossier;
	const unnotified = useMemo(() => {
		// Không theo dõi hồ sơ chương trình ⇒ không biết chương trình nào đã ban hành, không nhắc
		if (!rows || !dossierOn) return [];
		const sent = new Set(rows.filter((r) => r.sent_at).flatMap((r) => r.program_ids));
		return programs.filter((p) => p.dossier_status === 'issued' && !sent.has(p.id));
	}, [rows, programs, dossierOn]);

	return (
		<AdminLayout
			pageTitle='Thông báo cơ sở'
			pageSubtitle='Thông báo cơ sở cập nhật kiến thức y khoa liên tục gửi Bộ Y tế / Sở Y tế trước khi tổ chức khóa đào tạo (Phụ lục IV TT 32/2023)'
		>
			{unnotified.length > 0 && (
				<p className={styles.noticeAlert}>
					{unnotified.length} chương trình đã ban hành chưa có trong thông báo đã gửi:{' '}
					{unnotified
						.slice(0, 5)
						.map((p) => p.name)
						.join('; ')}
					{unnotified.length > 5 ? '…' : ''}
				</p>
			)}
			<div className={tbl.tableCard}>
				<div className={tbl.tableHeader}>
					<div className={tbl.tableHeaderLeft}>
						<span className={tbl.tableTitle}>Danh sách thông báo</span>
					</div>
					{canEdit && (
						<div className={tbl.tableControls}>
							<ToolButton
								label='Lập thông báo'
								icon={<PlusSvg />}
								onClick={() => setEditing('new')}
							/>
						</div>
					)}
				</div>
				<div className={tbl.tableWrap}>
					<table className={tbl.table}>
						<thead>
							<tr>
								<th>Số / ngày</th>
								<th>Nơi nhận</th>
								<th>Chương trình</th>
								<th>Gửi</th>
								<th>Bản ký, bằng chứng</th>
								<th className={styles.thRight}>Thao tác</th>
							</tr>
						</thead>
						<tbody>
							{error ? (
								<TableEmpty
									colSpan={6}
									title={error}
								/>
							) : !rows ? (
								<TableEmpty
									colSpan={6}
									title='Đang tải...'
								/>
							) : rows.length === 0 ? (
								<TableEmpty
									colSpan={6}
									title='Chưa có thông báo'
									desc='Lập thông báo trước khi tổ chức khóa đào tạo, bồi dưỡng ngắn hạn đầu tiên của chương trình.'
								/>
							) : (
								rows.map((n) => (
									<tr key={n.id}>
										<td>
											<div className={tbl.cellTitle}>{n.notice_no || 'Chưa có số'}</div>
											<div className={tbl.cellSub}>{formatDateVN(n.notice_date)}</div>
										</td>
										<td>{n.recipients_label}</td>
										<td>{n.program_names || <span className={styles.hint}>Chưa chọn</span>}</td>
										<td>
											{n.sent_at ? (
												<Badge tone='green'>Đã gửi {formatDateVN(n.sent_at)}</Badge>
											) : (
												<Badge tone='amber'>Chưa gửi</Badge>
											)}
										</td>
										<td>
											{n.signed_file_url ? (
												<a
													href={n.signed_file_url}
													target='_blank'
													rel='noreferrer'
												>
													Bản đã ký
												</a>
											) : (
												<span className={styles.hint}>Chưa có bản ký</span>
											)}
											<br />
											{n.evidence_file_url ? (
												<a
													href={n.evidence_file_url}
													target='_blank'
													rel='noreferrer'
												>
													Bằng chứng gửi
												</a>
											) : (
												<span className={styles.hint}>Chưa có bằng chứng</span>
											)}
										</td>
										<td className={tbl.tdActions}>
											<RowActions>
												<RowAction
													title='Tải PDF trình ký'
													aria-label={`Tải PDF thông báo ${n.notice_no ?? ''}`}
													onClick={() => pdf(n)}
												>
													<FilePdfSvg />
												</RowAction>
												{canEdit && (
													<>
														<UploadAction
															label='Tải bản đã ký'
															onPick={upload(n, 'signed')}
														>
															<FileTextSvg />
														</UploadAction>
														<UploadAction
															label='Tải bằng chứng gửi'
															onPick={upload(n, 'evidence')}
														>
															<PaperclipSvg />
														</UploadAction>
														<RowAction
															title='Sửa'
															aria-label={`Sửa thông báo ${n.notice_no ?? ''}`}
															onClick={() => setEditing(n)}
														>
															<EditSvg />
														</RowAction>
														{!n.sent_at && (
															<RowAction
																title='Xóa'
																aria-label={`Xóa thông báo ${n.notice_no ?? ''}`}
																danger
																onClick={() => remove(n)}
															>
																<TrashSvg />
															</RowAction>
														)}
													</>
												)}
											</RowActions>
										</td>
									</tr>
								))
							)}
						</tbody>
					</table>
				</div>
			</div>
			{editing && (
				<NoticeFormModal
					notice={editing === 'new' ? null : editing}
					programs={programs}
					onClose={() => setEditing(null)}
					onSaved={() => {
						setEditing(null);
						load();
					}}
				/>
			)}
		</AdminLayout>
	);
}
