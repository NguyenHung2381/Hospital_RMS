import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Button, DatePicker, ErrorState, SearchableSelect, Toggle } from '@/shared/components';
import { confirmDialog } from '@/shared/components/Dialog/dialogStore';
import { notify } from '@/shared/utils/feedback';
import { usePermission } from '@/shared/hooks/usePermission';
import { CheckCircleSvg, PlusSvg, TrashSvg, UploadSvg, XCircleSvg } from '@/assets/icons';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { surveyApi } from '../../survey/api/surveyApi';
import {
	DEGREE_OPTIONS,
	ROLE_LABEL,
	getDossier,
	setCommittee,
	setDossierPublished,
	setPublicDocuments,
	setDossierStatus,
	updateDossier,
	uploadDossierFile,
	uploadReviewFile,
	type Committee,
	type CommitteeMember,
	type DossierFields,
	type DossierFile,
	type DossierFileKind,
	type DossierStatus,
	type ProgramDossier,
} from '../api/programDossierApi';
import f from '../pages/TrainingPrograms.module.css';
import s from './ProgramDossierPanel.module.css';

/**
 * Tab "Hồ sơ TT 32" — hồ sơ xây dựng, thẩm định, ban hành và công khai chương trình theo
 * Phụ lục III Thông tư 32/2023/TT-BYT (Điều 4 khoản 1 điểm a, d, g). Đối tượng và số tiết
 * LT/TH sửa ở form "Chỉnh sửa chương trình"; tài liệu ở tab Tài liệu.
 */

const STATUS_TONE: Record<DossierStatus, 'gray' | 'amber' | 'green' | 'red'> = {
	draft: 'gray',
	appraising: 'amber',
	issued: 'green',
	suspended: 'red',
};

const FIELD_KEYS: (keyof DossierFields)[] = [
	'version',
	'objectives',
	'assessment_method',
	'completion_criteria',
	'lecturer_requirements',
	'lecturer_min_degree',
	'source_type',
	'source_org',
	'consent_doc_no',
	'consent_date',
	'appraisal_date',
	'appraisal_conclusion',
	'appraisal_passed',
	'issue_decision_no',
	'issue_decision_date',
	'needs_survey_id',
	'needs_summary',
];

const pickFields = (d: ProgramDossier): DossierFields =>
	Object.fromEntries(FIELD_KEYS.map((k) => [k, d[k] ?? null])) as unknown as DossierFields;

const dateOnly = (v: string | null) => (v ? String(v).slice(0, 10) : '');
const errMsg = (err: unknown, fallback: string) => (err instanceof Error ? err.message : fallback);

function FileSlot({
	file,
	disabled,
	onPick,
	label = 'Tải tệp lên',
}: {
	file: DossierFile | null;
	disabled?: boolean;
	onPick: (file: File) => void;
	label?: string;
}) {
	const ref = useRef<HTMLInputElement>(null);
	return (
		<div className={s.fileSlot}>
			{file ? (
				<a
					className={s.fileLink}
					href={file.file_url}
					target='_blank'
					rel='noreferrer'
				>
					{file.file_name}
				</a>
			) : (
				<span className={s.fileNone}>Chưa có bản scan</span>
			)}
			{!disabled && (
				<>
					<Button
						variant='secondary'
						size='sm'
						icon={<UploadSvg />}
						onClick={() => ref.current?.click()}
					>
						{file ? 'Thay tệp' : label}
					</Button>
					<input
						ref={ref}
						type='file'
						className={s.hiddenInput}
						accept='.pdf,.jpg,.jpeg,.png,.doc,.docx'
						onChange={(e) => {
							const picked = e.target.files?.[0];
							e.target.value = '';
							if (picked) onPick(picked);
						}}
					/>
				</>
			)}
		</div>
	);
}

function TextArea({
	label,
	value,
	onChange,
	disabled,
	rows = 3,
	placeholder,
}: {
	label: string;
	value: string | null;
	onChange: (v: string) => void;
	disabled?: boolean;
	rows?: number;
	placeholder?: string;
}) {
	return (
		<label className={`${f.formGroup} ${s.full}`}>
			<span className={f.formLabel}>{label}</span>
			<textarea
				className={f.formTextarea}
				rows={rows}
				value={value ?? ''}
				placeholder={placeholder}
				disabled={disabled}
				onChange={(e) => onChange(e.target.value)}
			/>
		</label>
	);
}

function TextInput({
	label,
	value,
	onChange,
	disabled,
	placeholder,
}: {
	label: string;
	value: string | null;
	onChange: (v: string) => void;
	disabled?: boolean;
	placeholder?: string;
}) {
	return (
		<label className={f.formGroup}>
			<span className={f.formLabel}>{label}</span>
			<input
				className={f.formInput}
				value={value ?? ''}
				placeholder={placeholder}
				disabled={disabled}
				onChange={(e) => onChange(e.target.value)}
			/>
		</label>
	);
}

function DateInput({
	label,
	value,
	onChange,
	disabled,
}: {
	label: string;
	value: string | null;
	onChange: (v: string) => void;
	disabled?: boolean;
}) {
	return (
		<div className={f.formGroup}>
			<span className={f.formLabel}>{label}</span>
			<DatePicker
				aria-label={label}
				value={dateOnly(value)}
				onChange={onChange}
				disabled={disabled}
			/>
		</div>
	);
}

/** Bảng thành viên tổ soạn thảo / hội đồng thẩm định — sửa tại chỗ, bấm Lưu để ghi. */
function CommitteeEditor({
	programId,
	committee,
	members,
	disabled,
	onSaved,
}: {
	programId: string;
	committee: Committee;
	members: CommitteeMember[];
	disabled: boolean;
	onSaved: (d: ProgramDossier) => void;
}) {
	const roles = ROLE_LABEL[committee];
	const [rows, setRows] = useState<CommitteeMember[]>(members);
	const [busy, setBusy] = useState(false);
	// Dữ liệu server đổi ⇒ cha đổi `key` để dựng lại bảng từ props (không đồng bộ bằng effect)
	const dirty = JSON.stringify(rows) !== JSON.stringify(members);

	const patch = (i: number, p: Partial<CommitteeMember>) =>
		setRows((prev) => prev.map((r, j) => (j === i ? { ...r, ...p } : r)));

	const save = async () => {
		setBusy(true);
		try {
			onSaved(await setCommittee(programId, committee, rows));
			notify.success('Đã lưu danh sách thành viên');
		} catch (err) {
			notify.error(errMsg(err, 'Lưu thất bại'));
		} finally {
			setBusy(false);
		}
	};

	const upload = async (memberId: string, file: File) => {
		setBusy(true);
		try {
			onSaved(await uploadReviewFile(programId, memberId, file));
			notify.success('Đã tải phiếu nhận xét');
		} catch (err) {
			notify.error(errMsg(err, 'Tải tệp thất bại'));
		} finally {
			setBusy(false);
		}
	};

	return (
		<>
			{rows.length === 0 ? (
				<div className={s.memberEmpty}>Chưa có thành viên.</div>
			) : (
				<div className={s.tableScroll}>
					<table className={s.memberTable}>
						<thead>
							<tr>
								<th style={{ width: 150 }}>Vai trò</th>
								<th>Họ tên</th>
								<th>Chức vụ, đơn vị</th>
								<th>Trình độ</th>
								{!disabled && <th aria-label='Thao tác' />}
							</tr>
						</thead>
						<tbody>
							{rows.map((r, i) => (
								<tr key={r.id ?? `new-${i}`}>
									<td>
										<select
											className={f.formInput}
											aria-label='Vai trò'
											value={r.role}
											disabled={disabled}
											onChange={(e) => patch(i, { role: e.target.value })}
										>
											{Object.entries(roles).map(([k, v]) => (
												<option
													key={k}
													value={k}
												>
													{v}
												</option>
											))}
										</select>
									</td>
									<td>
										<input
											className={f.formInput}
											aria-label='Họ tên'
											value={r.full_name}
											disabled={disabled}
											onChange={(e) => patch(i, { full_name: e.target.value })}
										/>
										{committee === 'appraisal' && r.role === 'reviewer' && (
											<div className={s.rowFile}>
												{r.id && !dirty ? (
													<FileSlot
														file={
															r.review_file_id && r.review_file_name && r.review_file_url
																? { id: r.review_file_id, file_name: r.review_file_name, file_url: r.review_file_url }
																: null
														}
														disabled={disabled || busy}
														label='Phiếu nhận xét'
														onPick={(file) => upload(r.id as string, file)}
													/>
												) : (
													<span className={s.fileNone}>Lưu danh sách rồi tải phiếu nhận xét</span>
												)}
											</div>
										)}
									</td>
									<td>
										<input
											className={f.formInput}
											aria-label='Chức vụ, đơn vị'
											value={r.position ?? ''}
											disabled={disabled}
											onChange={(e) => patch(i, { position: e.target.value })}
										/>
									</td>
									<td>
										<input
											className={f.formInput}
											aria-label='Trình độ'
											value={r.qualification ?? ''}
											disabled={disabled}
											onChange={(e) => patch(i, { qualification: e.target.value })}
										/>
									</td>
									{!disabled && (
										<td>
											<Button
												variant='ghost'
												size='sm'
												icon={<TrashSvg />}
												onClick={() => setRows((prev) => prev.filter((_, j) => j !== i))}
											>
												Bỏ
											</Button>
										</td>
									)}
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
			{!disabled && (
				<div className={s.footerBar}>
					<Button
						variant='secondary'
						size='sm'
						icon={<PlusSvg />}
						onClick={() =>
							setRows((prev) => [
								...prev,
								{
									committee,
									role: 'member',
									user_id: null,
									full_name: '',
									position: null,
									qualification: null,
								},
							])
						}
					>
						Thêm thành viên
					</Button>
					<Button
						size='sm'
						disabled={!dirty || busy}
						onClick={save}
					>
						Lưu danh sách
					</Button>
				</div>
			)}
		</>
	);
}

export function ProgramDossierPanel({ programId }: { programId: string }) {
	const canEdit = usePermission().has('training_programs:update');
	const [dossier, setDossier] = useState<ProgramDossier | null>(null);
	const [form, setForm] = useState<DossierFields | null>(null);
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);
	const [surveys, setSurveys] = useState<{ id: string; name: string }[]>([]);

	// Bản server mà form đang dựa vào — để khi tải lại (realtime, lưu hội đồng, tải tệp) chỉ thay
	// những ô người dùng chưa sửa, không xóa chữ đang gõ dở. reset: sau khi lưu chính form này.
	const serverRef = useRef<DossierFields | null>(null);
	const apply = useCallback((d: ProgramDossier, reset = false) => {
		const next = pickFields(d);
		const base = serverRef.current;
		serverRef.current = next;
		setDossier(d);
		setForm((prev) => {
			if (!prev || !base || reset) return next;
			const merged: DossierFields = { ...next };
			for (const k of Object.keys(next) as (keyof DossierFields)[]) {
				if (JSON.stringify(prev[k]) !== JSON.stringify(base[k])) (merged as unknown as Record<string, unknown>)[k] = prev[k];
			}
			return merged;
		});
	}, []);

	const load = useCallback(
		() =>
			getDossier(programId)
				.then((d) => {
					apply(d);
					setError('');
				})
				.catch((err) => setError(errMsg(err, 'Không tải được hồ sơ chương trình'))),
		[programId, apply],
	);
	useEffect(() => {
		load();
	}, [load]);
	useRealtimeUpdate(['training_program', 'program_document'], load);
	useEffect(() => {
		surveyApi
			.list()
			.then((r) => setSurveys(r.data.map((x) => ({ id: x.id, name: x.title }))))
			.catch(() => setSurveys([]));
	}, []);

	const dirty = useMemo(
		() => !!dossier && !!form && JSON.stringify(form) !== JSON.stringify(pickFields(dossier)),
		[dossier, form],
	);

	if (error)
		return (
			<ErrorState
				desc={error}
				onRetry={load}
			/>
		);
	if (!dossier || !form) return <div className={f.subEmpty}>Đang tải...</div>;

	const set = <K extends keyof DossierFields>(k: K, v: DossierFields[K]) =>
		setForm((prev) => (prev ? { ...prev, [k]: v } : prev));
	const str = (k: keyof DossierFields) => (v: string) => set(k, v as never);
	const external = form.source_type === 'external';
	const locked = !canEdit;

	const run = async (fn: () => Promise<ProgramDossier>, ok: string, reset = false) => {
		setBusy(true);
		try {
			apply(await fn(), reset);
			notify.success(ok);
		} catch (err) {
			notify.error(errMsg(err, 'Thao tác thất bại'));
		} finally {
			setBusy(false);
		}
	};

	const save = () => {
		const changed = Object.fromEntries(
			FIELD_KEYS.filter((k) => JSON.stringify(form[k]) !== JSON.stringify(dossier[k] ?? null)).map((k) => [
				k,
				form[k],
			]),
		) as Partial<DossierFields>;
		return run(() => updateDossier(programId, changed), 'Đã lưu hồ sơ', true);
	};

	const upload = (kind: DossierFileKind) => (file: File) =>
		run(() => uploadDossierFile(programId, kind, file), 'Đã tải tệp lên');

	const changeStatus = async (status: DossierStatus, title: string, message: string) => {
		if (dirty) {
			notify.error('Lưu các thay đổi của hồ sơ trước khi đổi trạng thái.');
			return;
		}
		if (!(await confirmDialog({ title, message, confirmLabel: title }))) return;
		await run(() => setDossierStatus(programId, status), 'Đã đổi trạng thái');
	};

	const st = dossier.dossier_status;
	const drafting = dossier.members.filter((m) => m.committee === 'drafting');
	const appraisal = dossier.members.filter((m) => m.committee === 'appraisal');
	const missing = dossier.checklist.filter((c) => !c.ok && c.key !== 'published').length;

	return (
		<div className={s.panel}>
			<div className={s.statusBar}>
				<Badge tone={STATUS_TONE[st]}>{dossier.status_label}</Badge>
				{st === 'issued' && (
					<Badge tone={dossier.published_at ? 'teal' : 'gray'}>
						{dossier.published_at ? 'Đang công khai' : 'Chưa công khai'}
					</Badge>
				)}
				<span className={s.statusText}>
					{st === 'issued'
						? 'Chương trình đủ điều kiện mở lớp theo Thông tư 32.'
						: missing
							? `Còn ${missing} mục hồ sơ chưa đủ để ban hành.`
							: 'Hồ sơ đã đủ — có thể ban hành.'}
				</span>
				{canEdit && (
					<div className={s.statusActions}>
						{st === 'draft' && !external && (
							<Button
								variant='secondary'
								size='sm'
								disabled={busy}
								onClick={() =>
									changeStatus(
										'appraising',
										'Đưa ra thẩm định',
										'Chuyển hồ sơ sang trạng thái "Đang thẩm định". Cần đủ nội dung, tài liệu và tổ soạn thảo.',
									)
								}
							>
								Đưa ra thẩm định
							</Button>
						)}
						{st === 'appraising' && (
							<Button
								variant='secondary'
								size='sm'
								disabled={busy}
								onClick={() =>
									changeStatus('draft', 'Trả về xây dựng', 'Đưa hồ sơ về trạng thái "Đang xây dựng".')
								}
							>
								Trả về xây dựng
							</Button>
						)}
						{st === 'issued' && (
							<Button
								variant='secondary'
								size='sm'
								disabled={busy}
								onClick={() =>
									changeStatus(
										'suspended',
										'Tạm ngừng áp dụng',
										'Chương trình bị gỡ khỏi trang công khai và mở lớp mới sẽ có cảnh báo.',
									)
								}
							>
								Tạm ngừng áp dụng
							</Button>
						)}
						{st === 'suspended' && (
							<Button
								variant='secondary'
								size='sm'
								disabled={busy}
								onClick={() =>
									changeStatus('draft', 'Sửa đổi chương trình', 'Đưa hồ sơ về "Đang xây dựng" để sửa đổi, thẩm định lại.')
								}
							>
								Sửa đổi chương trình
							</Button>
						)}
						{st === 'issued' && (
							<Button
								variant={dossier.published_at ? 'secondary' : 'primary'}
								size='sm'
								disabled={busy}
								onClick={() =>
									run(
										() => setDossierPublished(programId, !dossier.published_at),
										dossier.published_at ? 'Đã gỡ công khai' : 'Đã công khai chương trình',
									)
								}
							>
								{dossier.published_at ? 'Gỡ công khai' : 'Công khai'}
							</Button>
						)}
						{(st === 'draft' || st === 'appraising' || st === 'suspended') && (
							<Button
								size='sm'
								disabled={busy || missing > 0}
								title={missing > 0 ? 'Hoàn thiện các mục còn thiếu trong danh mục bên dưới' : undefined}
								onClick={() =>
									changeStatus(
										'issued',
										external ? 'Áp dụng chương trình' : 'Ban hành chương trình',
										'Sau khi ban hành, hội đồng thẩm định không sửa được nữa. Nhớ bấm "Công khai" để đưa chương trình lên trang công khai.',
									)
								}
							>
								{external ? 'Áp dụng chương trình' : 'Ban hành chương trình'}
							</Button>
						)}
					</div>
				)}
			</div>

			<section className={s.section}>
				<div className={s.sectionHead}>
					<h3 className={s.sectionTitle}>Danh mục hồ sơ</h3>
					<span className={s.sectionHint}>Phụ lục III Thông tư 32/2023/TT-BYT</span>
				</div>
				<ul className={s.checklist}>
					{dossier.checklist.map((c) => (
						<li
							key={c.key}
							className={s.checkItem}
						>
							{c.ok ? (
								<CheckCircleSvg
									className={`${s.checkIcon} ${s.checkOk}`}
									aria-label='Đã đủ'
								/>
							) : (
								<XCircleSvg
									className={`${s.checkIcon} ${s.checkMissing}`}
									aria-label='Chưa đủ'
								/>
							)}
							<span>
								{c.label}
								{!c.ok && <span className={s.checkHint}>{c.hint}</span>}
							</span>
						</li>
					))}
				</ul>
			</section>

			<section className={s.section}>
				<div className={s.sectionHead}>
					<h3 className={s.sectionTitle}>Tài liệu đăng trang công khai</h3>
					<span className={s.sectionHint}>Điều 4 khoản 1 điểm d — chỉ tài liệu được bật mới hiện cho người ngoài</span>
				</div>
				{dossier.documents.length ? (
					<ul className={s.checklist}>
						{dossier.documents.map((d) => (
							<li
								key={d.id}
								className={s.docRow}
							>
								<Toggle
									on={d.public_web}
									disabled={locked || busy}
									label={d.title}
									onChange={() =>
										run(
											() =>
												setPublicDocuments(
													programId,
													dossier.documents
														.filter((x) => (x.id === d.id ? !x.public_web : x.public_web))
														.map((x) => x.id),
												),
											d.public_web ? 'Đã gỡ tài liệu khỏi trang công khai' : 'Đã đăng tài liệu lên trang công khai',
										)
									}
								/>
								<span>{d.title}</span>
							</li>
						))}
					</ul>
				) : (
					<span className={s.sectionHint}>Chương trình chưa có tài liệu (thêm ở tab Tài liệu).</span>
				)}
			</section>

			<section className={s.section}>
				<h3 className={s.sectionTitle}>Nhu cầu đào tạo</h3>
				<div className={s.grid2}>
					<div className={`${f.formGroup} ${s.full}`}>
						<span className={f.formLabel}>Phiếu khảo sát nhu cầu</span>
						<SearchableSelect
							aria-label='Phiếu khảo sát nhu cầu'
							options={[
								{ id: '', name: 'Không gắn phiếu' },
								// Phiếu đã gắn vẫn hiện khi không tải được danh sách khảo sát (không có quyền / tắt phân hệ)
								...(dossier.needs_survey && !surveys.some((x) => x.id === dossier.needs_survey?.id)
									? [{ id: dossier.needs_survey.id, name: dossier.needs_survey.title }]
									: []),
								...surveys,
							]}
							value={form.needs_survey_id ?? ''}
							onChange={(id) => set('needs_survey_id', id || null)}
							placeholder='Chọn phiếu khảo sát'
							disabled={locked}
						/>
					</div>
					<TextArea
						label='Tóm tắt kết quả khảo sát nhu cầu'
						value={form.needs_summary}
						onChange={str('needs_summary')}
						disabled={locked}
					/>
				</div>
			</section>

			<section className={s.section}>
				<div className={s.sectionHead}>
					<h3 className={s.sectionTitle}>Nội dung chương trình</h3>
					<span className={s.sectionHint}>Đối tượng, số tiết LT/TH sửa ở "Chỉnh sửa chương trình"</span>
				</div>
				<div className={s.grid2}>
					<TextInput
						label='Phiên bản'
						value={form.version}
						onChange={str('version')}
						disabled={locked}
						placeholder='VD: 1.0, 2025'
					/>
					<label className={f.formGroup}>
						<span className={f.formLabel}>Trình độ tối thiểu của giảng viên</span>
						<select
							className={f.formInput}
							value={form.lecturer_min_degree ?? ''}
							disabled={locked}
							onChange={(e) => set('lecturer_min_degree', e.target.value || null)}
						>
							<option value=''>Không yêu cầu</option>
							{DEGREE_OPTIONS.map((d) => (
								<option
									key={d}
									value={d}
								>
									{d}
								</option>
							))}
						</select>
					</label>
					<TextArea
						label='Mục tiêu'
						value={form.objectives}
						onChange={str('objectives')}
						disabled={locked}
					/>
					<TextArea
						label='Yêu cầu về giảng viên'
						value={form.lecturer_requirements}
						onChange={str('lecturer_requirements')}
						disabled={locked}
					/>
					<TextArea
						label='Phương pháp đánh giá'
						value={form.assessment_method}
						onChange={str('assessment_method')}
						disabled={locked}
					/>
					<TextArea
						label='Điều kiện hoàn thành, cấp giấy chứng nhận'
						value={form.completion_criteria}
						onChange={str('completion_criteria')}
						disabled={locked}
					/>
				</div>
			</section>

			<section className={s.section}>
				<h3 className={s.sectionTitle}>Nguồn chương trình</h3>
				<div
					className={s.radioRow}
					role='radiogroup'
					aria-label='Nguồn chương trình'
				>
					<label>
						<input
							type='radio'
							name='source_type'
							checked={!external}
							disabled={locked}
							onChange={() => set('source_type', 'internal')}
						/>
						Bệnh viện tự xây dựng
					</label>
					<label>
						<input
							type='radio'
							name='source_type'
							checked={external}
							disabled={locked}
							onChange={() => set('source_type', 'external')}
						/>
						Sử dụng chương trình của cơ sở khác
					</label>
				</div>
				{external && (
					<div className={s.grid2}>
						<TextInput
							label='Cơ sở ban hành chương trình'
							value={form.source_org}
							onChange={str('source_org')}
							disabled={locked}
						/>
						<TextInput
							label='Số văn bản đồng ý cho sử dụng'
							value={form.consent_doc_no}
							onChange={str('consent_doc_no')}
							disabled={locked}
						/>
						<DateInput
							label='Ngày văn bản'
							value={form.consent_date}
							onChange={str('consent_date')}
							disabled={locked}
						/>
						<div className={f.formGroup}>
							<span className={f.formLabel}>Bản scan văn bản đồng ý</span>
							<FileSlot
								file={dossier.files.consent}
								disabled={locked || busy}
								onPick={upload('consent')}
							/>
						</div>
					</div>
				)}
			</section>

			{!external && (
				<section className={s.section}>
					<div className={s.sectionHead}>
						<h3 className={s.sectionTitle}>Tổ soạn thảo</h3>
						<span className={s.sectionHint}>Có tổ trưởng; thành viên không trùng hội đồng thẩm định</span>
					</div>
					<CommitteeEditor
						key={JSON.stringify(drafting)}
						programId={programId}
						committee='drafting'
						members={drafting}
						disabled={locked}
						onSaved={apply}
					/>
				</section>
			)}

			{!external && (
				<section className={s.section}>
					<div className={s.sectionHead}>
						<h3 className={s.sectionTitle}>Hội đồng thẩm định</h3>
						<span className={s.sectionHint}>Tối thiểu 5 người: chủ tịch, 2 phản biện, thư ký, ủy viên</span>
					</div>
					<CommitteeEditor
						key={JSON.stringify(appraisal)}
						programId={programId}
						committee='appraisal'
						members={appraisal}
						disabled={locked || st === 'issued'}
						onSaved={apply}
					/>
					<div className={s.grid2}>
						<DateInput
							label='Ngày họp thẩm định'
							value={form.appraisal_date}
							onChange={str('appraisal_date')}
							disabled={locked}
						/>
						<div className={f.formGroup}>
							<span className={f.formLabel}>Kết luận của hội đồng</span>
							<Toggle
								on={form.appraisal_passed === true}
								onChange={() => set('appraisal_passed', form.appraisal_passed === true ? false : true)}
								disabled={locked}
								label='Đạt'
							/>
						</div>
						<TextArea
							label='Ý kiến kết luận'
							value={form.appraisal_conclusion}
							onChange={str('appraisal_conclusion')}
							disabled={locked}
							rows={2}
						/>
						<div className={`${f.formGroup} ${s.full}`}>
							<span className={f.formLabel}>Biên bản thẩm định</span>
							<FileSlot
								file={dossier.files.appraisal_minutes}
								disabled={locked || busy}
								onPick={upload('appraisal_minutes')}
							/>
						</div>
					</div>
				</section>
			)}

			<section className={s.section}>
				<h3 className={s.sectionTitle}>{external ? 'Quyết định áp dụng' : 'Quyết định ban hành'}</h3>
				<div className={s.grid2}>
					<TextInput
						label='Số quyết định'
						value={form.issue_decision_no}
						onChange={str('issue_decision_no')}
						disabled={locked}
					/>
					<DateInput
						label='Ngày quyết định'
						value={form.issue_decision_date}
						onChange={str('issue_decision_date')}
						disabled={locked}
					/>
					<div className={`${f.formGroup} ${s.full}`}>
						<span className={f.formLabel}>Bản scan quyết định</span>
						<FileSlot
							file={dossier.files.issue_decision}
							disabled={locked || busy}
							onPick={upload('issue_decision')}
						/>
					</div>
				</div>
			</section>

			{canEdit && (
				<div className={s.footerBar}>
					{dirty && <span className={s.warn}>Có thay đổi chưa lưu</span>}
					<Button
						variant='secondary'
						disabled={!dirty || busy}
						onClick={() => setForm(pickFields(dossier))}
					>
						Hoàn tác
					</Button>
					<Button
						disabled={!dirty || busy}
						onClick={save}
					>
						Lưu hồ sơ
					</Button>
				</div>
			)}
		</div>
	);
}
