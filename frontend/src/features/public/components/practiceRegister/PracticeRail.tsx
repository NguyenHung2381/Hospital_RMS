import { CheckSmSvg } from '@/assets/icons';
import s from './PracticeRegister.module.css';

export interface RailItem {
	key: string;
	label: string;
	/** Câu trả lời hiện có của mục, hoặc còn thiếu gì */
	value: string;
	done: boolean;
}

// Mục lục dính bên trái: mỗi mục kèm câu trả lời đang có — thay cho thanh tiến độ, bảng tóm tắt và
// danh sách mục (trước là 3 khối nói cùng một việc). Máy tính bảng trở xuống ẩn, thanh gửi lo phần tiến độ.
export function PracticeRail({ items, active, onGo }: { items: RailItem[]; active: number; onGo: (i: number) => void }) {
	return (
		<nav
			className={s.rail}
			aria-label='Các mục của tờ đăng ký'
		>
			<ol className={s.railList}>
				{items.map((it, i) => (
					<li
						key={it.key}
						className={`${s.railItem} ${it.done ? s.railDone : ''} ${i === active ? s.railActive : ''}`}
					>
						<button
							type='button'
							className={s.railBtn}
							onClick={() => onGo(i)}
							aria-current={i === active ? 'step' : undefined}
						>
							<span
								className={s.railDot}
								aria-hidden='true'
							>
								{it.done ? <CheckSmSvg /> : i + 1}
							</span>
							<span className={s.railText}>
								<span className={s.railLabel}>
									{it.label}
									{it.done && <span className={s.srOnly}> (đã xong)</span>}
								</span>
								<span className={s.railValue}>{it.value}</span>
							</span>
						</button>
					</li>
				))}
			</ol>
		</nav>
	);
}
