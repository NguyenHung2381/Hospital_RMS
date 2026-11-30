import { forwardRef, type HTMLAttributes, type ReactNode, type Ref } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Tooltip } from 'antd';
import { MoreVSvg } from '@/assets/icons';
import { ActionMenu, type ActionMenuItem } from '@/shared/components/ActionMenu';
import { useMediaQuery } from '@/shared/hooks/useMediaQuery';
import { maxWidth } from '@/shared/utils/breakpoints';
import { cx } from '@/shared/utils/cx';
import styles from './TableTools.module.css';

/** Dưới mốc này không có rê chuột → nhãn hiện thành chữ cạnh icon, bỏ tooltip. */
const PHONE = maxWidth('sm');

export interface ToolButtonProps {
	/** Nhãn ngắn, BẮT BUỘC (1–4 từ: "Nhập Excel", "Đồng bộ máy chấm công"). Thành dòng đầu
	 *  tooltip, aria-label, chữ hiện trên điện thoại và tên mục khi bị gom vào menu "…". */
	label: string;
	/** Giải thích thêm, hiện dòng nhỏ dưới nhãn trong tooltip (không bắt buộc). */
	hint?: ReactNode;
	icon: ReactNode;
	onClick?: () => void;
	/** Đường dẫn nội bộ → render <Link>. */
	to?: string;
	disabled?: boolean;
	/** Đang chạy: icon thành vòng quay, nút không bấm được. */
	loading?: boolean;
	danger?: boolean;
	/** Nút bật/tắt (aria-pressed), vd Dạng bảng / Dạng thẻ. */
	pressed?: boolean;
	/** Chấm nhỏ báo có việc cần làm (vd còn hồ sơ chờ xếp lịch). */
	dot?: boolean;
	className?: string;
}

/**
 * Nút công cụ chỉ có icon cho thanh đầu bảng / đầu trang — thay nút chữ phụ (Nhập,
 * Xuất, Đồng bộ, Làm mới…) để thanh gọn. Luôn có nhãn: tooltip (rê chuột + focus bàn
 * phím), aria-label, và chữ hiện rõ trên điện thoại. `disabled` dùng aria-disabled để
 * nút vẫn rê/focus được → vẫn đọc được vì sao không bấm được.
 */
export function ToolButton(props: ToolButtonProps) {
	const phone = useMediaQuery(PHONE);
	// hint chỉ dùng ở Tooltip, không chuyển xuống nút (tránh lọt vào DOM)
	const { hint, ...base } = props;
	const btn = <ToolButtonBase {...base} />;
	if (phone) return btn;
	const { label } = props;
	return (
		<Tooltip
			title={
				hint ? (
					<>
						<span className={styles.tipTitle}>{label}</span>
						<span className={styles.tipHint}>{hint}</span>
					</>
				) : (
					label
				)
			}
			trigger={['hover', 'focus']}
			mouseEnterDelay={0.25}
		>
			{btn}
		</Tooltip>
	);
}

/* Tooltip của antd gắn thêm onMouseEnter/onFocus… và cần ref tới phần tử thật. */
type BaseProps = Omit<ToolButtonProps, 'hint'> & Omit<HTMLAttributes<HTMLElement>, keyof ToolButtonProps>;

const ToolButtonBase = forwardRef<HTMLElement, BaseProps>(function ToolButtonBase(
	{
		label,
		icon,
		onClick,
		to,
		disabled,
		loading,
		danger,
		pressed,
		dot,
		className,
		...rest
	},
	ref,
) {
	const off = disabled || loading;
	const cls = cx(styles.tool, danger && styles.toolDanger, className);
	const content = (
		<>
			{loading ? (
				<span
					className={styles.spinner}
					aria-hidden='true'
				/>
			) : (
				icon
			)}
			{dot && !loading && (
				<span
					className={styles.dot}
					aria-hidden='true'
				/>
			)}
			<span
				className={styles.iconOnlyLabel}
				aria-hidden='true'
			>
				{label}
			</span>
		</>
	);
	if (to && !off)
		return (
			<Link
				{...rest}
				ref={ref as Ref<HTMLAnchorElement>}
				to={to}
				className={cls}
				aria-label={label}
			>
				{content}
			</Link>
		);
	return (
		<button
			{...rest}
			ref={ref as Ref<HTMLButtonElement>}
			type='button'
			className={cls}
			aria-label={label}
			aria-disabled={off || undefined}
			aria-busy={loading || undefined}
			aria-pressed={pressed}
			onClick={off ? undefined : onClick}
		>
			{content}
		</button>
	);
});

export interface ToolItem extends Omit<ToolButtonProps, 'className' | 'pressed'> {
	key: string;
	/** Thao tác ít dùng → luôn nằm trong menu "…". */
	menu?: boolean;
}

/**
 * Thanh công cụ đầu bảng: các nút icon (`items`), thừa thì gom vào menu "…", rồi tới
 * nút chính (`primary`, giữ chữ — quy ước "nút chính đứng cuối").
 *
 *   <TableTools
 *     items={[
 *       canImport && { key: 'import', label: 'Nhập Excel', icon: <UploadSvg />, onClick: … },
 *       { key: 'export', label: 'Xuất Excel', icon: <DownloadSvg />, onClick: … },
 *       { key: 'proposals', label: 'Tờ trình theo khoa', icon: <FileTextSvg />, menu: true, … },
 *     ]}
 *     primary={<Button icon={<PlusSvg />}>Thêm</Button>}
 *   />
 *
 * Mục `false | null | undefined` bị bỏ qua (tiện viết điều kiện quyền).
 */
export function TableTools({
	items,
	max = 3,
	primary,
	menuLabel = 'Thao tác khác',
	children,
	className,
}: {
	items: (ToolItem | false | null | undefined | 0 | '')[];
	/** Số nút icon tối đa hiện thẳng (không tính nút "…"). */
	max?: number;
	/** Nút chính (có chữ) đặt cuối. */
	primary?: ReactNode;
	menuLabel?: string;
	/** Phần tử tự do đặt trước các nút icon (vd nút bật/tắt dạng xem). */
	children?: ReactNode;
	className?: string;
}) {
	const list = items.filter(Boolean) as ToolItem[];
	let inline = list.filter((it) => !it.menu);
	let overflow = list.filter((it) => it.menu);
	if (inline.length > max) {
		overflow = [...inline.slice(max), ...overflow];
		inline = inline.slice(0, max);
	}
	// Một mục lẻ không đáng một menu riêng — đưa ra ngoài (trừ mục đánh dấu menu)
	if (overflow.length === 1 && !overflow[0].menu) {
		inline = [...inline, overflow[0]];
		overflow = [];
	}
	return (
		<div
			className={cx(styles.tools, className)}
			data-table-tools=''
		>
			{children}
			{inline.map(({ key, label, hint, icon, onClick, to, disabled, loading, danger, dot }) => (
				<ToolButton
					key={key}
					{...{ label, hint, icon, onClick, to, disabled, loading, danger, dot }}
				/>
			))}
			{overflow.length > 0 && (
				<ToolMenu
					items={overflow}
					label={menuLabel}
				/>
			)}
			{primary}
		</div>
	);
}

/** Nút "…" mở menu (icon + chữ từng mục). Dùng riêng khi bảng tự dựng danh sách mục. */
export function ToolMenu({ items, label = 'Thao tác khác' }: { items: ToolItem[]; label?: string }) {
	const navigate = useNavigate();
	const byKey = new Map(items.map((it) => [it.key, it]));
	const menuItems: ActionMenuItem[] = items.map((it) => ({
		key: it.key,
		label: it.label,
		icon: it.loading ? (
			<span
				className={styles.spinner}
				aria-hidden='true'
			/>
		) : (
			it.icon
		),
		danger: it.danger,
		disabled: it.disabled || it.loading,
	}));
	return (
		<ActionMenu
			items={menuItems}
			label={label}
			onSelect={(key) => {
				const it = byKey.get(key);
				if (!it || it.disabled || it.loading) return;
				if (it.to) navigate(it.to);
				else it.onClick?.();
			}}
		>
			<button
				type='button'
				className={styles.tool}
				aria-label={label}
				title={label}
			>
				<MoreVSvg />
				{items.some((it) => it.dot) && (
					<span
						className={styles.dot}
						aria-hidden='true'
					/>
				)}
				<span
					className={styles.iconOnlyLabel}
					aria-hidden='true'
				>
					Thêm
				</span>
			</button>
		</ActionMenu>
	);
}
