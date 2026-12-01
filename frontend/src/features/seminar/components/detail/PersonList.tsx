import type { ReactNode } from 'react';
import type { SeminarParticipant } from '../../types/seminar.type';
import s from './Detail.module.css';
import { fullName, unitOf } from './detailUtils';

/**
 * Danh sách gọn người tham dự (tab Điểm danh / Bài kiểm tra / CME) — bấm tên mở drawer.
 * `limit`: chỉ hiện N người đầu, còn lại ghi "và M người khác".
 */
export function PersonList({
	items,
	onOpen,
	right,
	sub = unitOf,
	limit,
	empty,
	numbered = false,
}: {
	items: SeminarParticipant[];
	onOpen: (id: string) => void;
	right?: (p: SeminarParticipant) => ReactNode;
	/** Dòng phụ dưới họ tên — mặc định khoa/phòng hoặc đơn vị */
	sub?: (p: SeminarParticipant) => ReactNode;
	limit?: number;
	empty: string;
	/** Hiện số thứ tự đầu dòng (theo danh sách đang hiện — đã lọc / tìm) */
	numbered?: boolean;
}) {
	if (!items.length) return <div className={s.empty}>{empty}</div>;
	const shown = limit ? items.slice(0, limit) : items;
	return (
		<>
			<ul className={s.miniList}>
				{shown.map((p, i) => {
					const line = sub(p);
					const name = (
						<>
							<button
								type='button'
								className={s.nameBtn}
								onClick={() => onOpen(p.id)}
							>
								{fullName(p)}
							</button>
							{line && <div className={s.sub}>{line}</div>}
						</>
					);
					return (
						<li
							key={p.id}
							className={s.miniItem}
						>
							{numbered ? (
								<span className={s.miniNumbered}>
									<span className={s.miniNo}>{i + 1}</span>
									<span className={s.miniName}>{name}</span>
								</span>
							) : (
								<span>{name}</span>
							)}
							{right?.(p)}
						</li>
					);
				})}
			</ul>
			{items.length > shown.length && (
				<div className={s.miniMore}>và {items.length - shown.length} người khác — xem ở tab Người tham gia</div>
			)}
		</>
	);
}
