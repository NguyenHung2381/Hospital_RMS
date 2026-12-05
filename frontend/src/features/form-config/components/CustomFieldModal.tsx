import { useId, useMemo, useState, type ReactNode } from 'react';
import { Button, HelpTip, Modal, ToggleField } from '../../../shared/components';
import { FormField } from '../../../shared/components/Input/FormField';
import m from '../../../shared/components/Modal/Modal.module.css';
import { CustomFields } from '../../../shared/formConfig/CustomFields';
import { resolveForm } from '../../../shared/formConfig/fieldRules';
import type {
	CustomFieldDef,
	CustomFieldType,
	CustomValues,
	FieldOption,
	FormDefinition,
} from '../../../shared/formConfig/types';
import { configFromResolved } from '../../../shared/formConfig/useFormConfig';
import { cx } from '../../../shared/utils/cx';
import { removeDiacritics } from '../../../shared/utils/helper';
import s from '../pages/FormConfigs.module.css';
import { cleanRules, hasRules, TYPE_LABEL } from '../utils/formConfigHelpers';
import { RulesEditor } from './RulesEditor';
import { CalendarSvg, CheckSvg, ChevDSvg, FileTextSvg, ListSvg, MailSvg, PhoneSvg, XSvg } from '@/assets/icons';
import { useFormDirty } from '@/shared/hooks/useFormDirty';

const TYPES: CustomFieldType[] = [
	'text',
	'textarea',
	'number',
	'date',
	'select',
	'multiselect',
	'checkbox',
	'email',
	'phone',
];

// Biểu tượng + ví dụ cho từng loại — để chọn bằng mắt thay vì đoán tên
const TYPE_INFO: Record<CustomFieldType, { icon: ReactNode; ex: string }> = {
	text: { icon: 'Aa', ex: 'Mã ORCID, số quyết định' },
	textarea: { icon: <FileTextSvg />, ex: 'Ghi chú, mô tả dài' },
	number: { icon: '123', ex: 'Số năm kinh nghiệm' },
	date: { icon: <CalendarSvg />, ex: 'Ngày cấp chứng chỉ' },
	select: { icon: <ChevDSvg />, ex: 'Học hàm: GS / PGS' },
	multiselect: { icon: <ListSvg />, ex: 'Lĩnh vực quan tâm' },
	checkbox: { icon: <CheckSvg />, ex: 'Cam kết, đồng ý' },
	email: { icon: <MailSvg />, ex: 'Email liên hệ phụ' },
	phone: { icon: <PhoneSvg />, ex: 'SĐT người thân' },
};

const slug = (v: string) =>
	removeDiacritics(v)
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '_')
		.replace(/^_+|_+$/g, '')
		.slice(0, 30);

// Mã trường cố định từ lúc tạo (giá trị đã nhập lưu theo mã này) — thêm đuôi
// ngẫu nhiên để 2 trường cùng tên không đụng nhau.
const newKey = (label: string, taken: Set<string>) => {
	let key: string;
	do key = `cf_${slug(label) || 'truong'}_${Math.random().toString(36).slice(2, 6)}`;
	while (taken.has(key));
	return key;
};

const newOptionValue = (label: string, taken: string[]) => {
	const base = slug(label) || 'lua_chon';
	let v = base;
	for (let i = 2; taken.includes(v); i++) v = `${base}_${i}`;
	return v;
};

export function CustomFieldModal({
	form,
	initial,
	takenKeys,
	onClose,
	onSave,
}: {
	form: FormDefinition;
	initial: CustomFieldDef | null;
	takenKeys: Set<string>;
	onClose: () => void;
	onSave: (f: CustomFieldDef) => void;
}) {
	const [f, setF] = useState<CustomFieldDef>(initial ?? { key: '', label: '', type: 'text', required: false });
	const uid = useId();
	// Esc / bấm nền / X / Hủy hỏi lại khi form đã sửa (Modal `dirty`)
	const dirty = useFormDirty(f);
	const [error, setError] = useState('');
	const [sample, setSample] = useState<CustomValues>({});
	// Dựng form ảo chỉ có trường này để xem trước đúng như người dùng thấy
	const preview = useMemo(() => {
		const def: CustomFieldDef = {
			...f,
			key: 'preview',
			label: f.label.trim() || '',
			variants: undefined,
			options: f.options?.filter((o) => o.label.trim()),
		};
		const resolved = resolveForm(
			{ key: form.key, variants: form.variants, fields: [] },
			{ custom: def.label ? [def] : [] },
			form.variants[0].key,
		);
		return configFromResolved(resolved);
	}, [f, form]);
	const set = (patch: Partial<CustomFieldDef>) => setF((x) => ({ ...x, ...patch }));
	const hasOptions = f.type === 'select' || f.type === 'multiselect';
	const options: FieldOption[] = f.options ?? [];
	const variants = f.variants?.length ? f.variants : form.variants.map((v) => v.key);

	const setOption = (i: number, label: string) =>
		set({ options: options.map((o, j) => (j === i ? { ...o, label } : o)) });
	const addOption = () =>
		set({
			options: [
				...options,
				{
					value: newOptionValue(
						`lua chon ${options.length + 1}`,
						options.map((o) => o.value),
					),
					label: '',
				},
			],
		});

	const submit = () => {
		const label = f.label.trim();
		if (!label) return setError('Vui lòng nhập tên trường');
		let opts: FieldOption[] | undefined;
		if (hasOptions) {
			const filled = options.filter((o) => o.label.trim());
			if (!filled.length) return setError('Cần ít nhất 1 lựa chọn');
			// Lựa chọn mới thêm: đặt giá trị theo tên (giá trị cũ giữ nguyên khi đổi tên)
			const used: string[] = [];
			opts = filled.map((o) => {
				const isNew = !initial?.options?.some((x) => x.value === o.value);
				const value = isNew ? newOptionValue(o.label, used) : o.value;
				used.push(value);
				return { value, label: o.label.trim() };
			});
		}
		const typeChanged = initial && initial.type !== f.type;
		onSave({
			key: initial?.key ?? newKey(label, takenKeys),
			label,
			type: f.type,
			...(f.required && { required: true }),
			...(f.variants?.length && f.variants.length < form.variants.length && { variants: f.variants }),
			...(f.placeholder?.trim() && { placeholder: f.placeholder.trim() }),
			...(f.hint?.trim() && { hint: f.hint.trim() }),
			...(opts && { options: opts }),
			...(!typeChanged && f.rules && cleanRules(f.rules) && { rules: cleanRules(f.rules) }),
		});
	};

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			title={initial ? 'Sửa trường tùy chỉnh' : 'Thêm trường tùy chỉnh'}
			subtitle={form.title}
			bodyClassName={m.stack}
			footer={
				<>
					{error && <span className={s.modalError}>{error}</span>}
					<Button
						variant='ghost'
						onClick={onClose}
					>
						Hủy
					</Button>
					<Button onClick={submit}>{initial ? 'Cập nhật' : 'Thêm trường'}</Button>
				</>
			}
		>
			<FormField
				htmlFor='cf-label'
				label='Tên trường'
				required
			>
				<input
					id='cf-label'
					className={m.formInput}
					value={f.label}
					maxLength={200}
					placeholder='vd: Mã ORCID chủ nhiệm'
					onChange={(e) => set({ label: e.target.value })}
					autoFocus
				/>
			</FormField>
			<FormField
				label='Loại dữ liệu'
				help={TYPES.map((t) => `${TYPE_LABEL[t]}: ${TYPE_INFO[t].ex}`).join('\n')}
			>
				<div
					className={s.typeGrid}
					role='radiogroup'
				>
					{TYPES.map((t) => (
						<button
							key={t}
							type='button'
							role='radio'
							aria-checked={f.type === t}
							title={TYPE_INFO[t].ex}
							className={cx(s.typeCard, f.type === t && s.typeCardOn)}
							onClick={() =>
								set({
									type: t,
									rules: undefined,
									options: t === 'select' || t === 'multiselect' ? (f.options?.length ? f.options : []) : undefined,
								})
							}
						>
							<span className={s.typeIcon}>{TYPE_INFO[t].icon}</span>
							<span className={s.typeName}>{TYPE_LABEL[t]}</span>
						</button>
					))}
				</div>
			</FormField>
			{initial && initial.type !== f.type && (
				<div className={m.formHint}>
					Đổi loại dữ liệu: giá trị đã nhập trước đây có thể không còn hợp lệ khi sửa bản ghi.
				</div>
			)}

			{form.variants.length > 1 && (
				<div className={m.formGroup}>
					<span className={m.formLabelRow}>
						<span
							id={`${uid}-variants`}
							className={m.formLabel}
						>
							Hiện ở form nào
						</span>
						<HelpTip>Trường chỉ hiện ở các form được bật. Phải bật ít nhất 1 form.</HelpTip>
					</span>
					<div
						className={m.toggleGrid}
						role='group'
						aria-labelledby={`${uid}-variants`}
					>
						{form.variants.map((v) => {
							const on = variants.includes(v.key);
							return (
								<ToggleField
									key={v.key}
									label={v.label}
									checked={on}
									onChange={() => {
										const next = on ? variants.filter((x) => x !== v.key) : [...variants, v.key];
										if (next.length) set({ variants: next });
									}}
								/>
							);
						})}
					</div>
				</div>
			)}

			<ToggleField
				label={f.type === 'checkbox' ? 'Bắt buộc đánh dấu' : 'Bắt buộc nhập'}
				help={f.type === 'checkbox' ? 'Vd: cam kết, đồng ý điều khoản — phải đánh dấu mới gửi được.' : undefined}
				checked={!!f.required}
				onChange={(next) => set({ required: next })}
			/>

			{hasOptions && (
				<FormField
					label='Danh sách lựa chọn'
					required
				>
					<div className={s.optList}>
						{options.map((o, i) => (
							<div
								key={o.value}
								className={s.optRow}
							>
								<input
									className={m.formInput}
									value={o.label}
									maxLength={200}
									placeholder={`Lựa chọn ${i + 1}`}
									// Ô vừa bấm "+ Thêm lựa chọn" nhận con trỏ ngay
									autoFocus={i === options.length - 1 && !o.label}
									onChange={(e) => setOption(i, e.target.value)}
								/>
								<button
									type='button'
									className={s.iconBtn}
									title='Xóa lựa chọn'
									onClick={() => set({ options: options.filter((_, j) => j !== i) })}
								>
									<XSvg className='icon-glyph' aria-hidden='true' />
								</button>
							</div>
						))}
						<Button
							variant='secondary'
							size='sm'
							onClick={addOption}
							disabled={options.length >= 100}
						>
							+ Thêm lựa chọn
						</Button>
					</div>
				</FormField>
			)}

			<div className={m.formRow}>
				{f.type !== 'date' && f.type !== 'multiselect' && (
					<FormField
						htmlFor='cf-ph'
						label={
							f.type === 'checkbox'
								? 'Nội dung cạnh ô đánh dấu'
								: f.type === 'select'
									? 'Dòng chưa chọn'
									: 'Gợi ý trong ô nhập'
						}
					>
						<input
							id='cf-ph'
							className={m.formInput}
							value={f.placeholder ?? ''}
							maxLength={200}
							placeholder={f.type === 'checkbox' ? 'vd: Tôi cam kết thông tin trên là đúng sự thật' : ''}
							onChange={(e) => set({ placeholder: e.target.value })}
						/>
					</FormField>
				)}
				<FormField
					htmlFor='cf-hint'
					label='Ghi chú dưới ô nhập'
				>
					<input
						id='cf-hint'
						className={m.formInput}
						value={f.hint ?? ''}
						maxLength={500}
						onChange={(e) => set({ hint: e.target.value })}
					/>
				</FormField>
			</div>

			{hasRules(f.type, hasOptions ? options : null) && f.type !== 'select' && (
				<FormField label='Ràng buộc giá trị'>
					<RulesEditor
						type={f.type}
						rules={f.rules ?? {}}
						onChange={(rules) => set({ rules })}
					/>
				</FormField>
			)}

			<FormField label='Xem trước'>
				<div className={s.fieldStage}>
					<div>
						{preview.custom.length ? (
							<CustomFields
								cfg={preview}
								value={sample}
								onChange={setSample}
								title={null}
							/>
						) : (
							<span className={s.muted}>Nhập tên trường để xem trước.</span>
						)}
					</div>
				</div>
			</FormField>
		</Modal>
	);
}
