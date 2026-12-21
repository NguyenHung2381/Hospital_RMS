import type { ReactNode } from 'react';
import { CheckSmSvg, LockSvg } from '@/assets/icons';
import s from './PracticeRegister.module.css';

interface Props {
	id: string;
	index: number;
	title: string;
	desc: string;
	done: boolean;
	/** Chưa mở được: chỉ hiện tiêu đề mờ + lý do, không hiện nội dung */
	locked?: string;
	children: ReactNode;
}

// 1 mục trên tờ đăng ký thực hành — các mục ngăn nhau bằng vạch kẻ, không phải thẻ rời
export function PracticeSection({ id, index, title, desc, done, locked, children }: Props) {
	return (
		<section
			id={id}
			className={`${s.section} ${locked ? s.sectionLocked : ''}`}
			aria-labelledby={`${id}-title`}
		>
			<header className={s.sectionHead}>
				<h2
					id={`${id}-title`}
					tabIndex={-1}
					className={s.sectionTitle}
				>
					<span className={s.sectionNo}>{index + 1}.</span> {title}
				</h2>
				{done && (
					<span className={s.sectionDone}>
						<CheckSmSvg aria-hidden='true' /> Đã xong
					</span>
				)}
			</header>
			{locked ? (
				<p className={s.lockedText}>
					<LockSvg aria-hidden='true' /> {locked}
				</p>
			) : (
				<>
					<p className={s.sectionDesc}>{desc}</p>
					{children}
				</>
			)}
		</section>
	);
}
