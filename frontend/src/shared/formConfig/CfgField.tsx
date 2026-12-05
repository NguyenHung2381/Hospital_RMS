import {
	cloneElement,
	isValidElement,
	useId,
	type CSSProperties,
	type ReactElement,
	type ReactNode,
} from 'react';
import { isFieldControl, type FieldControlProps } from '../components/Input/fieldControl';
import { FormField } from '../components/Input/FormField';
import { cx } from '../utils/cx';
import type { FormConfig } from './useFormConfig';
import { withChoices } from './withChoices';

type NativeInputProps = {
	placeholder?: string;
	maxLength?: number;
	minLength?: number;
	min?: number | string;
	max?: number | string;
	className?: string;
	'aria-invalid'?: boolean;
};

/**
 * Class CSS của trang tự vẽ form (cổng công khai, cổng nhân viên...) — truyền vào
 * thì CfgField / CustomFields vẽ theo bộ class này thay cho FormField của modal.
 */
export interface FieldClasses {
	group?: string;
	label?: string;
	required?: string;
	hint?: string;
	error?: string;
	/** Thêm vào ô nhập khi có lỗi */
	inputError?: string;
	/** Kiểu <label>Nhãn<input/></label> (form cổng nhân viên) — `group` gắn lên chính label */
	labelWraps?: boolean;
}

const NATIVE_CONTROLS = new Set(['input', 'select', 'textarea']);

/** Con là đúng một ô nhập (thẻ gốc hoặc component đã markFieldControl) thì gắn aria-* cho nó. */
function wireControl(
	children: ReactNode,
	opts: { describedBy: (string | undefined)[]; invalid: boolean; required?: boolean },
): ReactNode {
	if (!isValidElement(children)) return children;
	const type = children.type;
	if (!(typeof type === 'string' ? NATIVE_CONTROLS.has(type) : isFieldControl(type))) return children;
	const el = children as ReactElement<FieldControlProps & { required?: boolean }>;
	const describedBy = [el.props['aria-describedby'], ...opts.describedBy].filter(Boolean).join(' ');
	const patch: FieldControlProps = {};
	if (describedBy) patch['aria-describedby'] = describedBy;
	if (opts.invalid && el.props['aria-invalid'] === undefined) patch['aria-invalid'] = true;
	if (opts.required && !el.props.required && el.props['aria-required'] === undefined) {
		patch['aria-required'] = true;
	}
	return cloneElement(el, patch);
}

/** Khung "nhãn + ô nhập + ghi chú + lỗi" — FormField chuẩn, hoặc theo `classes` của trang. */
export function FieldShell({
	classes,
	label,
	required,
	hint: hintProp,
	help,
	status,
	error,
	htmlFor,
	className,
	style,
	children,
}: {
	classes?: FieldClasses;
	label: ReactNode;
	required?: boolean;
	hint?: ReactNode;
	/** Hướng dẫn trong icon "?" cạnh nhãn (FormField `help`). Trang tự vẽ form (`classes`)
	 *  không có icon — khi đó hiện như ghi chú thường nếu không có `hint`. */
	help?: ReactNode;
	/** Trạng thái riêng của ô (form tự lưu) — xem FormField. */
	status?: ReactNode;
	error?: ReactNode;
	htmlFor?: string;
	className?: string;
	style?: CSSProperties;
	children: ReactNode;
}) {
	const uid = useId();
	if (!classes)
		return (
			<FormField
				htmlFor={htmlFor}
				label={label}
				required={required}
				error={error}
				hint={hintProp}
				help={help}
				status={status}
				className={className}
				style={style}
			>
				{children}
			</FormField>
		);
	// Trang tự vẽ form: nối ghi chú / dòng lỗi với ô nhập bằng aria-describedby, lỗi thì aria-invalid
	const hint = hintProp ?? help;
	const hintId = `${uid}-hint`;
	const errorId = `${uid}-error`;
	const control = wireControl(children, {
		describedBy: [hint ? hintId : undefined, error ? errorId : undefined],
		invalid: !!error,
		required,
	});
	const statusLine = status !== undefined && (
		<span
			className={classes.hint}
			aria-live='polite'
		>
			{status}
		</span>
	);
	// Nhãn bọc ô nhập ⇒ không cần htmlFor (id lạ còn làm mất liên kết với ô bên trong)
	if (classes.labelWraps)
		return (
			<label
				className={cx(classes.group, className)}
				style={style}
			>
				<span className={classes.label}>
					{label}
					{required && <span className={classes.required}> *</span>}
				</span>
				{control}
				{hint && (
					<span
						id={hintId}
						className={classes.hint}
					>
						{hint}
					</span>
				)}
				{statusLine}
				{error && (
					<span
						id={errorId}
						className={classes.error}
						role='alert'
					>
						{error}
					</span>
				)}
			</label>
		);
	return (
		<div
			className={cx(classes.group, className)}
			style={style}
		>
			<label
				className={classes.label}
				htmlFor={htmlFor}
			>
				{label}
				{required && <span className={classes.required}> *</span>}
			</label>
			{control}
			{hint && (
				<span
					id={hintId}
					className={classes.hint}
				>
					{hint}
				</span>
			)}
			{statusLine}
			{error && (
				<span
					id={errorId}
					className={classes.error}
					role='alert'
				>
					{error}
				</span>
			)}
		</div>
	);
}

/**
 * FormField theo Cấu hình form: ẩn nếu admin tắt, thay nhãn / bắt buộc, tiêm
 * placeholder + giới hạn độ dài / min-max vào ô nhập gốc (input, textarea).
 * Chưa tải xong cấu hình thì hiện đúng như props truyền vào (mặc định trong code).
 */
export function CfgField({
	cfg,
	name,
	label,
	required,
	forceRequired,
	hint,
	help,
	status,
	error,
	htmlFor,
	className,
	style,
	classes,
	children,
}: {
	cfg: FormConfig;
	name: string;
	label: ReactNode;
	required?: boolean;
	/** Bắt buộc theo nghiệp vụ lúc này (vd ngày sinh khi đã nhập CCCD) — luôn hiện dấu * */
	forceRequired?: boolean;
	/** Ghi chú mặc định — admin đặt ghi chú thì thay */
	hint?: ReactNode;
	/** Hướng dẫn mặc định trong icon "?" cạnh nhãn — admin đặt ghi chú cho ô thì ghi chú đó vào icon. */
	help?: ReactNode;
	/** Trạng thái riêng của ô (form tự lưu: "Đang lưu…" / "Đã lưu") — xem FormField. */
	status?: ReactNode;
	error?: ReactNode;
	htmlFor?: string;
	className?: string;
	style?: CSSProperties;
	classes?: FieldClasses;
	children: ReactNode;
}) {
	const f = cfg.field(name);
	if (f && !f.visible) return null;

	let input = children;
	if (isValidElement(children) && typeof children.type === 'string') {
		const el = children as ReactElement<NativeInputProps>;
		const extra: NativeInputProps = {};
		if (error && classes?.inputError) {
			extra.className = cx(el.props.className, classes.inputError);
			extra['aria-invalid'] = true;
		}
		if (f) {
			if (f.placeholder) extra.placeholder = f.placeholder;
			const r = f.rules;
			if (!f.choices && r.maxLength) extra.maxLength = Math.min(r.maxLength, el.props.maxLength ?? Infinity);
			if (r.minLength) extra.minLength = r.minLength;
			if (f.type === 'number') {
				if (r.min !== undefined) extra.min = r.min;
				if (r.max !== undefined) extra.max = r.max;
			}
		}
		// Admin đổi ô chữ thành danh sách chọn ⇒ thay bằng <select> cùng value/onChange
		input = withChoices(f, cloneElement(el, extra));
	}

	return (
		<FieldShell
			classes={classes}
			htmlFor={htmlFor ?? name}
			label={f?.labelSet ? f.label : label}
			required={(f ? f.required : required) || forceRequired}
			hint={help !== undefined ? hint : f?.hint || hint}
			help={help !== undefined ? f?.hint || help : undefined}
			status={status}
			error={error}
			className={className}
			style={style}
		>
			{input}
		</FieldShell>
	);
}

/** Bọc khối không phải FormField (nhóm nút chọn, card...) — ẩn khi admin tắt trường. */
export function CfgVisible({ cfg, name, children }: { cfg: FormConfig; name: string; children: ReactNode }) {
	return cfg.visible(name) ? <>{children}</> : null;
}
