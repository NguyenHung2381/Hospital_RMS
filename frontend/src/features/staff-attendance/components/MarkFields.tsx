import { TimePicker } from '@/shared/components';
import { FormField } from '@/shared/components/Input/FormField';
import type { MarkErrors, ShiftMarks } from '../api/shiftApi';

/** 4 ô khung giờ dấu 1 / dấu 2 — dùng chung cho form ca học và form ca trực (đặt trong lưới 2 cột) */
export function MarkFields({
	value,
	errors,
	onChange,
	outFromHelp,
	outToHelp,
}: {
	value: ShiftMarks;
	errors: MarkErrors;
	onChange: (k: keyof ShiftMarks, v: string) => void;
	outFromHelp?: string;
	outToHelp?: string;
}) {
	return (
		<>
			<FormField label='Dấu 1 (vào) từ' required error={errors.mark1}>
				<TimePicker value={value.in_from} onChange={(v) => onChange('in_from', v)} />
			</FormField>
			<FormField label='Dấu 1 (vào) đến' required help='Chấm dấu 1 sau giờ này là đi muộn.'>
				<TimePicker value={value.in_to} onChange={(v) => onChange('in_to', v)} />
			</FormField>
			<FormField label='Dấu 2 (ra) từ' required error={errors.mark2} help={outFromHelp}>
				<TimePicker value={value.out_from} onChange={(v) => onChange('out_from', v)} />
			</FormField>
			<FormField label='Dấu 2 (ra) đến' required help={outToHelp}>
				<TimePicker value={value.out_to} onChange={(v) => onChange('out_to', v)} />
			</FormField>
		</>
	);
}
