import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckSvg, HelpSvg, XSvg } from '@/assets/icons';
import { ROTATION_PHASE_LABEL, type RotationPhase } from '@/features/course/types/course.type';
import { formatDateVN, toIsoDate } from '@/shared/utils/formatDate';
import { segmentLabel, segmentName, type BarSegment } from '../utils/segment';
import s from './ProgressBar.module.css';

const DAY_MS = 86_400_000;
// Dấu kèm tên khoa ở vòng đã học — nhìn là biết kết quả, không cần phân biệt màu
// Icon SVG (không dùng ký tự ✓ ✗ — hiển thị khác nhau theo máy, không ăn màu chữ)
const MARK: Partial<Record<RotationPhase, ReactNode>> = {
	passed: <CheckSvg aria-hidden='true' />,
	failed: <XSvg aria-hidden='true' />,
	awaiting: <HelpSvg aria-hidden='true' />,
};
const day = (v: string | null) => (v ? Date.parse(`${v.slice(0, 10)}T00:00:00Z`) : NaN);

/**
 * Thanh tiến độ của 1 hồ sơ: mỗi đoạn là 1 vòng khoa, dài theo số ngày, màu theo trạng thái;
 * vạch đỏ là hôm nay. Bấm 1 đoạn ⇒ onSelect (xem chi tiết vòng, tải giấy tờ).
 * Điện thoại (≤640): thành danh sách vòng dọc.
 */
export function ProgressBar({
	segments,
	onSelect,
	size = 'md',
	ariaLabel,
	from,
	to,
}: {
	segments: BarSegment[];
	/** Ngày bắt đầu / kết thúc TOÀN KHÓA — kéo thang thời gian ra đủ khóa (hết vòng mà chưa hết khóa
	 *  thì phần cuối để trống và vạch hôm nay vẫn hiện). */
	from?: string | null;
	to?: string | null;
	onSelect?: (seg: BarSegment) => void;
	size?: 'md' | 'lg';
	ariaLabel?: string;
}) {
	// Bề rộng thật của thanh ⇒ chỉ in tên khoa ở đoạn đủ chỗ (đo 1 lần + khi đổi cỡ, không theo tỉ lệ đoán)
	const barRef = useRef<HTMLDivElement>(null);
	const [barW, setBarW] = useState<number | null>(null);
	useEffect(() => {
		const el = barRef.current;
		if (!el) return;
		setBarW(el.clientWidth);
		if (typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver(() => setBarW(el.clientWidth));
		ro.observe(el);
		return () => ro.disconnect();
	}, [segments.length]);
	if (!segments.length) return <div className={s.empty}>Chưa xếp vòng khoa</div>;
	const dated = segments.filter((g) => !Number.isNaN(day(g.start_date)) && !Number.isNaN(day(g.end_date)));
	const bounds = (v: string | null | undefined, extra = 0) => (v && !Number.isNaN(day(v)) ? [day(v) + extra] : []);
	const min = Math.min(...dated.map((g) => day(g.start_date)), ...bounds(from));
	const max = Math.max(...dated.map((g) => day(g.end_date) + DAY_MS), ...bounds(to, DAY_MS));
	// Có ngày đủ cả ⇒ đặt theo thời gian thật (khoảng trống giữa 2 vòng thấy được); thiếu ngày ⇒ chia đều
	const timed = dated.length === segments.length && max > min;
	const span = max - min;
	const today = day(toIsoDate(new Date()));
	const todayPct = timed && today >= min && today < max ? ((today - min) / span) * 100 : null;

	const body = (g: BarSegment, i: number) => {
		const style = timed
			? {
					left: `${((day(g.start_date) - min) / span) * 100}%`,
					// trừ 2px ⇒ khe trắng giữa 2 vòng liền nhau, không dính thành 1 dải
					width: `calc(${((day(g.end_date) + DAY_MS - day(g.start_date)) / span) * 100}% - 2px)`,
				}
			: { left: `${(i / segments.length) * 100}%`, width: `calc(${100 / segments.length}% - 2px)` };
		const label = segmentLabel(g);
		const cls = `${s.seg} ${s[g.phase]}`;
		// Đoạn hẹp chỉ hiện dấu trạng thái — chữ cắt còn "Phu…", "P…" không đọc được, chỉ thêm nhiễu.
		// Tên đủ ở tooltip / aria-label; thanh lớn (trang chi tiết) rộng nên ngưỡng thấp hơn.
		const share = timed ? (day(g.end_date) + DAY_MS - day(g.start_date)) / span : 1 / segments.length;
		const wide = barW != null ? share * barW >= (MARK[g.phase] ? 72 : 56) : share >= (size === 'lg' ? 0.08 : 0.2);
		const name = wide ? <span>{segmentName(g)}</span> : null;
		return onSelect ? (
			<button
				key={g.id}
				type='button'
				className={cls}
				style={style}
				title={label}
				aria-label={label}
				onClick={() => onSelect(g)}
			>
				{MARK[g.phase] && <span className={s.mark}>{MARK[g.phase]}</span>}
				{name}
			</button>
		) : (
			<span
				key={g.id}
				className={cls}
				style={style}
				title={label}
			>
				{MARK[g.phase] && <span className={s.mark}>{MARK[g.phase]}</span>}
				{name}
			</span>
		);
	};

	return (
		<div className={`${s.wrap} ${size === 'lg' ? s.lg : ''}`}>
			<div
				ref={barRef}
				className={s.bar}
				role='group'
				aria-label={ariaLabel ?? 'Các vòng khoa'}
			>
				{segments.map(body)}
				{todayPct != null && (
					<span
						className={s.today}
						style={{ left: `${todayPct}%` }}
						title={`Hôm nay ${formatDateVN(toIsoDate(new Date()))}`}
						aria-hidden='true'
					/>
				)}
			</div>
			{/* Điện thoại: danh sách vòng dọc thay thanh ngang */}
			<ol className={s.list}>
				{segments.map((g) => (
					<li key={g.id}>
						<span
							className={`${s.dot} ${s[g.phase]}`}
							aria-hidden='true'
						/>
						{onSelect ? (
							<button
								type='button'
								className={s.listBtn}
								onClick={() => onSelect(g)}
							>
								{segmentName(g)}
							</button>
						) : (
							<span>{segmentName(g)}</span>
						)}
						<span className={s.listMeta}>
							{g.start_date ? `${formatDateVN(g.start_date)} – ${formatDateVN(g.end_date)}` : 'chưa có ngày'} ·{' '}
							{ROTATION_PHASE_LABEL[g.phase]}
						</span>
					</li>
				))}
			</ol>
		</div>
	);
}

/** Chú giải — 3 nhóm Đã học / Đang học / Chưa học, mẫu vẽ giống hệt đoạn trên thanh. */
export function ProgressLegend() {
	const groups: { title: string; items: RotationPhase[] }[] = [
		{ title: 'Đã học', items: ['passed', 'awaiting', 'failed'] },
		{ title: 'Đang học', items: ['active', 'ending'] },
		{ title: 'Chưa học', items: ['upcoming'] },
	];
	return (
		<div className={s.legend}>
			{groups.map((g) => (
				<span
					key={g.title}
					className={s.legendGroup}
				>
					<span className={s.legendTitle}>{g.title}:</span>
					{g.items.map((p) => (
						<span
							key={p}
							className={`${s.swatch} ${s[p]}`}
						>
							{MARK[p] && <span className={s.mark}>{MARK[p]}</span>}
							{ROTATION_PHASE_LABEL[p]}
						</span>
					))}
				</span>
			))}
			<span>
				<span
					className={s.todayKey}
					aria-hidden='true'
				/>
				Hôm nay
			</span>
		</div>
	);
}
