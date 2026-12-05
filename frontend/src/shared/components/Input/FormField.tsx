import {
	cloneElement,
	isValidElement,
	useId,
	type CSSProperties,
	type ReactElement,
	type ReactNode,
} from 'react';
import { cx } from '../../utils/cx';
import { HelpTip } from '../HelpTip';
import m from '../Modal/Modal.module.css';
import { isFieldControl, type FieldControlProps } from './fieldControl';

/** Thẻ gốc nhận nhãn được — các thẻ khác (div bọc, label checkbox…) để nguyên. */
const NATIVE_CONTROLS = new Set(['input', 'select', 'textarea']);

type ControlElement = ReactElement<FieldControlProps & { required?: boolean }>;

/** Con là đúng 1 ô nhập gắn được thuộc tính: thẻ input/select/textarea hoặc component đã `markFieldControl`. */
function asControl(children: ReactNode): ControlElement | null {
	if (!isValidElement(children)) return null;
	const { type } = children;
	if (typeof type === 'string' ? NATIVE_CONTROLS.has(type) : isFieldControl(type)) {
		return children as ControlElement;
	}
	return null;
}

/**
 * Nhóm "nhãn + ô nhập + lỗi" chuẩn trong form (style ở Modal.module.css).
 *
 * Tự gắn nhãn: khi con là MỘT ô nhập (`<input>`, `<select>`, `<textarea>`, hoặc
 * DatePicker / TimePicker / SearchableSelect / MultiSelect / PasswordInput), FormField
 * tự tạo `id` (nếu con chưa có), nối `<label htmlFor>` và gắn `aria-invalid`,
 * `aria-describedby` (trỏ tới dòng lỗi), `aria-required`. Nơi gọi không cần truyền gì thêm:
 *
 *   <FormField label='Họ tên' required error={errors.name}>
 *     <input className={m.formInput} value={name} onChange={…} />
 *   </FormField>
 *
 * Con là fragment / nhiều phần tử / div bọc thì giữ hành vi cũ — khi đó truyền `htmlFor`
 * và đặt `id` tương ứng cho ô nhập. `htmlFor` truyền vào luôn được ưu tiên.
 */
export function FormField({
	label,
	required,
	error,
	hint,
	help,
	status,
	htmlFor,
	className,
	style,
	children,
}: {
	label: ReactNode;
	required?: boolean;
	error?: ReactNode;
	/** Ghi chú nhỏ dưới ô nhập (trước dòng lỗi) — được nối vào aria-describedby của ô. */
	hint?: ReactNode;
	/** Hướng dẫn dài / ít khi cần: icon "?" cạnh nhãn, đọc khi rê chuột / chạm — dùng thay `hint`
	 *  để form gọn (vẫn nối vào aria-describedby của ô qua nội dung ẩn của icon). */
	help?: ReactNode;
	/** Trạng thái riêng của ô (vd "Đang lưu…" / "Đã lưu" của form tự lưu). Truyền khác undefined
	 *  (kể cả null) thì luôn có vùng aria-live để trình đọc màn hình báo khi trạng thái đổi. */
	status?: ReactNode;
	htmlFor?: string;
	className?: string;
	style?: CSSProperties;
	children: ReactNode;
}) {
	const autoId = useId();
	const errorId = `${autoId}-error`;
	const hintId = `${autoId}-hint`;
	const hasError = !!error;
	const control = asControl(children);

	let content = children;
	let labelFor = htmlFor;
	if (control) {
		const props = control.props;
		const controlId = props.id ?? (htmlFor ? undefined : autoId);
		labelFor = htmlFor ?? controlId;
		const describedBy = [props['aria-describedby'], hint ? hintId : undefined, hasError ? errorId : undefined]
			.filter(Boolean)
			.join(' ');
		const patch: FieldControlProps = {};
		if (controlId && !props.id) patch.id = controlId;
		if (describedBy) patch['aria-describedby'] = describedBy;
		if (hasError && props['aria-invalid'] === undefined) patch['aria-invalid'] = true;
		if (required && !props.required && props['aria-required'] === undefined) {
			patch['aria-required'] = true;
		}
		content = cloneElement(control, patch);
	}

	return (
		<div
			className={cx(m.formGroup, className)}
			style={style}
		>
			{help ? (
				<span className={m.formLabelRow}>
					<label
						className={m.formLabel}
						htmlFor={labelFor}
					>
						{label}
						{required && <span className={m.required}> *</span>}
					</label>
					<HelpTip>{help}</HelpTip>
				</span>
			) : (
				<label
					className={m.formLabel}
					htmlFor={labelFor}
				>
					{label}
					{required && <span className={m.required}> *</span>}
				</label>
			)}
			{content}
			{hint && (
				<div
					id={hintId}
					className={m.formHint}
				>
					{hint}
				</div>
			)}
			{status !== undefined && (
				<div
					className={m.formHint}
					aria-live='polite'
				>
					{status}
				</div>
			)}
			{hasError && (
				<div
					id={errorId}
					className={m.fieldError}
					role='alert'
				>
					{error}
				</div>
			)}
		</div>
	);
}
