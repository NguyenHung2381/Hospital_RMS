import {
	cloneElement,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
	type KeyboardEvent,
	type MouseEvent,
	type ReactElement,
	type ReactNode,
	type SyntheticEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { CheckSvg } from '@/assets/icons';
import { cx } from '@/shared/utils/cx';
import styles from './ActionMenu.module.css';

export type ActionMenuItem =
	| {
			key: string;
			label: ReactNode;
			icon?: ReactNode;
			danger?: boolean;
			disabled?: boolean;
			type?: undefined;
	  }
	| { type: 'divider'; key?: string };

interface TriggerProps {
	id?: string;
	onClick?: (e: MouseEvent<HTMLElement>) => void;
	onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
}

export interface ActionMenuProps {
	items: ActionMenuItem[];
	onSelect: (key: string, e: SyntheticEvent) => void;
	/** Có giá trị → menu chọn một (mục đang chọn có dấu ✓, role menuitemradio). */
	selectedKey?: string;
	/** Căn mép menu theo mép phải (mặc định) hay mép trái của nút mở. */
	align?: 'end' | 'start';
	/** Tên truy cập của menu. */
	label?: string;
	/** Nút mở menu — một phần tử duy nhất nhận được id / onClick / onKeyDown / aria-*. */
	children: ReactElement<TriggerProps>;
}

const GAP = 4;
const EDGE = 8;
const ITEM_SELECTOR = '[role^="menuitem"]:not([disabled])';

/**
 * Menu thả xuống tự viết, thay Dropdown của antd cho các nút "⋮" / "Thao tác khác".
 *
 * Vì sao không dùng antd Dropdown: menu antd tự căn vị trí bằng JS lúc chạy (rc-trigger,
 * mở ẩn ngoài màn hình rồi mới dời vào chỗ) và CSS do antd sinh lúc chạy — không đi qua
 * bước build hạ cú pháp theo mốc Chrome 88. Trên một số máy (Chromium cũ, màn cảm ứng)
 * menu không hiện / giật / bấm không ăn. Ở đây chỉ dùng DOM cơ bản: portal vào body,
 * position: fixed, tính toạ độ một lần từ getBoundingClientRect của nút mở; CSS là
 * CSS module thường nên được build hạ theo cssTarget như mọi file khác.
 *
 * Bàn phím theo mẫu "menu button" (WAI-ARIA): mở → focus mục đầu, ↑ ↓ Home End di
 * chuyển, Esc đóng và trả focus về nút, Tab đóng. Bấm ra ngoài / cuộn / đổi cỡ cửa sổ
 * thì đóng.
 */
export function ActionMenu({
	items,
	onSelect,
	selectedKey,
	align = 'end',
	label,
	children,
}: ActionMenuProps) {
	const [open, setOpen] = useState(false);
	const [pos, setPos] = useState<{ top: number; left: number; maxHeight?: number } | null>(null);
	const autoId = useId();
	const triggerId = children.props.id ?? `${autoId}-trigger`;
	const menuId = `${autoId}-menu`;
	const menuRef = useRef<HTMLDivElement>(null);
	const selectable = selectedKey !== undefined;

	const trigger = () => document.getElementById(triggerId);
	const menuItems = () =>
		Array.from(menuRef.current?.querySelectorAll<HTMLElement>(ITEM_SELECTOR) ?? []);

	const close = useCallback(
		(restoreFocus = false) => {
			setOpen(false);
			setPos(null);
			if (restoreFocus) document.getElementById(triggerId)?.focus();
		},
		[triggerId],
	);

	// Tính vị trí trước khi vẽ: mở xuống dưới, hết chỗ thì lật lên; tràn mép thì kéo vào.
	useLayoutEffect(() => {
		if (!open) return;
		const btn = trigger();
		const menu = menuRef.current;
		if (!btn || !menu) return;
		const r = btn.getBoundingClientRect();
		const w = menu.offsetWidth;
		const h = menu.offsetHeight;
		const vw = document.documentElement.clientWidth || window.innerWidth;
		const vh = window.innerHeight;
		let left = align === 'end' ? r.right - w : r.left;
		left = Math.max(EDGE, Math.min(left, vw - w - EDGE));
		const below = r.bottom + GAP;
		const spaceBelow = vh - below - EDGE;
		const spaceAbove = r.top - GAP - EDGE;
		if (h <= spaceBelow || spaceBelow >= spaceAbove) {
			setPos({ top: below, left, maxHeight: h > spaceBelow ? spaceBelow : undefined });
		} else {
			setPos({ top: Math.max(EDGE, r.top - GAP - h), left, maxHeight: h > spaceAbove ? spaceAbove : undefined });
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, align]);

	// Đã đặt xong vị trí → focus mục đầu (hoặc mục đang chọn)
	useEffect(() => {
		if (!open || !pos) return;
		const list = menuItems();
		const current = list.find((el) => el.getAttribute('aria-checked') === 'true');
		(current ?? list[0])?.focus({ preventScroll: true });
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, !!pos]);

	// Bấm ra ngoài, cuộn trang / vùng cuộn, đổi cỡ cửa sổ → đóng
	useEffect(() => {
		if (!open) return;
		const inside = (t: EventTarget | null) =>
			t instanceof Node && (!!menuRef.current?.contains(t) || !!trigger()?.contains(t));
		const onDown = (e: Event) => {
			if (!inside(e.target)) close();
		};
		const onScroll = (e: Event) => {
			if (!(e.target instanceof Node && menuRef.current?.contains(e.target))) close();
		};
		const onResize = () => close();
		document.addEventListener('mousedown', onDown, true);
		document.addEventListener('touchstart', onDown, true);
		window.addEventListener('scroll', onScroll, true);
		window.addEventListener('resize', onResize);
		return () => {
			document.removeEventListener('mousedown', onDown, true);
			document.removeEventListener('touchstart', onDown, true);
			window.removeEventListener('scroll', onScroll, true);
			window.removeEventListener('resize', onResize);
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [open, close]);

	const onTriggerClick = (e: MouseEvent<HTMLElement>) => {
		children.props.onClick?.(e);
		if (open) close();
		else setOpen(true);
	};

	const onTriggerKeyDown = (e: KeyboardEvent<HTMLElement>) => {
		children.props.onKeyDown?.(e);
		if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
			e.preventDefault();
			setOpen(true);
		}
	};

	const onMenuKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
		if (e.key === 'Escape') {
			e.preventDefault();
			e.stopPropagation(); // không để Modal bên ngoài (nếu có) đóng theo
			close(true);
			return;
		}
		if (e.key === 'Tab') {
			close(true);
			return;
		}
		const list = menuItems();
		if (!list.length) return;
		const i = list.indexOf(document.activeElement as HTMLElement);
		let next: number | null = null;
		if (e.key === 'ArrowDown') next = (i + 1) % list.length;
		else if (e.key === 'ArrowUp') next = (i <= 0 ? list.length : i) - 1;
		else if (e.key === 'Home') next = 0;
		else if (e.key === 'End') next = list.length - 1;
		if (next !== null) {
			e.preventDefault();
			list[next].focus();
		}
	};

	const pick = (key: string, e: SyntheticEvent) => {
		close(true);
		onSelect(key, e);
	};

	const menu = open
		? createPortal(
				<div
					ref={menuRef}
					id={menuId}
					role='menu'
					aria-label={label}
					aria-labelledby={label ? undefined : triggerId}
					className={styles.menu}
					style={
						pos
							? { top: pos.top, left: pos.left, maxHeight: pos.maxHeight }
							: { top: 0, left: 0, visibility: 'hidden' }
					}
					onKeyDown={onMenuKeyDown}
					// Portal vẫn nổi bọt sự kiện React lên cây cha (vd <tr onClick>) — chặn lại
					onClick={(e) => e.stopPropagation()}
					onMouseDown={(e) => e.stopPropagation()}
				>
					{items.map((it, i) =>
						it.type === 'divider' ? (
							<div
								key={it.key ?? `divider-${i}`}
								role='separator'
								className={styles.divider}
							/>
						) : (
							<button
								key={it.key}
								type='button'
								role={selectable ? 'menuitemradio' : 'menuitem'}
								aria-checked={selectable ? it.key === selectedKey : undefined}
								tabIndex={-1}
								disabled={it.disabled}
								className={cx(
									styles.item,
									it.danger && styles.danger,
									selectable && it.key === selectedKey && styles.selected,
								)}
								onClick={(e) => pick(it.key, e)}
							>
								{it.icon && (
									<span
										className={styles.icon}
										aria-hidden='true'
									>
										{it.icon}
									</span>
								)}
								<span className={styles.label}>{it.label}</span>
								{selectable && it.key === selectedKey && (
									<CheckSvg
										className={styles.check}
										aria-hidden='true'
									/>
								)}
							</button>
						),
					)}
				</div>,
				document.body,
			)
		: null;

	return (
		<>
			{cloneElement(children, {
				id: triggerId,
				onClick: onTriggerClick,
				onKeyDown: onTriggerKeyDown,
				'aria-haspopup': 'menu',
				'aria-expanded': open,
				'aria-controls': open ? menuId : undefined,
			} as TriggerProps)}
			{menu}
		</>
	);
}
