import { DatePicker, HelpTip, Modal, ModalActions, ToggleField } from '@/shared/components';
import m from '@/shared/components/Modal/Modal.module.css';
import { useEffect, useId, useState } from 'react';
import { UsersSvg } from '@/assets/icons';
import { searchUsers, type UserSuggestion } from '../../topics/api/topicApi';
import {
	EMPTY_PARTICIPANT_FORM,
	PARTICIPATION_LABELS,
	SOURCE_LABELS,
	type ParticipantForm,
	type ParticipantSource,
	type ParticipationType,
	type SeminarParticipant,
} from '../types/seminar.type';
import { GENDER_OPTIONS } from '../../../shared/utils/gender';
import styles from '../pages/Seminar.module.css';
import css from './ParticipantFormModal.module.css';
import { useFormDirty } from '@/shared/hooks/useFormDirty';

const PHONE_RE = /^[0-9+ .-]{8,20}$/;

function toForm(p: SeminarParticipant): ParticipantForm {
	return {
		user_id: p.user_id,
		title_prefix: p.title_prefix ?? '',
		full_name: p.full_name,
		dob: p.dob ? p.dob.slice(0, 10) : '',
		dob_text: p.dob_text ?? '',
		gender: p.gender ?? '',
		organization: p.organization ?? '',
		department_raw: p.department_raw ?? '',
		staff_number: p.staff_number != null ? String(p.staff_number) : '',
		qualification_raw: p.qualification_raw ?? '',
		source: p.source,
		is_foreign: p.is_foreign,
		participation_type: p.participation_type,
		cme_credits: p.cme_credits != null ? String(p.cme_credits) : '',
		cme_sessions: p.cme_sessions != null ? String(p.cme_sessions) : '',
		cme_report_count: p.cme_report_count != null ? String(p.cme_report_count) : '',
		notes: p.notes ?? '',
		phone: p.phone ?? '',
		cme_mailing_address: p.cme_mailing_address ?? '',
	};
}

export function ParticipantFormModal({
	mode,
	participant,
	defaults,
	existingUserIds,
	loading,
	onClose,
	onSave,
}: {
	mode: 'add' | 'edit';
	participant?: SeminarParticipant | null;
	/** Giá trị điền sẵn khi thêm mới (nhập tiếp người sau) */
	defaults?: Partial<ParticipantForm>;
	/** Tài khoản đã có trong danh sách người tham dự — gợi ý vẫn hiện nhưng không chọn được */
	existingUserIds?: ReadonlySet<string>;
	loading: boolean;
	onClose: () => void;
	/** addAnother: lưu xong mở luôn form trống cho người kế tiếp */
	onSave: (form: ParticipantForm, addAnother: boolean) => void | Promise<unknown>;
}) {
	const [form, setForm] = useState<ParticipantForm>(
		participant ? toForm(participant) : { ...EMPTY_PARTICIPANT_FORM, ...defaults },
	);
	// Esc / bấm nền / X / Hủy hỏi lại khi form đã sửa (Modal `dirty`)
	const dirty = useFormDirty(form);
	const [err, setErr] = useState('');
	const [phoneErr, setPhoneErr] = useState('');
	const uid = useId();
	const fid = (n: string) => `${uid}-${n}`;
	const [q, setQ] = useState('');
	const [sugs, setSugs] = useState<UserSuggestion[]>([]);
	const [showSugs, setShowSugs] = useState(false);

	useEffect(() => {
		const run = () => {
			if (form.source !== 'internal' || !q.trim() || form.user_id) {
				setSugs([]);
				return;
			}
			searchUsers(q.trim())
				.then((res) => {
					setSugs(res.data);
					setShowSugs(true);
				})
				.catch(() => setSugs([]));
		};
		const t = setTimeout(run, 300);
		return () => clearTimeout(t);
	}, [q, form.source, form.user_id]);

	const pickUser = (u: UserSuggestion) => {
		setForm((f) => ({
			...f,
			user_id: u.id,
			full_name: u.full_name,
			staff_number: u.staff_number ?? '',
			source: 'internal',
		}));
		setQ(u.full_name);
		setShowSugs(false);
	};

	// Thêm mới: bỏ người đã chọn để tìm người khác ngay trong form (không phải đóng mở lại).
	// Sửa: chỉ bỏ liên kết tài khoản, giữ họ tên / MNV đang ghi.
	const clearUser = () => {
		if (mode === 'add') {
			setForm((f) => ({ ...f, user_id: null, full_name: '', staff_number: '' }));
			setQ('');
			setSugs([]);
			setErr('');
		} else {
			setForm((f) => ({ ...f, user_id: null }));
		}
	};

	const set =
		<K extends keyof ParticipantForm>(k: K) =>
		(
			e: React.ChangeEvent<
				HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
			>,
		) => {
			const v =
				e.target.type === 'checkbox'
					? (e.target as HTMLInputElement).checked
					: e.target.value;
			setForm((f) => ({ ...f, [k]: v }));
			setErr('');
			if (k === 'phone') setPhoneErr('');
		};

	const submit = async (addAnother = false) => {
		if (!form.full_name.trim()) {
			setErr('Vui lòng nhập họ tên');
			return;
		}
		// Danh sách vừa cập nhật (người khác thêm cùng lúc) sau khi đã chọn → báo ngay trong form
		if (mode === 'add' && form.user_id && existingUserIds?.has(form.user_id)) {
			setErr('Cán bộ này đã có trong danh sách người tham dự — bấm "chọn người khác".');
			return;
		}
		// Cùng mẫu với backend (seminars.routes.js participantContactRules)
		if (
			form.source === 'external' &&
			form.phone.trim() &&
			!PHONE_RE.test(form.phone.trim())
		) {
			setPhoneErr('Số điện thoại không hợp lệ');
			return;
		}
		await onSave(form, addAnother);
	};

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			icon={<UsersSvg />}
			title={mode === 'add' ? 'Thêm người tham dự' : 'Sửa người tham dự'}
			className={styles.modal}
			bodyClassName={styles.modalBody}
			footer={
				<>
					{mode === 'add' && (
						<button
							type='button'
							className={styles.btnGhost}
							onClick={() => void submit(true)}
							disabled={loading}
						>
							Thêm & nhập tiếp
						</button>
					)}
					<ModalActions
						onCancel={onClose}
						onConfirm={() => void submit()}
						loading={loading}
						confirmLabel={mode === 'add' ? 'Thêm' : 'Lưu'}
					/>
				</>
			}
		>
			<div className={styles.formGrid}>
				<div className={styles.formGroup}>
					<span className={m.formLabelRow}>
						<label
							className={styles.formLabel}
							htmlFor={fid('source')}
						>
							Nguồn
						</label>
						<HelpTip>Nội viện: chọn từ danh bạ cán bộ. Ngoại viện: nhập tay.</HelpTip>
					</span>
					<select
						id={fid('source')}
						className={styles.formInput}
						value={form.source}
						onChange={(e) => {
							const source = e.target.value as ParticipantSource;
							setForm((f) => ({
								...f,
								source,
								user_id: source === 'external' ? null : f.user_id,
							}));
						}}
					>
						{(Object.keys(SOURCE_LABELS) as ParticipantSource[]).map((s) => (
							<option key={s} value={s}>
								{SOURCE_LABELS[s]}
							</option>
						))}
					</select>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('role')}>Vai trò</label>
					<select
						id={fid('role')}
						className={styles.formInput}
						value={form.participation_type}
						onChange={set('participation_type')}
					>
						{(Object.keys(PARTICIPATION_LABELS) as ParticipationType[]).map(
							(t) => (
								<option key={t} value={t}>
									{PARTICIPATION_LABELS[t]}
								</option>
							),
						)}
					</select>
				</div>

				{form.source === 'internal' && !form.user_id && mode === 'add' && (
					<div className={`${styles.formGroup} ${styles.full} ${styles.acWrap}`}>
						<label className={styles.formLabel} htmlFor={fid('search')}>Tìm cán bộ</label>
						<input
							id={fid('search')}
							className={styles.formInput}
							value={q}
							onChange={(e) => setQ(e.target.value)}
							placeholder='Tên hoặc mã nhân viên...'
							onFocus={() => sugs.length && setShowSugs(true)}
						/>
						{showSugs && sugs.length > 0 && (
							<div className={styles.acList} role='group' aria-label='Gợi ý cán bộ'>
								{sugs.map((u) => {
									const taken = existingUserIds?.has(u.id) ?? false;
									return (
										<button
											type='button'
											key={u.id}
											className={styles.acItem}
											onClick={() => pickUser(u)}
											disabled={taken}
										>
											{u.full_name}{' '}
											<span className={styles.acMeta}>
												#{u.staff_number ?? '—'}
											</span>
											{taken && <span className={styles.acTaken}>Đã có trong danh sách</span>}
										</button>
									);
								})}
							</div>
						)}
					</div>
				)}

				<div className={`${styles.formGroup} ${styles.full}`}>
					<div className={styles.formLabel}>
						<label htmlFor={fid('name')}>
							Họ tên <span className={styles.required}>*</span>
						</label>
						{form.user_id && (
							<button
								type='button'
								className={styles.hint}
								style={{ marginLeft: 8, cursor: 'pointer' }}
								onClick={clearUser}
							>
								{mode === 'add' ? '(chọn người khác)' : '(bỏ liên kết cán bộ)'}
							</button>
						)}
					</div>
					<input
						id={fid('name')}
						className={`${styles.formInput} ${err ? styles.inputError : ''}`}
						value={form.full_name}
						onChange={set('full_name')}
						disabled={!!form.user_id}
						aria-required='true'
						aria-invalid={err ? true : undefined}
						aria-describedby={err ? fid('name-err') : undefined}
					/>
					{err && (
						<div
							id={fid('name-err')}
							className={styles.fieldError}
							role='alert'
						>
							{err}
						</div>
					)}
				</div>

				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('prefix')}>Danh xưng</label>
					<input
						id={fid('prefix')}
						className={styles.formInput}
						value={form.title_prefix}
						onChange={set('title_prefix')}
						placeholder='Ông / Bà'
					/>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('gender')}>Giới tính</label>
					<select
						id={fid('gender')}
						className={styles.formInput}
						value={form.gender}
						onChange={set('gender')}
					>
						<option value=''>—</option>
						{GENDER_OPTIONS.map((g) => (
							<option
								key={g.value}
								value={g.value}
							>
								{g.label}
							</option>
						))}
					</select>
				</div>

				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('dob')}>Ngày sinh</label>
					<DatePicker id={fid('dob')} value={form.dob} onChange={(v) => setForm((f) => ({ ...f, dob: v }))} />
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('dobText')}>Ngày sinh (dạng chữ)</label>
					<input
						id={fid('dobText')}
						className={styles.formInput}
						value={form.dob_text}
						onChange={set('dob_text')}
						placeholder='VD: 1989'
					/>
				</div>

				{form.source === 'external' ? (
					<>
						<div className={`${styles.formGroup} ${styles.full}`}>
							<label className={styles.formLabel} htmlFor={fid('org')}>Đơn vị công tác</label>
							<input
								id={fid('org')}
								className={styles.formInput}
								value={form.organization}
								onChange={set('organization')}
							/>
						</div>
						<div className={styles.formGroup}>
							<label className={styles.formLabel} htmlFor={fid('phone')}>Số điện thoại</label>
							<input
								id={fid('phone')}
								className={`${styles.formInput} ${phoneErr ? styles.inputError : ''}`}
								type='tel'
								value={form.phone}
								onChange={set('phone')}
								inputMode='tel'
								autoComplete='off'
								maxLength={20}
								aria-invalid={phoneErr ? true : undefined}
								aria-describedby={phoneErr ? fid('phone-err') : undefined}
							/>
							{phoneErr && (
								<div
									id={fid('phone-err')}
									className={styles.fieldError}
									role='alert'
								>
									{phoneErr}
								</div>
							)}
						</div>
						<div className={styles.formGroup}>
							<label className={styles.formLabel} htmlFor={fid('cmeAddr')}>Địa chỉ nhận CME</label>
							<input
								id={fid('cmeAddr')}
								className={styles.formInput}
								value={form.cme_mailing_address}
								onChange={set('cme_mailing_address')}
								maxLength={255}
								placeholder='Nơi gửi giấy chứng nhận'
							/>
						</div>
					</>
				) : (
					<div className={`${styles.formGroup} ${styles.full}`}>
						<label className={styles.formLabel} htmlFor={fid('dept')}>
							Khoa/phòng (ghi trong danh sách)
						</label>
						<input
							id={fid('dept')}
							className={styles.formInput}
							value={form.department_raw}
							onChange={set('department_raw')}
						/>
					</div>
				)}

				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('staff')}>Mã nhân viên</label>
					<input
						id={fid('staff')}
						className={styles.formInput}
						value={form.staff_number}
						onChange={set('staff_number')}
						inputMode='numeric'
					/>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('qual')}>Trình độ chuyên môn</label>
					<input
						id={fid('qual')}
						className={styles.formInput}
						value={form.qualification_raw}
						onChange={set('qualification_raw')}
					/>
				</div>

				{form.participation_type === 'speaker' ? (
					<div className={styles.formGroup}>
						<label className={styles.formLabel} htmlFor={fid('reports')}>Số báo cáo</label>
						<input
							id={fid('reports')}
							className={styles.formInput}
							value={form.cme_report_count}
							onChange={set('cme_report_count')}
							inputMode='numeric'
							placeholder='Để trống = 1'
						/>
						<span className={styles.hint}>2 giờ tín chỉ / báo cáo (Phụ lục I TT 32)</span>
					</div>
				) : (
					<div className={styles.formGroup}>
						<label className={styles.formLabel} htmlFor={fid('sessions')}>
							{form.participation_type === 'chair' ? 'Số buổi chủ tọa' : 'Số buổi tham dự'}
						</label>
						<input
							id={fid('sessions')}
							className={styles.formInput}
							value={form.cme_sessions}
							onChange={set('cme_sessions')}
							inputMode='decimal'
							placeholder='Để trống = cả hội nghị'
						/>
						<span className={styles.hint}>
							{form.participation_type === 'chair' ? '2 giờ / buổi' : '1,5 giờ / buổi'} (Phụ lục I TT 32)
						</span>
					</div>
				)}
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('cme')}>Tín chỉ CME (nhập tay)</label>
					<input
						id={fid('cme')}
						className={styles.formInput}
						value={form.cme_credits}
						onChange={set('cme_credits')}
						inputMode='decimal'
						placeholder='Để trống = tự quy đổi khi cấp'
					/>
				</div>
				<ToggleField
					className={css.toggleCell}
					label='Đại biểu nước ngoài'
					checked={form.is_foreign}
					onChange={(next) => {
						setForm((f) => ({ ...f, is_foreign: next }));
						setErr('');
					}}
				/>

				<div className={`${styles.formGroup} ${styles.full}`}>
					<label className={styles.formLabel} htmlFor={fid('notes')}>Ghi chú</label>
					<input
						id={fid('notes')}
						className={styles.formInput}
						value={form.notes}
						onChange={set('notes')}
					/>
				</div>
			</div>
		</Modal>
	);
}
