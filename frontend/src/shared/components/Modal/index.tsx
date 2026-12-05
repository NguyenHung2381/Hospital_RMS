import { TrashSvg, XSvg } from '@/assets/icons';
import React, { createContext, useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { DIALOG_LAYER_SELECTOR, useFocusTrap } from '../../hooks/useFocusTrap';
import { cx } from '../../utils/cx';
import styles from './Modal.module.css';

/** Lớp hộp thoại: Modal / Drawer (aria-modal) và modal tự viết `composes: modalBackdrop`. */
const MODAL_LAYER_SELECTOR = `${DIALOG_LAYER_SELECTOR}, .${styles.modalBackdrop}`;

type ModalSize = 'sm' | 'md' | 'lg' | 'xl';

/** Modal cấp cho footer: chạy `close` sau khi đã hỏi bỏ thay đổi (nếu form `dirty`). */
const ModalCloseGuard = createContext<((close: () => void) => void) | null>(null);

interface ModalProps {
	open: boolean;
	onClose: () => void;
	title?: React.ReactNode;
	/** Dòng phụ dưới tiêu đề (vd tên bản ghi đang thao tác). */
	subtitle?: React.ReactNode;
	/** Icon ô vuông bên trái tiêu đề. */
	icon?: React.ReactNode;
	/** 'danger' tô đỏ ô icon (hộp thoại xóa). */
	tone?: 'default' | 'danger';
	children: React.ReactNode;
	footer?: React.ReactNode;
	size?: ModalSize;
	closeOnBackdrop?: boolean;
	/** Form đang có thay đổi chưa lưu: Esc / bấm nền / nút X / nút "Hủy" ở footer
	 *  (`ModalActions`, `ModalCancelButton`) đều hỏi lại trước khi đóng thay vì đóng ngay.
	 *  Không truyền: Modal tự ghi nhận người dùng đã nhập liệu trong hộp thoại và khi đó
	 *  bỏ qua cú bấm nền (lỡ tay chạm ra ngoài không mất form); Esc / X / Hủy vẫn đóng.
	 *  Ô tìm kiếm / vùng gắn `data-dirty-ignore` không tính là nhập liệu. */
	dirty?: boolean;
	/** Lớp thêm cho khung hộp thoại (vd giữ max-width riêng của feature). */
	className?: string;
	/** Lớp thêm cho phần thân (vd bố cục cột có gap). */
	bodyClassName?: string;
	/** Màu riêng cho ô icon. */
	iconStyle?: React.CSSProperties;
	/** Giữ cố định chiều cao khung (thân cuộn bên trong) để đổi tab / bước không làm hộp
	 *  thoại co giãn. Mặc định tự bật khi trong thân có thanh tab (`role="tablist"`).
	 *  Chiều cao theo `size`; muốn số khác thì đặt `--modal-fixed-h` qua `className`. */
	fixedHeight?: boolean;
}

export function Modal({
	open,
	onClose,
	title,
	subtitle,
	icon,
	tone = 'default',
	children,
	footer,
	size = 'md',
	closeOnBackdrop = true,
	dirty: dirtyProp,
	className,
	bodyClassName,
	iconStyle,
	fixedHeight,
}: ModalProps) {
	const dialogRef = useRef<HTMLDivElement>(null);
	const bodyRef = useRef<HTMLDivElement>(null);
	// Hộp thoại nhiều tab: cố định khung theo kích thước chung để đổi tab không nhảy
	// (không dùng :has() — Chromium cũ của người dùng chưa hỗ trợ)
	const [hasTabs, setHasTabs] = useState(false);
	useLayoutEffect(() => {
		const body = bodyRef.current;
		if (!open || fixedHeight !== undefined || !body) return;
		// Thanh tab có thể hiện sau khi dữ liệu tải xong → theo dõi thay đổi trong thân
		const check = () => setHasTabs(!!body.querySelector('[role="tablist"]'));
		check();
		const observer = new MutationObserver(check);
		observer.observe(body, { childList: true, subtree: true });
		return () => observer.disconnect();
	}, [open, fixedHeight]);
	const fixed = fixedHeight ?? hasTabs;
	const titleId = useId();
	// Hành động đóng đang chờ người dùng xác nhận bỏ thay đổi (null = không hỏi gì).
	const [pendingClose, setPendingClose] = useState<(() => void) | null>(null);
	const confirmDiscard = pendingClose !== null;
	const dirty = dirtyProp ?? false;
	// Người dùng đã gõ / chọn trong hộp thoại kể từ lúc mở (chỉ dùng khi trang không truyền `dirty`)
	const [edited, setEdited] = useState(false);
	if (!open && edited) setEdited(false);
	const markEdited = (e: React.SyntheticEvent) => {
		if (edited || dirtyProp !== undefined) return;
		const t = e.target as HTMLElement;
		if (!t.matches?.('input, select, textarea, [contenteditable="true"]')) return;
		if (t.closest('[data-dirty-ignore]') || (t as HTMLInputElement).type === 'search') return;
		setEdited(true);
	};

	// Mọi lối đóng (Esc, bấm nền, nút X, nút Hủy ở footer): còn thay đổi chưa lưu
	// thì hỏi lại trước. Nút Hủy truyền onCancel riêng của nó để giữ đúng việc nó làm.
	const requestClose = (close: () => void = onClose) => {
		if (dirty) setPendingClose(() => close);
		else close();
	};

	// Focus: đưa vào hộp thoại khi mở (chính khung dialog — trình đọc màn hình đọc
	// tiêu đề; không tự focus ô nhập vì DatePicker/Select mở popover khi focus),
	// giữ Tab trong hộp thoại, trả focus về chỗ cũ khi đóng. Modal chồng nhau (kể cả
	// modal tự viết trong feature `composes: modalBackdrop`): chỉ lớp trên cùng xử lý phím.
	useFocusTrap(dialogRef, {
		active: open,
		onEscape: () => requestClose(),
		layerSelector: MODAL_LAYER_SELECTOR,
	});

	if (!open) return null;

	// Render ra document.body: modal mở từ trong modal khác (vd "Thêm bài học" trong
	// chi tiết chương trình) không bị khung cha — có transform của animation pop-in,
	// overflow: hidden — giữ position: fixed lại và cắt mất header / footer.
	return createPortal(
		<div
			className={`${styles.modalBackdrop} ${styles.top}`}
			onClick={(e) => closeOnBackdrop && e.target === e.currentTarget && (dirtyProp !== undefined || !edited) && requestClose()}
		>
			<div
				ref={dialogRef}
				className={cx(
					styles.modal,
					styles.dialog,
					size === 'sm' ? styles.modalSm : styles[size],
					fixed && styles.fixedHeight,
					className,
				)}
				role='dialog'
				aria-modal='true'
				aria-labelledby={title ? titleId : undefined}
				tabIndex={-1}
				onInput={markEdited}
				onChange={markEdited}
			>
				{title && (
					<div className={styles.modalHeader}>
						{icon && (
							<div
								className={tone === 'danger' ? styles.modalHeaderIconDanger : styles.modalHeaderIcon}
								style={iconStyle}
							>
								{icon}
							</div>
						)}
						<div>
							<h2
								id={titleId}
								className={styles.modalTitle}
							>
								{title}
							</h2>
							{subtitle && <div className={styles.modalSub}>{subtitle}</div>}
						</div>
						<button
							className={styles.modalClose}
							onClick={() => requestClose()}
							type='button'
							aria-label='Đóng'
						>
							<XSvg />
						</button>
					</div>
				)}
				<div
					ref={bodyRef}
					className={cx(styles.body, bodyClassName)}
				>
					{children}
				</div>
				{confirmDiscard ? (
					<div
						className={`${styles.modalFooter} ${styles.discardBar}`}
						role='alertdialog'
						aria-label='Bỏ thay đổi chưa lưu?'
					>
						<span className={styles.discardText}>Bạn có thay đổi chưa lưu. Đóng sẽ mất các thay đổi này.</span>
						<div className={styles.discardActions}>
							<button
								type='button'
								className={styles.btnCancel}
								onClick={() => setPendingClose(null)}
								autoFocus
							>
								Tiếp tục sửa
							</button>
							<button
								type='button'
								className={styles.btnDanger}
								onClick={() => {
									setPendingClose(null);
									pendingClose?.();
								}}
							>
								Bỏ thay đổi
							</button>
						</div>
					</div>
				) : (
					footer && (
						<div className={`${styles.modalFooter} ${styles.footerEnd}`}>
							<ModalCloseGuard.Provider value={requestClose}>{footer}</ModalCloseGuard.Provider>
						</div>
					)
				)}
			</div>
		</div>,
		document.body,
	);
}

/** Nút "Hủy" ở footer Modal: form `dirty` thì hỏi bỏ thay đổi trước khi gọi `onClick`,
 *  giống nút X / Esc. Dùng ngoài Modal thì gọi `onClick` thẳng. */
export function ModalCancelButton({
	onClick,
	className = styles.btnCancel,
	...rest
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onClick'> & { onClick: () => void }) {
	const guard = useContext(ModalCloseGuard);
	return (
		<button
			type='button'
			className={className}
			onClick={() => (guard ? guard(onClick) : onClick())}
			{...rest}
		/>
	);
}

/** Cặp nút chuẩn ở footer: "Hủy" + nút xác nhận (spinner khi đang lưu). */
export function ModalActions({
	onCancel,
	onConfirm,
	loading,
	disabled,
	confirmLabel,
	confirmIcon,
	cancelLabel = 'Hủy',
	danger,
}: {
	onCancel: () => void;
	onConfirm: () => void;
	loading?: boolean;
	/** Khóa riêng nút xác nhận (vd form chưa hợp lệ). */
	disabled?: boolean;
	confirmLabel: React.ReactNode;
	/** Mặc định không icon — quy ước nút footer hộp thoại chỉ có chữ. */
	confirmIcon?: React.ReactNode;
	cancelLabel?: React.ReactNode;
	/** Nút xác nhận màu đỏ — thao tác phá hủy / không hoàn tác (hủy hồ sơ, từ chối…). */
	danger?: boolean;
}) {
	return (
		<>
			<ModalCancelButton
				onClick={onCancel}
				disabled={loading}
			>
				{cancelLabel}
			</ModalCancelButton>
			<button
				type='button'
				className={danger ? styles.btnDanger : styles.btnConfirm}
				onClick={onConfirm}
				disabled={loading || disabled}
			>
				{loading ? <span className={styles.spinner} /> : confirmIcon}
				{confirmLabel}
			</button>
		</>
	);
}

interface ConfirmDeleteModalProps {
	title: React.ReactNode;
	/** Tên bản ghi sắp xóa — hiện dưới tiêu đề. */
	subtitle?: React.ReactNode;
	onClose: () => void;
	/** Trả Promise thì hộp thoại tự hiện trạng thái đang xóa và lỗi (nếu reject). */
	onConfirm: () => void | Promise<void>;
	loading?: boolean;
	confirmLabel?: React.ReactNode;
	/** Nội dung giải thích; chuỗi thường được bọc sẵn thành đoạn mô tả. */
	children: React.ReactNode;
	/** Cảnh báo hệ quả (khung vàng), vd dữ liệu liên quan sẽ bị gỡ. */
	warning?: React.ReactNode;
}

/** Hộp thoại xác nhận xóa 1 bản ghi — dùng chung cho mọi danh mục. */
export function ConfirmDeleteModal({
	title,
	subtitle,
	onClose,
	onConfirm,
	loading,
	confirmLabel = 'Xác nhận xóa',
	children,
	warning,
}: ConfirmDeleteModalProps) {
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');
	const pending = loading || busy;

	const confirm = async () => {
		const result = onConfirm();
		if (!(result instanceof Promise)) return;
		setBusy(true);
		setError('');
		try {
			await result;
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Xóa thất bại');
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			title={title}
			subtitle={subtitle}
			icon={<TrashSvg />}
			tone='danger'
			size='sm'
			closeOnBackdrop={!pending}
			footer={
				<>
					<button
						type='button'
						className={styles.btnCancel}
						onClick={onClose}
						disabled={pending}
					>
						Hủy
					</button>
					<button
						type='button'
						className={styles.btnDanger}
						onClick={() => void confirm()}
						disabled={pending}
					>
						{/* Nút footer chỉ có chữ (quy ước thiết kế) — chỉ hiện spinner khi đang xóa */}
						{pending && <span className={`${styles.spinner} ${styles.spinnerDark}`} />}
						{confirmLabel}
					</button>
				</>
			}
		>
			<div className={styles.stack}>
				<div className={styles.deleteDesc}>{children}</div>
				{warning && <div className={styles.warnBox}>{warning}</div>}
				{error && <div className={styles.error}>{error}</div>}
			</div>
		</Modal>
	);
}
