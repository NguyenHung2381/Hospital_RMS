import { useState } from 'react';
import { ClockSvg } from '@/assets/icons';
import { Badge, Modal, ModalActions, TimePicker, ToggleField, type BadgeTone } from '@/shared/components';
import { FormField } from '@/shared/components/Input/FormField';
import m from '@/shared/components/Modal/Modal.module.css';
import { cx } from '@/shared/utils/cx';
import { SHIFT_COLORS, type ShiftInput, type WorkShift } from '../api/shiftApi';
import styles from '../pages/Shifts.module.css';
import { useFormDirty } from '@/shared/hooks/useFormDirty';

const EMPTY: ShiftInput = {
	name: '',
	code: '',
	color: 'blue',
	start_time: '07:00',
	end_time: '17:00',
	checkin_before_min: 30,
	checkout_after_min: 120,
	grace_min: 5,
	is_active: true,
};

// Mẫu nhanh cho các kiểu ca hay gặp ở bệnh viện
const PRESETS: { label: string; v: Partial<ShiftInput> }[] = [
	{ label: 'Hành chính', v: { name: 'Hành chính', code: 'HC', start_time: '07:00', end_time: '17:00', color: 'blue' } },
	{ label: 'Ca sáng', v: { name: 'Ca sáng', code: 'S', start_time: '06:00', end_time: '14:00', color: 'green' } },
	{ label: 'Ca chiều', v: { name: 'Ca chiều', code: 'C', start_time: '14:00', end_time: '22:00', color: 'amber' } },
	{ label: 'Ca đêm', v: { name: 'Ca đêm', code: 'Đ', start_time: '22:00', end_time: '06:00', color: 'purple' } },
	{ label: 'Trực 24h', v: { name: 'Trực 24 giờ', code: 'T24', start_time: '07:00', end_time: '07:00', color: 'red' } },
];

export function ShiftFormModal({
	shift,
	onClose,
	onSave,
}: {
	/** null = thêm mới */
	shift: WorkShift | null;
	onClose: () => void;
	onSave: (data: ShiftInput) => Promise<void>;
}) {
	const [f, setF] = useState<ShiftInput>(shift ? { ...shift } : EMPTY);
	// Esc / bấm nền / X / Hủy hỏi lại khi form đã sửa (Modal `dirty`)
	const dirty = useFormDirty(f);
	const [error, setError] = useState('');
	// Lỗi theo ô — báo cùng lúc mọi ô thiếu (trước đây chỉ báo ô đầu tiên)
	const [errs, setErrs] = useState<Partial<Record<'name' | 'code' | 'start_time' | 'end_time' | 'minutes', string>>>({});
	const [saving, setSaving] = useState(false);
	const set = <K extends keyof ShiftInput>(k: K, v: ShiftInput[K]) => {
		setF((x) => ({ ...x, [k]: v }));
		const key = k.endsWith('_min') ? 'minutes' : k;
		setErrs((e) => (e[key as keyof typeof e] ? { ...e, [key]: '' } : e));
	};
	const num = (k: 'checkin_before_min' | 'checkout_after_min' | 'grace_min') => ({
		type: 'number',
		min: 0,
		max: k === 'grace_min' ? 240 : 720,
		className: m.formInput,
		value: Number.isNaN(f[k]) ? '' : f[k],
		onChange: (e: React.ChangeEvent<HTMLInputElement>) => set(k, e.target.value === '' ? NaN : Number(e.target.value)),
	});

	const submit = async () => {
		const e: typeof errs = {};
		if (!f.name.trim()) e.name = 'Vui lòng nhập tên ca';
		if (!f.code.trim()) e.code = 'Vui lòng nhập ký hiệu ca';
		if (!f.start_time) e.start_time = 'Vui lòng nhập giờ vào';
		if (!f.end_time) e.end_time = 'Vui lòng nhập giờ ra';
		if ([f.checkin_before_min, f.checkout_after_min, f.grace_min].some((n) => !Number.isInteger(n) || n < 0))
			e.minutes = 'Số phút phải là số nguyên không âm';
		setErrs(e);
		if (Object.keys(e).length) return setError(e.minutes ?? '');
		setError('');
		setSaving(true);
		try {
			await onSave({ ...f, name: f.name.trim(), code: f.code.trim() });
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Lưu thất bại');
		} finally {
			setSaving(false);
		}
	};

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			icon={<ClockSvg />}
			title={shift ? 'Sửa ca' : 'Thêm ca'}
			subtitle={shift ? `${shift.code} — ${shift.name}` : undefined}
			size='lg'
			bodyClassName={m.stack}
			footer={<ModalActions onCancel={onClose} onConfirm={submit} loading={saving} confirmLabel={shift ? 'Lưu thay đổi' : 'Thêm ca'} />}
		>
			{!shift && (
				<FormField label='Mẫu nhanh'>
					<div className={styles.chips} role='group' aria-label='Mẫu nhanh'>
						{PRESETS.map((p) => (
							<button key={p.label} type='button' className={styles.pick} onClick={() => setF((x) => ({ ...x, ...p.v }))}>
								{p.label}
							</button>
						))}
					</div>
				</FormField>
			)}

			<div className={styles.formGrid}>
				<FormField label='Tên ca' required error={errs.name}>
					<input className={m.formInput} value={f.name} maxLength={100} onChange={(e) => set('name', e.target.value)} placeholder='VD: Ca sáng' />
				</FormField>
				<FormField label='Ký hiệu' required error={errs.code}>
					<input className={m.formInput} value={f.code} maxLength={10} onChange={(e) => set('code', e.target.value)} placeholder='VD: S' />
				</FormField>
				<FormField label='Giờ vào' required error={errs.start_time}>
					<TimePicker value={f.start_time} onChange={(v) => set('start_time', v)} />
				</FormField>
				<FormField
					label='Giờ ra'
					required
					error={errs.end_time}
				>
					<TimePicker value={f.end_time} onChange={(v) => set('end_time', v)} />
				</FormField>
				<FormField label='Được điểm danh vào sớm (phút)'>
					<input {...num('checkin_before_min')} />
				</FormField>
				<FormField label='Được điểm danh ra muộn (phút)'>
					<input {...num('checkout_after_min')} />
				</FormField>
				<FormField label='Du di đi muộn / về sớm (phút)'>
					<input {...num('grace_min')} />
				</FormField>
				<FormField label='Màu'>
					<div className={styles.colors} role='group' aria-label='Màu của ca'>
						{SHIFT_COLORS.map((c) => (
							<button
								key={c}
								type='button'
								className={cx(styles.colorBtn, f.color === c && styles.colorOn)}
								onClick={() => set('color', c)}
								aria-label={`Màu ${c}`}
								aria-pressed={f.color === c}
							>
								<Badge tone={c as BadgeTone}>{f.code || 'Ca'}</Badge>
							</button>
						))}
					</div>
				</FormField>
			</div>

			{shift && (
				<ToggleField
					label='Ngừng dùng'
					help='Ca không còn hiệu lực trong mẫu tuần, máy chấm công không ghi vào ca này nữa; lịch sử điểm danh giữ nguyên.'
					checked={!f.is_active}
					onChange={(next) => set('is_active', !next)}
				/>
			)}

			{error && <div className={m.fieldError}>{error}</div>}
		</Modal>
	);
}
