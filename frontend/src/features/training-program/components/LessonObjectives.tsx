import { useMemo, useState } from 'react';
import { parseObjectives } from '../utils/lessonReview';
import css from './LessonObjectives.module.css';

/** Mục tiêu bài học tách từng ý, dài thì thu gọn — dùng ở chương trình đào tạo và cổng học viên. */
export function LessonObjectives({ text, className = '' }: { text: string; className?: string }) {
	const [open, setOpen] = useState(false);
	const parsed = useMemo(() => parseObjectives(text), [text]);
	const { intro, items } = parsed;
	if (!intro && !items.length) return null;

	// Danh sách dài: hiện 2 ý đầu; đoạn văn dài: kẹp 3 dòng
	const COLLAPSED_ITEMS = 2;
	const longList = items.length > COLLAPSED_ITEMS + 1;
	const longText = !items.length && intro.length > 220;
	const collapsible = longList || longText;
	const shown = longList && !open ? items.slice(0, COLLAPSED_ITEMS) : items;

	return (
		<div className={`${css.objectives} ${className}`}>
			{intro && <p className={`${css.objIntro} ${longText && !open ? css.objClamp : ''}`}>{intro}</p>}
			{shown.length > 0 && (
				<ol className={css.objList}>
					{shown.map((it, i) => (
						<li key={i}>
							<span className={css.objNum}>{it.label}</span>
							<span>{it.text}</span>
						</li>
					))}
				</ol>
			)}
			{collapsible && (
				<button
					type='button'
					className={css.more}
					aria-expanded={open}
					onClick={() => setOpen((v) => !v)}
				>
					{open ? 'Thu gọn' : longList ? `Xem thêm ${items.length - COLLAPSED_ITEMS} ý` : 'Xem thêm'}
				</button>
			)}
		</div>
	);
}
