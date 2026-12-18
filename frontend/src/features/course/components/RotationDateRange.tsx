import { DatePicker } from '@/shared/components';
import { ArrowRSvg, ClockSvg } from '@/assets/icons';
import { addDays, endOf, formatDateVi, parseDuration, type DurationUnit } from '../utils/rotationDates';
import styles from '../pages/Courses.module.css';
import quick from './RotationDateRange.module.css';

const WEEKS = [1, 1.5];
const MONTHS = [1, 1.5, 2, 3, 5, 6, 9];

// Ô chọn khoảng ngày của 1 vòng: Từ / Đến + đặt nhanh.
// "Nối tiếp vòng trước" đặt ngày bắt đầu = ngày kế tiếp ngày kết thúc vòng trước;
// "Theo thời lượng vòng" và nhóm "Kết thúc sau … tuần / tháng" đặt ngày kết thúc tính từ ngày bắt đầu.
export function RotationDateRange({
	start,
	end,
	duration,
	prevEnd,
	disabled,
	onChange,
}: {
	start: string;
	end: string;
	/** Thời lượng của vòng ("03 tháng") — cho nút "Theo thời lượng vòng". */
	duration: string | null;
	/** Ngày kết thúc của vòng ngay trước (nếu có). */
	prevEnd: string | null;
	disabled?: boolean;
	onChange: (start: string, end: string) => void;
}) {
	const d = parseDuration(duration);
	const nextStart = prevEnd ? addDays(prevEnd, 1) : null;
	const chainPrev = () => {
		const s = nextStart as string;
		onChange(s, d ? endOf(s, d.value, d.unit) : end && end >= s ? end : '');
	};
	const byDuration = d && start ? endOf(start, d.value, d.unit) : null;
	// Nút đang khớp ngày kết thúc hiện tại → tô nổi (aria-pressed)
	const seg = (v: number, u: DurationUnit) => {
		const target = start ? endOf(start, v, u) : null;
		return (
			<button
				key={`${v}${u}`}
				type='button'
				className={quick.segBtn}
				aria-pressed={!!target && target === end}
				aria-label={`Kết thúc sau ${String(v).replace('.', ',')} ${u === 'week' ? 'tuần' : 'tháng'}`}
				disabled={disabled || !start}
				onClick={() => target && onChange(start, target)}
			>
				{String(v).replace('.', ',')}
			</button>
		);
	};

	return (
		<div>
			<div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', flexWrap: 'wrap' }}>
				<DatePicker
					value={start}
					onChange={(v) => onChange(v, end && v && end < v ? '' : end)}
					disabled={disabled}
					placeholder='Từ ngày'
					max={end || undefined}
					style={{ minWidth: 150, flex: '1 1 150px' }}
				/>
				{/* Mũi tên đi cùng ô cuối: hàng chật thì xuống dòng thành "→ ngày", không treo ở cuối dòng trên */}
				<div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', flex: '1 1 170px', minWidth: 0 }}>
					<span className={styles.hint}>→</span>
					<DatePicker
						value={end}
						onChange={(v) => onChange(start, v)}
						disabled={disabled}
						placeholder='Đến ngày'
						min={start || undefined}
						rangeStart={start || undefined}
						style={{ minWidth: 150, flex: '1 1 150px' }}
					/>
				</div>
			</div>
			<div className={quick.quick}>
				{(nextStart || d) && (
					<div className={quick.smart}>
						{nextStart && (
							<button
								type='button'
								className={quick.smartBtn}
								disabled={disabled || start === nextStart}
								onClick={chainPrev}
							>
								<ArrowRSvg aria-hidden='true' />
								Nối tiếp vòng trước <span className={quick.smartMeta}>· từ {formatDateVi(nextStart)}</span>
							</button>
						)}
						{d && (
							<button
								type='button'
								className={quick.smartBtn}
								disabled={disabled || !byDuration || byDuration === end}
								onClick={() => byDuration && onChange(start, byDuration)}
							>
								<ClockSvg aria-hidden='true' />
								Theo thời lượng vòng <span className={quick.smartMeta}>· {duration}</span>
							</button>
						)}
					</div>
				)}
				<div
					className={quick.span}
					role='group'
					aria-label='Đặt ngày kết thúc tính từ ngày bắt đầu'
				>
					<span className={quick.spanLabel}>
						{start ? 'Kết thúc sau' : 'Chọn ngày bắt đầu để đặt nhanh ngày kết thúc'}
					</span>
					<span className={quick.unit}>
						<span className={quick.seg}>{WEEKS.map((v) => seg(v, 'week'))}</span>
						tuần
					</span>
					<span className={quick.unit}>
						<span className={quick.seg}>{MONTHS.map((v) => seg(v, 'month'))}</span>
						tháng
					</span>
				</div>
			</div>
		</div>
	);
}
