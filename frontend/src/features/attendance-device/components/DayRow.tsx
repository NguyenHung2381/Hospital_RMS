import { formatDateVN } from '@/shared/utils/formatDate';
import styles from '../pages/AttendanceDevices.module.css';

const WEEKDAY = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];

/** Dòng tiêu đề ngày trong bảng chia theo ngày */
export function DayRow({ day, meta, colSpan }: { day: string; meta?: string; colSpan: number }) {
	return (
		<tr className={styles.dayRow}>
			<th
				colSpan={colSpan}
				scope='colgroup'
			>
				<span className={styles.dayName}>
					{WEEKDAY[new Date(`${day}T00:00:00`).getDay()]}, {formatDateVN(day)}
				</span>
				{meta && <span className={styles.dayMeta}>{meta}</span>}
			</th>
		</tr>
	);
}
