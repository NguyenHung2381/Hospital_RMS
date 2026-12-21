import { useState } from 'react';
import { ClockSvg } from '@/assets/icons';
import { Modal, ModalActions } from '@/shared/components';
import { FormField } from '@/shared/components/Input/FormField';
import m from '@/shared/components/Modal/Modal.module.css';
import { useFormDirty } from '@/shared/hooks/useFormDirty';
import { dutyMarkErrors, shiftsCoveringDuty, type DutyRule, type MarkErrors, type ShiftMarks, type WorkShift } from '../api/shiftApi';
import { MarkFields } from './MarkFields';
import styles from '../pages/Shifts.module.css';

/** Ca trực: khung dấu 1 / dấu 2 riêng với các ca học */
export function DutyFormModal({
	rule,
	shifts,
	onClose,
	onSave,
}: {
	rule: DutyRule;
	shifts: WorkShift[];
	onClose: () => void;
	onSave: (data: DutyRule) => Promise<void>;
}) {
	const [f, setF] = useState<DutyRule>(rule);
	const dirty = useFormDirty(f);
	const [errs, setErrs] = useState<MarkErrors & { grace?: string }>({});
	const [error, setError] = useState('');
	const [saving, setSaving] = useState(false);
	const covering = f.out_from ? shiftsCoveringDuty(shifts, f.out_from) : [];
	const setMark = (k: keyof ShiftMarks, v: string) => {
		setF((x) => ({ ...x, [k]: v }));
		setErrs((e) => ({ ...e, [k.startsWith('in') ? 'mark1' : 'mark2']: '' }));
	};

	const submit = async () => {
		const e: typeof errs = dutyMarkErrors(f);
		if (!Number.isInteger(f.grace_min) || f.grace_min < 0 || f.grace_min > 240) e.grace = 'Nhập số phút từ 0 đến 240';
		setErrs(e);
		if (Object.keys(e).length) return;
		setError('');
		setSaving(true);
		try {
			await onSave(f);
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Lưu thất bại');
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
			title='Sửa ca'
			subtitle='TRỰC — Ca trực'
			size='lg'
			bodyClassName={m.stack}
			footer={<ModalActions onCancel={onClose} onConfirm={submit} loading={saving} confirmLabel='Lưu thay đổi' />}
		>
			<div className={styles.formGrid}>
				<MarkFields
					value={f}
					errors={errs}
					onChange={setMark}
					outFromHelp='Dấu 2 trong khung này thì ngày đó là ca trực.'
					outToHelp='00:00 là nửa đêm. Muộn nhất 05:00 sáng hôm sau.'
				/>
				<FormField label='Du di đi muộn (phút)' error={errs.grace}>
					<input
						type='number'
						min={0}
						max={240}
						className={m.formInput}
						value={Number.isNaN(f.grace_min) ? '' : f.grace_min}
						onChange={(e) => {
							const v = e.target.value;
							setF((x) => ({ ...x, grace_min: v === '' ? NaN : Number(v) }));
							setErrs((x) => ({ ...x, grace: '' }));
						}}
					/>
				</FormField>
			</div>
			{covering.length > 0 && (
				<div className={m.formHint}>
					Lưu ý: {covering.map((s) => `${s.name} (${s.start_time}–${s.end_time})`).join(', ')} kéo qua {f.out_from} — ngày học viên
					có mặt ở ca này sẽ không được ghi ca trực.
				</div>
			)}
			<div className={m.formHint}>
				Các ngày trong 7 ngày gần nhất được tính lại theo khung mới sau vài phút. Ngày cũ hơn giữ nguyên, muốn tính lại thì bấm “Ghép
				lại…” ở Máy chấm công → Lượt chấm.
			</div>
			{error && <div className={m.fieldError}>{error}</div>}
		</Modal>
	);
}
