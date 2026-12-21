import { useState } from 'react';
import { ClockSvg } from '@/assets/icons';
import { Badge, Modal, ModalActions, ToggleField, type BadgeTone } from '@/shared/components';
import { FormField } from '@/shared/components/Input/FormField';
import m from '@/shared/components/Modal/Modal.module.css';
import { cx } from '@/shared/utils/cx';
import { MARK_MAX_MIN, SHIFT_COLORS, marksToShift, shiftMarks, type ShiftInput, type ShiftMarks, type WorkShift } from '../api/shiftApi';
import { MarkFields } from './MarkFields';
import styles from '../pages/Shifts.module.css';
import { useFormDirty } from '@/shared/hooks/useFormDirty';

const EMPTY: ShiftInput = {
	name: '',
	code: '',
	color: 'blue',
	// Dấu 1 06:00–08:00, dấu 2 15:00–18:00
	start_time: '08:00',
	end_time: '15:00',
	checkin_before_min: 120,
	checkout_after_min: 180,
	grace_min: 0,
	is_active: true,
};

// Mẫu nhanh cho các kiểu ca hay gặp ở bệnh viện
const AROUND = { checkin_before_min: 30, checkout_after_min: 120 };
const PRESETS: { label: string; v: Partial<ShiftInput> }[] = [
	{ label: 'Hành chính', v: { name: 'Hành chính', code: 'HC', color: 'blue', start_time: '08:00', end_time: '15:00', checkin_before_min: 120, checkout_after_min: 180 } },
	{ label: 'Ca sáng', v: { name: 'Ca sáng', code: 'S', start_time: '06:00', end_time: '14:00', color: 'green', ...AROUND } },
	{ label: 'Ca chiều', v: { name: 'Ca chiều', code: 'C', start_time: '14:00', end_time: '22:00', color: 'amber', ...AROUND } },
	{ label: 'Ca đêm', v: { name: 'Ca đêm', code: 'Đ', start_time: '22:00', end_time: '06:00', color: 'purple', ...AROUND } },
	{ label: 'Trực 24h', v: { name: 'Trực 24 giờ', code: 'T24', start_time: '07:00', end_time: '07:00', color: 'red', ...AROUND } },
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
	// Khung giờ 2 lần chấm — đổi về giờ vào / ra + số phút khi lưu
	const [w, setW] = useState<ShiftMarks>(() => shiftMarks(shift ?? EMPTY));
	// Esc / bấm nền / X / Hủy hỏi lại khi form đã sửa (Modal `dirty`)
	const dirty = useFormDirty({ ...f, ...w });
	const [error, setError] = useState('');
	// Lỗi theo ô — báo cùng lúc mọi ô thiếu (trước đây chỉ báo ô đầu tiên)
	const [errs, setErrs] = useState<Partial<Record<'name' | 'code' | 'mark1' | 'mark2' | 'minutes', string>>>({});
	const [saving, setSaving] = useState(false);
	const set = <K extends keyof ShiftInput>(k: K, v: ShiftInput[K]) => {
		setF((x) => ({ ...x, [k]: v }));
		const key = k === 'grace_min' ? 'minutes' : k;
		setErrs((e) => (e[key as keyof typeof e] ? { ...e, [key]: '' } : e));
	};
	const setMark = (k: keyof ShiftMarks, v: string) => {
		setW((x) => ({ ...x, [k]: v }));
		setErrs((e) => ({ ...e, [k.startsWith('in') ? 'mark1' : 'mark2']: '' }));
	};

	const submit = async () => {
		const e: typeof errs = {};
		if (!f.name.trim()) e.name = 'Vui lòng nhập tên ca';
		if (!f.code.trim()) e.code = 'Vui lòng nhập ký hiệu ca';
		const times = marksToShift(w);
		if (!w.in_from || !w.in_to) e.mark1 = 'Vui lòng nhập đủ khung giờ dấu 1';
		else if (times.checkin_before_min > MARK_MAX_MIN) e.mark1 = 'Giờ kết thúc dấu 1 phải sau giờ bắt đầu';
		if (!w.out_from || !w.out_to) e.mark2 = 'Vui lòng nhập đủ khung giờ dấu 2';
		else if (times.checkout_after_min > MARK_MAX_MIN) e.mark2 = 'Giờ kết thúc dấu 2 phải sau giờ bắt đầu';
		if (!Number.isInteger(f.grace_min) || f.grace_min < 0) e.minutes = 'Số phút phải là số nguyên không âm';
		setErrs(e);
		if (Object.keys(e).length) return setError(e.minutes ?? '');
		setError('');
		setSaving(true);
		try {
			await onSave({ ...f, ...times, name: f.name.trim(), code: f.code.trim() });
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
							<button key={p.label} type='button' className={styles.pick} onClick={() => {
									setF((x) => ({ ...x, ...p.v }));
									setW(shiftMarks({ ...EMPTY, ...p.v }));
								}}>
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
				<MarkFields value={w} errors={errs} onChange={setMark} outFromHelp='Chấm dấu 2 trước giờ này là về sớm.' />
				<FormField label='Du di đi muộn / về sớm (phút)'>
					<input
						type='number'
						min={0}
						max={240}
						className={m.formInput}
						value={Number.isNaN(f.grace_min) ? '' : f.grace_min}
						onChange={(e) => set('grace_min', e.target.value === '' ? NaN : Number(e.target.value))}
					/>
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
