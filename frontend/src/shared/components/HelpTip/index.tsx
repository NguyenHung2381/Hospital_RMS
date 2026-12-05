import { HelpSvg } from '@/assets/icons';
import { Tooltip } from 'antd';
import { useId, useState, type ReactNode } from 'react';
import { cx } from '../../utils/cx';
import styles from './HelpTip.module.css';

/**
 * Icon "?" nhỏ đặt cạnh nhãn: rê chuột / focus / chạm để đọc hướng dẫn — thay cho đoạn
 * ghi chú dài luôn hiện dưới ô nhập. Nội dung vẫn có trong DOM (ẩn khỏi mắt) và nối vào
 * nút qua aria-describedby, nên trình đọc màn hình đọc được mà không cần mở tooltip.
 *
 *   <label>Mã khóa <HelpTip>Mã do hệ thống cấp, không sửa sau khi tạo.</HelpTip></label>
 */
export function HelpTip({
	children,
	label = 'Hướng dẫn',
	className,
}: {
	children: ReactNode;
	/** Tên nút cho trình đọc màn hình. */
	label?: string;
	className?: string;
}) {
	const id = useId();
	// Màn chạm không có hover: chạm để mở, chạm ra ngoài (mất focus) để đóng
	const [open, setOpen] = useState(false);
	return (
		<Tooltip
			title={<span className={styles.tip}>{children}</span>}
			open={open}
			onOpenChange={setOpen}
			trigger={['hover', 'focus']}
			mouseEnterDelay={0.15}
			placement='top'
			styles={{ root: { maxWidth: 300 } }}
		>
			<button
				type='button'
				className={cx(styles.btn, className)}
				aria-label={label}
				aria-describedby={id}
				// Nằm trong <label>: không để cú bấm vào icon chọn / bật ô nhập của nhãn
				onClick={(e) => {
					e.preventDefault();
					e.stopPropagation();
					setOpen(true);
				}}
			>
				<HelpSvg aria-hidden='true' />
				<span
					id={id}
					className={styles.srOnly}
				>
					{children}
				</span>
			</button>
		</Tooltip>
	);
}
