import { FormField } from '@/shared/components/Input/FormField';
import { ATTENDANCE_MODE, ATTENDANCE_MODE_ORDER, type AttendanceMode } from '@/shared/utils/attendanceMode';
import React, { useId, useEffect, useState } from 'react';
import { LayersSvg, PlusSvg, TrashSvg, XSvg } from '@/assets/icons';
import { DatePicker, HelpTip, Modal, ModalActions } from '@/shared/components';
import { Toggle } from '@/shared/components/Input/Toggle';
import { SearchInput } from '@/shared/components/Table/TableToolbar';
import { apiClient } from '@/shared/api/axios';
import { patternApi, type ShiftPattern } from '@/features/staff-attendance/api/shiftApi';
import { CLASS_TYPES, EMPTY_FORM, TRAINING_TYPE, type Course, type CourseFormData } from '../types/course.type';
import { courseToForm } from '../utils/courseForm';

interface SimpleItem {
	id: string;
	name: string;
}

interface TypeItem extends SimpleItem {
	attendance_mode?: AttendanceMode;
	shift_pattern_id?: number | null;
}

interface ProgramOption extends SimpleItem {
	code: string | null;
	training_type_id: string | null;
}

// Gợi ý tên khóa ĐTLT theo đợt: "ĐTLT Đợt 3/2026".
const dtltName = (batch: string) => `ĐTLT Đợt ${batch}/${new Date().getFullYear()}`;
import styles from '../pages/Courses.module.css';
import m from '@/shared/components/Modal/Modal.module.css';
import { CfgField, CustomFields, useFormConfig, type CustomValues } from '@/shared/formConfig';
import { useFormDirty } from '@/shared/hooks/useFormDirty';


function ListEditor({
	label,
	items,
	onChange,
	placeholder,
	addLabel,
}: {
	label: string;
	items: string[];
	onChange: (items: string[]) => void;
	placeholder: string;
	addLabel: string;
}) {
	const labelId = useId();
	return (
		<div
			className={styles.formGroup}
			style={{ gridColumn: '1 / -1' }}
			role='group'
			aria-labelledby={labelId}
		>
			<div id={labelId} className={styles.formLabel}>{label}</div>
			{items.length === 0 && <div className={styles.hint}>Chưa có mục nào.</div>}
			{items.length > 0 && (
				<div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
					{items.map((item, idx) => (
						<div
							key={idx}
							style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)' }}
						>
							<span style={{ flexShrink: 0, fontSize: 'var(--font-size-sm)', color: 'var(--color-gray-500)', minWidth: 18 }}>
								{idx + 1}.
							</span>
							<input
								aria-label={`${label} ${idx + 1}`}
								className={styles.formInput}
								value={item}
								onChange={(e) => {
									const next = [...items];
									next[idx] = e.target.value;
									onChange(next);
								}}
								placeholder={placeholder}
							/>
							<button
								type='button'
								className={`${styles.actionBtn} ${styles.danger}`}
								title='Xóa mục'
								aria-label={`Xóa ${label.toLowerCase()} ${idx + 1}`}
								onClick={() => onChange(items.filter((_, i) => i !== idx))}
							>
								<TrashSvg />
							</button>
						</div>
					))}
				</div>
			)}
			<button
				type='button'
				className={styles.btnGhost}
				style={{ alignSelf: 'flex-start', marginTop: 'var(--space-2)' }}
				onClick={() => onChange([...items, ''])}
			>
				<PlusSvg /> {addLabel}
			</button>
		</div>
	);
}

export function CourseFormModal({
	mode,
	course,
	initial,
	onClose,
	onSave,
	loading,
	cloneOf,
}: {
	mode: 'add' | 'edit';
	course?: Course;
	/** Giá trị điền sẵn khi thêm mới (vd tạo khóa từ hạng mục kế hoạch). */
	initial?: Partial<CourseFormData>;
	/** Tên khóa gốc khi nhân bản — đổi tiêu đề/nút cho rõ */
	cloneOf?: string;
	onClose: () => void;
	onSave: (d: CourseFormData) => void;
	loading: boolean;
}) {
	// id duy nhất cho từng ô — CfgField nối nhãn qua htmlFor
	const fieldUid = useId();
	const fid = (name: string) => `${fieldUid}-${name}`;
	// Trang "Đợt thực hành GPHN" dùng chung modal: gọi theo đúng tên của trang đó.
	const noun = (course?.training_type_id ?? initial?.training_type_id) === TRAINING_TYPE.GPHN ? 'đợt' : 'khóa học';
	// Thêm khóa từ trang của 1 loại (ĐTLT / CTCV / GPHN) ⇒ loại đã biết, không bắt chọn lại.
	const typeFixed = mode === 'add' && !cloneOf && !!initial?.training_type_id;

	const [form, setForm] = useState<CourseFormData>(course ? courseToForm(course) : { ...EMPTY_FORM, ...initial });
	const [forms, setForms] = useState<SimpleItem[]>([]);
	const [programs, setPrograms] = useState<ProgramOption[]>([]);
	const [types, setTypes] = useState<TypeItem[]>([]);
	// Kiểu chấm công của loại hình đang chọn — khóa để "Theo loại hình" thì dùng kiểu này
	const selectedType = types.find((t) => t.id === form.training_type_id);
	const typeMode = selectedType?.attendance_mode;
	// null = chưa tải / không có quyền xem mẫu ca (phân hệ Ca & điểm danh) ⇒ ẩn ô chọn mẫu, không gửi
	const [patterns, setPatterns] = useState<ShiftPattern[] | null>(null);
	const effectiveMode = form.attendance_mode || typeMode || 'both';
	const usesShifts = effectiveMode === 'shift' || effectiveMode === 'both';
	// Chấm theo buổi học cũng dùng mẫu ca: giờ của buổi chưa đặt giờ (utils/attendanceMode.patternHoursJoin)
	const usesPattern = effectiveMode !== 'none';
	// Mẫu khóa sẽ dùng khi để "Theo loại hình": mẫu của loại hình ⇒ mẫu mặc định toàn viện
	const inheritedPattern =
		patterns?.find((p) => p.id === selectedType?.shift_pattern_id) ?? patterns?.find((p) => p.is_default);

	useEffect(() => {
		apiClient.get<{ data: SimpleItem[] }>('/training-forms?limit=0').then((r) => setForms(r.data)).catch(() => {});
		apiClient.get<{ data: ProgramOption[] }>('/training-programs?limit=0&fields=lite').then((r) => setPrograms(r.data)).catch(() => {});
		apiClient.get<{ data: TypeItem[] }>('/training-types?limit=0').then((r) => setTypes(r.data)).catch(() => {});
		patternApi.list().then(setPatterns).catch(() => {});
	}, []);
	// Nhãn / bắt buộc / giới hạn / trường tùy chỉnh theo Cấu hình form
	const cfg = useFormConfig('course', 'admin');
	const [custom, setCustom] = useState<CustomValues>(course?.custom ?? initial?.custom ?? {});
	// Esc / bấm nền / X / Hủy hỏi lại khi form đã sửa (Modal `dirty`)
	const dirty = useFormDirty(form, custom);
	const [errors, setErrors] = useState<Record<string, string>>({});

	// Chỉ cho chọn chương trình cùng loại với khóa; chương trình chưa gán loại thì luôn hiện,
	// chương trình đã chọn từ trước vẫn hiện để bỏ chọn được.
	const visiblePrograms = programs.filter(
		(p) =>
			!form.training_type_id ||
			!p.training_type_id ||
			p.training_type_id === form.training_type_id ||
			form.program_ids.includes(p.id),
	);
	const [programQ, setProgramQ] = useState('');
	const q = programQ.trim().toLowerCase();
	const filteredPrograms = q
		? visiblePrograms.filter((p) => `${p.code ?? ''} ${p.name}`.toLowerCase().includes(q))
		: visiblePrograms;

	const changeType =(typeId: string) =>
		setForm((f) => ({
			...f,
			training_type_id: typeId,
			// GPHN mặc định mở liên tục
			is_rolling: typeId === TRAINING_TYPE.GPHN,
			batch_no: typeId === TRAINING_TYPE.DTLT ? f.batch_no : '',
		}));

	const changeBatch = (batch: string) => {
		setForm((f) => {
			const autoName = !f.name.trim() || (!!f.batch_no && f.name === dtltName(f.batch_no));
			return { ...f, batch_no: batch, name: autoName && batch ? dtltName(batch) : f.name };
		});
		setErrors((er) => ({ ...er, batch_no: '' }));
	};

	// Khóa mở liên tục không dùng ngày khóa / cửa sổ đăng ký — xóa khi lưu cho khỏi lệch.
	// Mẫu ca: không xem được danh sách mẫu ⇒ không gửi (giữ mẫu đã gán ở trang Ca & mẫu ca tuần);
	// khóa không chấm công ⇒ gỡ mẫu riêng.
	const submit = () => {
		const { shift_pattern_id, zalo_groups, ...rest } = form;
		const base = {
			...rest,
			...(askZalo ? { zalo_groups: zaloOfPicked(zalo_groups) } : {}),
			...(patterns ? { shift_pattern_id: usesPattern ? shift_pattern_id : '' } : {}),
			custom,
		};
		onSave(
			form.is_rolling ? { ...base, start_date: '', end_date: '', enrollment_start_date: '', enrollment_end_date: '' } : base,
		);
	};

	const set =
		(k: keyof CourseFormData) =>
		(e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
			setForm((f) => ({ ...f, [k]: e.target.value }));
			setErrors((er) => ({ ...er, [k]: '' }));
		};

	const full = { gridColumn: '1 / -1' };

	// Tạo khóa theo lớp: mỗi chương trình đã chọn là 1 lớp ⇒ dán luôn link nhóm Zalo của lớp
	// (thư trúng tuyển gửi kèm link). Sửa khóa / lớp mở thêm: dán ở tab Học viên.
	const askZalo = mode === 'add' && CLASS_TYPES.has(form.training_type_id);
	const pickedPrograms = form.program_ids
		.map((id) => programs.find((p) => p.id === id))
		.filter((p): p is ProgramOption => !!p);
	const zaloOfPicked = (groups: Record<string, string> = {}): Record<string, string> =>
		Object.fromEntries(
			pickedPrograms.map((p): [string, string] => [p.id, (groups[p.id] ?? '').trim()]).filter(([, url]) => url),
		);
	const setZalo = (programId: string, url: string) => {
		setForm((f) => ({ ...f, zalo_groups: { ...f.zalo_groups, [programId]: url } }));
		setErrors((er) => ({ ...er, [`zalo_${programId}`]: '' }));
	};

	const validate = () => {
		const err: Record<string, string> = cfg.validate({ ...form }, custom, { mode: mode === 'add' ? 'create' : 'edit' });
		if (!form.name.trim()) err.name ||= 'Vui lòng nhập tên khóa học';
		if (form.training_type_id === TRAINING_TYPE.DTLT && !form.batch_no)
			err.batch_no = 'Khóa ĐTLT cần số đợt';
		if (form.batch_no && (!Number.isInteger(Number(form.batch_no)) || Number(form.batch_no) < 1))
			err.batch_no = 'Số đợt phải là số nguyên dương';
		if (askZalo)
			for (const [id, url] of Object.entries(zaloOfPicked(form.zalo_groups)))
				if (!/^https?:\/\/\S+$/i.test(url)) err[`zalo_${id}`] = 'Link phải bắt đầu bằng https://';
		setErrors(err);
		return !Object.values(err).some(Boolean);
	};

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			icon={<LayersSvg />}
			title={cloneOf ? `Nhân bản ${noun}` : mode === 'add' ? `Thêm ${noun}` : `Chỉnh sửa ${noun}`}
			subtitle={
				cloneOf
					? `Từ "${cloneOf}" — kiểm tra lại tên, số đợt và ngày học trước khi lưu`
					: mode === 'edit'
						? course?.name
						: undefined
			}
			size='lg'
			className={styles.modal}
			bodyClassName={styles.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() => validate() && submit()}
					loading={loading}
					confirmLabel={cloneOf ? 'Tạo bản sao' : mode === 'add' ? `Thêm ${noun}` : 'Lưu thay đổi'}
				/>
			}
		>
			<div className={styles.formGrid2}>
				<div
					className={styles.sectionTitle}
					style={full}
				>
					1. Thông tin chung
				</div>
				<CfgField
					cfg={cfg}
					name='name' htmlFor={fid('name')}
					label='Tên khóa học'
					required
					error={errors.name}
					style={full}
				>
					<input id={fid('name')} aria-invalid={!!errors.name || undefined}
						className={`${styles.formInput} ${errors.name ? styles.inputError : ''}`}
						value={form.name}
						onChange={set('name')}
						placeholder='VD: Khóa Cấp cứu cơ bản K1/2026'
					/>
				</CfgField>
				{!typeFixed && (
				<CfgField cfg={cfg} name='training_type_id' htmlFor={fid('training_type_id')} error={errors.training_type_id} label='Loại khóa'>
					<select id={fid('training_type_id')} aria-invalid={!!errors.training_type_id || undefined}
						className={styles.formInput}
						value={form.training_type_id}
						onChange={(e) => changeType(e.target.value)}
					>
						<option value=''>-- Chọn loại khóa --</option>
						{types.map((t) => (
							<option
								key={t.id}
								value={t.id}
							>
								{t.name}
							</option>
						))}
					</select>
				</CfgField>
				)}
				{form.training_type_id === TRAINING_TYPE.DTLT ? (
					<CfgField
						cfg={cfg}
						name='batch_no' htmlFor={fid('batch_no')}
						label='Đợt số'
						required
						error={errors.batch_no}
					>
						<input id={fid('batch_no')} aria-invalid={!!errors.batch_no || undefined}
							type='number'
							min={1}
							className={`${styles.formInput} ${errors.batch_no ? styles.inputError : ''}`}
							value={form.batch_no}
							onChange={(e) => changeBatch(e.target.value)}
							placeholder='VD: 3'
						/>
					</CfgField>
				) : (
					<FormField
						label='Lịch khóa'
						htmlFor={fid('is_rolling')}
						help='Bật: mỗi học viên có lịch học riêng. Tắt: cả lớp học theo một lịch chung.'
					>
						<div className={`${styles.formInput} ${styles.toggleBox}`}>
							<Toggle
								id={fid('is_rolling')}
								on={form.is_rolling}
								onChange={() => setForm((f) => ({ ...f, is_rolling: !f.is_rolling }))}
								title='Mở liên tục'
							/>
							{/* label gắn với nút công tắc: bấm chữ cũng bật/tắt, trình đọc màn hình đọc đúng tên */}
							<label htmlFor={fid('is_rolling')}>Mở liên tục</label>
						</div>
					</FormField>
				)}
				<CfgField cfg={cfg} name='training_form_id' htmlFor={fid('training_form_id')} error={errors.training_form_id} label='Hình thức học'>
					<select id={fid('training_form_id')} aria-invalid={!!errors.training_form_id || undefined}
						className={styles.formInput}
						value={form.training_form_id}
						onChange={set('training_form_id')}
					>
						<option value=''>-- Chọn --</option>
						{forms.map((f) => (
							<option
								key={f.id}
								value={f.id}
							>
								{f.name}
							</option>
						))}
					</select>
				</CfgField>
				<FormField
					label='Chế độ đăng ký'
					htmlFor={fid('is_public_registration')}
					help='Công khai: có link đăng ký cho người ngoài bệnh viện. Nội bộ: chỉ nhân sự nội bộ được ghi danh.'
				>
					<select
						id={fid('is_public_registration')}
						className={styles.formInput}
						value={form.is_public_registration ? '1' : '0'}
						onChange={(e) => setForm((f) => ({ ...f, is_public_registration: e.target.value === '1' }))}
					>
						<option value='1'>Công khai</option>
						<option value='0'>Nội bộ</option>
					</select>
				</FormField>
				{/* Chấm công mặc định theo loại hình — hiếm khi đổi ⇒ thu gọn, mở sẵn khi khóa đã chọn riêng */}
				<details
					className={styles.collapse}
					style={full}
					open={!!(form.attendance_mode || form.shift_pattern_id)}
				>
					<summary className={styles.collapseSummary}>Tùy chọn chấm công (mặc định theo loại hình)</summary>
					<div className={styles.formGrid2}>
					<FormField
						label='Kiểu chấm công'
						htmlFor={fid('attendance_mode')}
						help={ATTENDANCE_MODE[form.attendance_mode || typeMode || 'both'].hint}
						style={full}
					>
						<select
							id={fid('attendance_mode')}
							className={styles.formInput}
							value={form.attendance_mode}
							onChange={(e) => setForm((f) => ({ ...f, attendance_mode: e.target.value as AttendanceMode | '' }))}
						>
							<option value=''>
								Theo loại hình
								{typeMode ? ` (${ATTENDANCE_MODE[typeMode].label.toLowerCase()})` : ''}
							</option>
							{ATTENDANCE_MODE_ORDER.map((k) => (
								<option
									key={k}
									value={k}
								>
									{ATTENDANCE_MODE[k].label}
								</option>
							))}
						</select>
					</FormField>
					{usesPattern && patterns && (
						<FormField
							label='Mẫu ca tuần'
							htmlFor={fid('shift_pattern_id')}
							help={
								usesShifts
									? `Ngày học và giờ vào / ra của học viên theo mẫu này. Ca trực không cần có trong mẫu — chấm ở máy là được ghi.${effectiveMode === 'both' ? ' Buổi học chưa đặt giờ cũng lấy giờ theo mẫu này.' : ''}`
									: 'Buổi học chưa đặt giờ (vd tạo từ kế hoạch giảng dạy) lấy giờ theo mẫu này — từ ca sớm nhất tới ca muộn nhất trong ngày — khi ghép lượt chấm vân tay.'
							}
							style={full}
						>
							<select
								id={fid('shift_pattern_id')}
								className={styles.formInput}
								value={form.shift_pattern_id ?? ''}
								onChange={(e) => setForm((f) => ({ ...f, shift_pattern_id: e.target.value }))}
							>
								<option value=''>
									Theo loại hình
									{inheritedPattern ? ` (${inheritedPattern.name})` : ''}
								</option>
								{patterns.map((p) => (
									<option
										key={p.id}
										value={String(p.id)}
									>
										{p.name}
									</option>
								))}
							</select>
						</FormField>
					)}
					</div>
				</details>
				<FormField
					label='Chương trình đào tạo áp dụng'
					help={
						CLASS_TYPES.has(form.training_type_id)
							? 'Mỗi chương trình của khóa là một lớp. Sĩ số tối thiểu / tối đa đặt ở Chương trình đào tạo: đủ tối thiểu thì hệ thống báo để bấm "Mở lớp"; lớp đầy thì người duyệt sau vào danh sách chờ, khóa mới có chương trình đó tự nhận người chờ.'
							: undefined
					}
					style={full}
				>
					{visiblePrograms.length === 0 ? (
						<div className={styles.hint}>
							{programs.length === 0
								? 'Chưa có chương trình đào tạo nào.'
								: 'Chưa có chương trình nào thuộc loại khóa này.'}
						</div>
					) : (
						<div className={styles.pickBox}>
							<div className={styles.pickHead}>
								<SearchInput
									value={programQ}
									onChange={setProgramQ}
									placeholder='Tìm mã, tên…'
									aria-label='Tìm chương trình theo mã hoặc tên'
								/>
								<span className={styles.pickCount}>
									Đã chọn <b>{form.program_ids.length}</b>/{visiblePrograms.length}
								</span>
								{form.program_ids.length > 0 && (
									<button
										type='button'
										className={styles.pickClear}
										onClick={() => setForm((f) => ({ ...f, program_ids: [] }))}
									>
										Bỏ chọn
									</button>
								)}
							</div>
							{/* Danh sách dài (vài chục chương trình) cuộn riêng ⇒ hiện sẵn những mục đã chọn, bỏ chọn ngay tại đây */}
							{pickedPrograms.length > 0 && (
								<div className={styles.pickChosen}>
									{pickedPrograms.map((p) => (
										<button
											key={p.id}
											type='button'
											className={styles.pickChip}
											title={`Bỏ chọn ${p.name}`}
											onClick={() => setForm((f) => ({ ...f, program_ids: f.program_ids.filter((x) => x !== p.id) }))}
										>
											<span>{p.code ? `${p.code} · ${p.name}` : p.name}</span>
											<XSvg aria-hidden='true' />
										</button>
									))}
								</div>
							)}
							<div className={styles.pickList}>
								{filteredPrograms.length === 0 && <div className={styles.pickEmpty}>Không tìm thấy chương trình phù hợp.</div>}
								{filteredPrograms.map((p) => {
									const on = form.program_ids.includes(p.id);
									return (
										<label
											key={p.id}
											className={`${styles.pickRow} ${on ? styles.pickRowOn : ''}`}
										>
											<input
												type='checkbox'
												checked={on}
												onChange={() =>
													setForm((f) => ({
														...f,
														program_ids: on ? f.program_ids.filter((x) => x !== p.id) : [...f.program_ids, p.id],
													}))
												}
											/>
											{p.code && <span className={styles.pickCode}>{p.code}</span>}
											<span className={styles.pickName}>{p.name}</span>
										</label>
									);
								})}
							</div>
						</div>
					)}
				</FormField>
				{askZalo && pickedPrograms.length > 0 && (
					<div
						className={styles.formGroup}
						style={full}
						role='group'
						aria-labelledby={fid('zalo')}
					>
						<div
							id={fid('zalo')}
							className={styles.formLabel}
						>
							Nhóm lớp Zalo
						</div>
						<div className={styles.hint}>
							Dán link nhóm Zalo của từng lớp — thư trúng tuyển gửi kèm link để học viên vào nhóm. Để trống thì dán
							sau ở tab Học viên (ở đó tải được cả ảnh QR).
						</div>
						<div className={styles.zaloRows}>
							{pickedPrograms.map((p) => {
								const err = errors[`zalo_${p.id}`];
								return (
									<div
										key={p.id}
										className={styles.zaloRow}
									>
										<label
											htmlFor={fid(`zalo-${p.id}`)}
											className={styles.zaloName}
										>
											{p.code && <span className={styles.pickCode}>{p.code}</span>}
											{p.name}
										</label>
										<div>
											<input
												id={fid(`zalo-${p.id}`)}
												type='url'
												inputMode='url'
												className={`${styles.formInput} ${err ? styles.inputError : ''}`}
												placeholder='https://zalo.me/g/…'
												value={form.zalo_groups?.[p.id] ?? ''}
												onChange={(e) => setZalo(p.id, e.target.value)}
												aria-invalid={!!err}
												aria-describedby={err ? fid(`zalo-${p.id}-err`) : undefined}
											/>
											{err && (
												<div
													id={fid(`zalo-${p.id}-err`)}
													className={styles.fieldError}
												>
													{err}
												</div>
											)}
										</div>
									</div>
								);
							})}
						</div>
					</div>
				)}
				{mode === 'edit' && (
					<FormField
						label='Hủy khóa'
						htmlFor={fid('cancelled')}
					>
						<div className={`${styles.formInput} ${styles.toggleBox}`}>
							<Toggle
								id={fid('cancelled')}
								on={form.status === 'cancelled'}
								onChange={() =>
									setForm((f) => ({ ...f, status: f.status === 'cancelled' ? 'draft' : 'cancelled' }))
								}
							/>
							<label
								htmlFor={fid('cancelled')}
								style={{ color: form.status === 'cancelled' ? 'var(--tone-red-fg)' : undefined }}
							>
								Hủy khóa học này
							</label>
						</div>
					</FormField>
				)}

				<CustomFields
					cfg={cfg}
					value={custom}
					onChange={setCustom}
					errors={errors}
					sectionClassName={m.formSectionTitle}
					inputClassName={styles.formInput}
				/>
				<div
					className={styles.sectionTitle}
					style={full}
				>
					2. Thời gian
					{!form.is_rolling && (
						<HelpTip>
							{CLASS_TYPES.has(form.training_type_id)
								? 'Khi bấm "Mở lớp" ở tab Học viên, hệ thống gợi ý sẵn ngày học. Ngày khóa tự tính từ ngày sớm nhất → muộn nhất của các lớp; trạng thái khóa tự tính theo các ngày đó.'
								: 'Trạng thái (Sắp khai giảng / Đang mở đăng ký / Đang học / Hoàn thành) tự tính từ các ngày bên dưới.'}
						</HelpTip>
					)}
				</div>
				{form.is_rolling ? (
					<div
						className={styles.hint}
						style={full}
					>
						Khóa mở liên tục không có ngày khóa.
						<HelpTip>Luôn nhận học viên — ngày bắt đầu / kết thúc nhập ở hồ sơ từng học viên.</HelpTip>
					</div>
				) : (
					<>
						{CLASS_TYPES.has(form.training_type_id) ? (
							<div
								className={styles.hint}
								style={full}
							>
								Ngày học đặt theo từng lớp.
							</div>
						) : (
							<>
								<FormField label='Ngày bắt đầu'>
									<DatePicker
										value={form.start_date}
										onChange={(val) => setForm((f) => ({ ...f, start_date: val }))}
										max={form.end_date || undefined}
									/>
								</FormField>
								<FormField label='Ngày kết thúc'>
									<DatePicker
										value={form.end_date}
										onChange={(val) => setForm((f) => ({ ...f, end_date: val }))}
										min={form.start_date || undefined}
									/>
								</FormField>
							</>
						)}
						<FormField
							label='Mở đăng ký từ'
						>
							<DatePicker
								value={form.enrollment_start_date}
								onChange={(val) => setForm((f) => ({ ...f, enrollment_start_date: val }))}
								max={form.enrollment_end_date || undefined}
							/>
						</FormField>
						<FormField label='Đóng đăng ký sau'>
							<DatePicker
								value={form.enrollment_end_date}
								onChange={(val) => setForm((f) => ({ ...f, enrollment_end_date: val }))}
								min={form.enrollment_start_date || undefined}
							/>
						</FormField>
					</>
				)}

				{/* Phần giới thiệu ít dùng — thu gọn, chỉ mở sẵn khi đã có nội dung */}
				<details
					className={styles.collapse}
					style={full}
					open={!!(form.description || form.prerequisites.length || form.objectives.length)}
				>
					<summary className={styles.sectionTitle}>
						3. Giới thiệu khóa học (không bắt buộc)
					</summary>
					<div className={styles.formGrid2}>
						<CfgField
							cfg={cfg}
							name='description' htmlFor={fid('description')}
							error={errors.description}
							label='Mô tả'
							style={full}
						>
							<textarea id={fid('description')} aria-invalid={!!errors.description || undefined}
								className={styles.formTextarea}
								value={form.description}
								onChange={set('description')}
								rows={3}
								placeholder='Mô tả ngắn về khóa học...'
							/>
						</CfgField>
						<ListEditor
							label='Điều kiện'
							items={form.prerequisites}
							onChange={(items) => setForm((f) => ({ ...f, prerequisites: items }))}
							placeholder='VD: Đã hoàn thành khóa Cấp cứu cơ bản'
							addLabel='Thêm điều kiện'
						/>
						<ListEditor
							label='Mục tiêu'
							items={form.objectives}
							onChange={(items) => setForm((f) => ({ ...f, objectives: items }))}
							placeholder='VD: Nắm vững quy trình cấp cứu ngừng tuần hoàn'
							addLabel='Thêm mục tiêu'
						/>
					</div>
				</details>
			</div>
		</Modal>
	);
}
