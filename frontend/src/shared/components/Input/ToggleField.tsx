import { useId, type ReactNode } from 'react';
import { cx } from '../../utils/cx';
import { HelpTip } from '../HelpTip';
import { Toggle } from './Toggle';
import styles from './Toggle.module.css';

/**
 * Một dòng tùy chọn bật/tắt: nhãn (+ icon "?" hướng dẫn) và công tắc gạt — thay cho
 * `<label><input type='checkbox' /> …</label>` ở các tùy chọn đúng/sai trong form.
 * Bấm vào nhãn cũng gạt công tắc. Ô chọn dòng trong danh sách (chọn nhiều bản ghi)
 * vẫn dùng checkbox, không dùng component này.
 *
 *   <ToggleField label='Bắt buộc nhập' help='Người dùng phải điền mới gửi được.'
 *                checked={required} onChange={setRequired} />
 *
 * layout 'row' (mặc định): nhãn trái – công tắc phải, tràn ngang (thẳng cột trong lưới form).
 * layout 'inline': công tắc trước, nhãn sau, rộng theo nội dung (đặt cạnh nút / dưới ô nhập).
 */
export function ToggleField({
	label,
	help,
	checked,
	onChange,
	disabled,
	layout = 'row',
	className,
	id,
}: {
	label: ReactNode;
	/** Hướng dẫn ngắn hiện trong tooltip của icon "?". */
	help?: ReactNode;
	checked: boolean;
	onChange: (next: boolean) => void;
	disabled?: boolean;
	layout?: 'row' | 'inline';
	className?: string;
	id?: string;
}) {
	const autoId = useId();
	const controlId = id ?? `${autoId}-switch`;
	const labelId = `${autoId}-label`;
	const toggle = (
		<Toggle
			id={controlId}
			on={checked}
			onChange={() => onChange(!checked)}
			disabled={disabled}
			aria-labelledby={labelId}
		/>
	);
	return (
		<div className={cx(layout === 'inline' ? styles.fieldInline : styles.field, disabled && styles.fieldDisabled, className)}>
			{layout === 'inline' && toggle}
			<span className={styles.fieldText}>
				<label
					id={labelId}
					htmlFor={controlId}
					className={styles.fieldLabel}
				>
					{label}
				</label>
				{help && <HelpTip>{help}</HelpTip>}
			</span>
			{layout === 'row' && toggle}
		</div>
	);
}
