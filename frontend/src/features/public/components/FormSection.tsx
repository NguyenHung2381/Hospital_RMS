import type { ReactNode } from 'react';
import styles from '../pages/PublicPortal.module.css';

interface Props {
	step: number;
	title: string;
	description?: ReactNode;
	/** Nhãn "Tùy chọn" cạnh tiêu đề */
	optional?: boolean;
	children: ReactNode;
}

// Một khối của form đăng ký công khai (đề tài, hội nghị): số bước + tiêu đề + mô tả, nội dung đóng
// khung riêng để các nhóm thông tin tách bạch. Cùng kiểu khối với form Đăng ký khóa học
// (vòng số viền, tiêu đề chữ có chân, không dải xám) — hai cổng công khai trông như một hệ thống.
export function FormSection({ step, title, description, optional, children }: Props) {
	return (
		<section className={styles.formSec}>
			<header className={styles.formSecHead}>
				<span
					className={styles.formSecNo}
					aria-hidden='true'
				>
					{step}
				</span>
				<div className={styles.formSecHeadText}>
					<h2 className={styles.formSecTitle}>
						{title}
						{optional && <span className={styles.optionalTag}>Tùy chọn</span>}
					</h2>
					{description && <p className={styles.formSecDesc}>{description}</p>}
				</div>
			</header>
			{children}
		</section>
	);
}

export function SubGroup({ title, children }: { title: string; children: ReactNode }) {
	return (
		<div
			className={styles.subGroup}
			data-subgroup
		>
			<div
				className={styles.subTitle}
				data-subgroup-title
			>
				{title}
			</div>
			{children}
		</div>
	);
}
