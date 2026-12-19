import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { CalMode } from '../../schedule/types/calendarView.type';
import { MONTHS_LONG } from '../../schedule/types/schedule.type';
import {
	addDays,
	buildMonthWeeks,
	buildWeekDays,
	DOW_SHORT,
	GRID_COLS,
} from '../../schedule/utils/calendarViewHelpers';
import { MonthGrid, WeekGrid, type CalItem } from '../../schedule/components/CalendarGrid';
import styles from '../../schedule/components/CalendarView.module.css';
import a11y from './ClassSchedule.module.css';
import { useFocusTrap } from '@/shared/hooks/useFocusTrap';
import { formatDateVN, parseDate } from '../../../shared/utils/formatDate';
import type { CalendarSession } from '../types/classSchedule.type';
import { isoDay, useHolidays } from '../hooks/useHolidays';
import {
	computeClassMonths,
	courseColor,
	sessionStatusColor,
	dayKey,
	sessionTime,
	sessionTitle,
	type ClassMonthData,
} from '../utils/classCalendar';
import { BookOpenSvg, BuildingSvg, CalendarSvg, ChevLSvg, ChevRSvg, ClockSvg, LayersSvg, SearchSvg, UserCheckSvg, UserSvg, WarnSvg, XSvg } from '@/assets/icons';

interface ClassCalendarViewProps {
	sessions:       CalendarSession[];
	year:           number;
	mode:           CalMode;
	startMonth:     number;
	/** Thứ 2 của tuần đang xem (chế độ tuần) */
	weekStart:      Date;
	onPrev:         () => void;
	onNext:         () => void;
	canPrev:        boolean;
	canNext:        boolean;
	onSelectMonth:  (month: number) => void;
	onOpenCourse:   (courseId: string) => void;
	/** Có = popup buổi học có nút "Điểm danh" mở thẳng hộp điểm danh của buổi đó (trang quản trị). */
	onTakeAttendance?: (session: CalendarSession) => void;
	/** Nằm trong thẻ đã có viền → thanh tháng & dòng "không có buổi" không đóng khung */
	embedded?:      boolean;
}

type Detail = { kind: 'session'; session: CalendarSession };

/**
 * Lịch học tuần / tháng / năm — cùng giao diện với lịch trình nghiên cứu:
 * tuần/tháng dùng lưới kiểu Google (CalendarGrid), năm dùng thẻ tháng nhỏ.
 * Chỉ hiện buổi học (ngày dạy thật) — không vẽ thanh thời gian cả đợt của khóa.
 */
export function ClassCalendarView({
	sessions, year, mode, startMonth, weekStart,
	onPrev, onNext, canPrev, canNext, onSelectMonth, onOpenCourse, onTakeAttendance, embedded,
}: ClassCalendarViewProps) {
	const isWeek = mode === 'week';
	const isSingle = mode !== 'year';
	const [detail, setDetail] = useState<Detail | null>(null);
	const containerRef = useRef<HTMLDivElement>(null);
	const lastScrollTimeRef = useRef(0);

	// Vuốt ngang (touchpad) hoặc Shift + lăn chuột chuyển kỳ ở chế độ tuần / tháng. Lăn dọc
	// thường để nguyên cho trình duyệt cuộn trang — không chặn, kẻo đặt chuột lên lịch là kẹt.
	useEffect(() => {
		const el = containerRef.current;
		if (!el || !isSingle) return;
		const handleWheel = (e: WheelEvent) => {
			const delta = e.shiftKey ? e.deltaY || e.deltaX : Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : 0;
			if (!delta) return;
			e.preventDefault();
			const now = Date.now();
			if (now - lastScrollTimeRef.current < 350) return;
			if (delta > 0 && canNext) onNext();
			else if (delta < 0 && canPrev) onPrev();
			lastScrollTimeRef.current = now;
		};
		el.addEventListener('wheel', handleWheel, { passive: false });
		return () => el.removeEventListener('wheel', handleWheel);
	}, [isSingle, onPrev, onNext, canPrev, canNext]);

	// Ngày nghỉ lễ của mọi năm đang hiện trên lưới (tuần vắt qua năm mới, ô tháng 1 / 12 lấn sang năm bên cạnh)
	const holidayYears = isWeek
		? [weekStart.getFullYear(), addDays(weekStart, 6).getFullYear()]
		: isSingle
			? [year, ...(startMonth === 0 ? [year - 1] : []), ...(startMonth === 11 ? [year + 1] : [])]
			: [year];
	const holidays = useHolidays(holidayYears);

	// Chỉ có 1 khóa (lọc 1 khóa, hoặc kỳ này chỉ 1 khóa có buổi): tô theo khóa là cả lịch 1 màu, không nói
	// được gì ⇒ tô theo tình trạng buổi (đã học / chưa đặt giờ / sắp học). Nhiều khóa: giữ màu theo khóa.
	const singleCourse = useMemo(() => new Set(sessions.map((s) => s.course_id)).size === 1, [sessions]);
	const colorOf = useCallback(
		(s: CalendarSession) => (singleCourse ? sessionStatusColor(s) : courseColor(s.course_id)),
		[singleCourse],
	);
	const monthsData = useMemo(
		() => (isSingle ? [] : computeClassMonths(sessions, year, colorOf)),
		[isSingle, sessions, year, colorOf],
	);

	const items: CalItem[] = !isSingle ? [] : sessions.flatMap((session): CalItem[] => {
		const d = parseDate(session.session_date);
		if (!d) return [];
		return [{
			id:        session.id,
			title:     sessionTitle(session),
			color:     colorOf(session),
			start:     d,
			end:       d,
			startTime: session.start_time ?? undefined,
			endTime:   session.end_time ?? undefined,
			subtitle:  `${session.course_name}${session.room ? ` · ${session.room}` : ''}`,
			onClick:   () => setDetail({ kind: 'session', session }),
		}];
	});

	const navLabel = (() => {
		if (isWeek) {
			const e = addDays(weekStart, 6);
			const fmt = (d: Date) => `${d.getDate()}/${d.getMonth() + 1}`;
			return weekStart.getFullYear() === e.getFullYear()
				? `${fmt(weekStart)} – ${fmt(e)}/${e.getFullYear()}`
				: `${fmt(weekStart)}/${weekStart.getFullYear()} – ${fmt(e)}/${e.getFullYear()}`;
		}
		return `${MONTHS_LONG[startMonth]}, ${year}`;
	})();
	// Kỳ đang xem không có buổi nào → nói rõ, đừng để người dùng dò từng ô trống
	const periodEmpty = isSingle && items.every((it) => {
		if (isWeek) {
			const t = it.start.getTime();
			return t < weekStart.getTime() || t >= addDays(weekStart, 7).getTime();
		}
		return it.start.getFullYear() !== year || it.start.getMonth() !== startMonth;
	});
	const prevLabel = isWeek ? 'Tuần trước' : 'Tháng trước';
	const nextLabel = isWeek ? 'Tuần sau' : 'Tháng sau';

	const renderYearCard = ({ month, weeks, sessionsByDay, courseSummary }: ClassMonthData) => (
		<div key={month} className={`${styles.card} ${a11y.rel}`}>
			<div className={styles.cardHead}>
				<span className={styles.cardTitle}>{MONTHS_LONG[month]}</span>
				{/* Nút thật cho bàn phím; vùng bấm phủ cả thẻ nên chuột bấm đâu trong thẻ cũng phóng to tháng */}
				<button
					type='button'
					className={`${a11y.plainBtn} ${a11y.stretch}`}
					aria-label={`Xem ${MONTHS_LONG[month]}`}
					title='Nhấp để phóng to tháng này'
					onClick={() => onSelectMonth(month)}
				>
					<span className={`${styles.zoomHint} icon-label`}><SearchSvg aria-hidden='true' />Xem tháng</span>
				</button>
			</div>

			<div className={styles.calGrid}>
				<div className={styles.dowRow}>
					{DOW_SHORT.map((d) => <div key={d} className={styles.dowCell}>{d}</div>)}
				</div>

				{weeks.map((weekDays, wi) => (
					<div key={wi} className={styles.weekRow}>
						<div className={styles.weekDaysGrid}>
							{weekDays.map((day) => {
								const evs = sessionsByDay.get(dayKey(day.date)) ?? [];
								const holiday = day.isCurrentMonth ? holidays.get(isoDay(day.date)) : undefined;
								const cellClasses = [
									styles.dayCell,
									!day.isCurrentMonth && styles.dayCellOtherMonth,
									day.isToday && styles.dayCellToday,
									holiday && a11y.holidayDay,
								].filter(Boolean).join(' ');
								return (
									<div key={day.key} className={cellClasses} title={holiday ? `Nghỉ lễ: ${holiday}` : undefined}>
										<span className={`${styles.dayNum}${day.isToday ? ` ${styles.dayNumBadge}` : ''}`}>
											{day.dayNum}
										</span>
										{evs.length > 0 && (
											<div className={styles.dotRow}>
												{evs.slice(0, 3).map((ev) => (
													<button type='button'
														key={ev.session.id}
														className={`${styles.dot} ${a11y.above}`}
														style={{ background: ev.color }}
														title={`${sessionTime(ev.session)} ${sessionTitle(ev.session)} (${ev.session.course_name})`}
														aria-label={`Xem buổi học ${sessionTitle(ev.session)}, ${ev.session.course_name}`}
														onClick={() => setDetail({ kind: 'session', session: ev.session })}
													/>
												))}
												{evs.length > 3 && <span className={styles.dotMore}>+</span>}
											</div>
										)}
									</div>
								);
							})}
						</div>
					</div>
				))}
			</div>

			{courseSummary.length > 0 && (
				<div className={styles.dlList}>
					{courseSummary.map(({ course, count, color }) => (
						<button type='button'
							key={course.id}
							className={`${styles.dlItem} ${a11y.above}`}
							title={`${course.name}: ${count} buổi học trong tháng`}
							onClick={() => onOpenCourse(course.id)}
						>
							<span className={styles.dlDay}>{count}</span>
							<span className={styles.dlDot} style={{ background: color }} />
							<span className={styles.dlName}>{course.name}</span>
							<span className={styles.dlRound}>buổi</span>
						</button>
					))}
				</div>
			)}
		</div>
	);

	return (
		<div ref={containerRef} className={styles.wrapper} data-view={isSingle ? 1 : 12} data-mode={mode}>
			{isSingle && (
				<div className={embedded ? `${styles.navBar} ${styles.navBarFlat}` : styles.navBar}>
					<button type='button' className={styles.navBtn} onClick={onPrev} disabled={!canPrev} aria-label={prevLabel} title={prevLabel}><ChevLSvg className='icon-glyph' aria-hidden='true' /></button>
					<span className={styles.navLabel}>{isWeek && <span className={styles.navKicker}>Tuần</span>}{navLabel}</span>
					<button type='button' className={styles.navBtn} onClick={onNext} disabled={!canNext} aria-label={nextLabel} title={nextLabel}><ChevRSvg className='icon-glyph' aria-hidden='true' /></button>
					{singleCourse && (
						<span className={a11y.statusLegend} aria-label='Chú thích màu buổi học'>
							<span><i style={{ background: '#08803d' }} />Sắp học</span>
							<span><i style={{ background: '#b45309' }} />Chưa đặt giờ</span>
							<span><i style={{ background: '#5b6878' }} />Đã học</span>
						</span>
					)}
				</div>
			)}
			{periodEmpty && (
				<p className={embedded ? `${a11y.periodEmpty} ${a11y.periodEmptyFlat}` : a11y.periodEmpty} role='status'>
					Không có buổi học nào trong {isWeek ? 'tuần' : 'tháng'} này.
				</p>
			)}

			{isWeek ? (
				<WeekGrid days={buildWeekDays(weekStart)} items={items} holidays={holidays} />
			) : isSingle ? (
				<MonthGrid weeks={buildMonthWeeks(year, startMonth)} items={items} holidays={holidays} />
			) : (
				<div className={styles.grid} data-grid-view={12} style={{ gridTemplateColumns: GRID_COLS[12] }}>
					{monthsData.map(renderYearCard)}
				</div>
			)}

			{detail && (
				<DetailModal
					detail={detail}
					holiday={(() => {
						const d = parseDate(detail.session.session_date);
						return d ? holidays.get(isoDay(d)) : undefined;
					})()}
					onClose={() => setDetail(null)}
					onOpenCourse={(id) => {
						setDetail(null);
						onOpenCourse(id);
					}}
					onTakeAttendance={
						onTakeAttendance
							? (s) => {
									setDetail(null);
									onTakeAttendance(s);
								}
							: undefined
					}
				/>
			)}
		</div>
	);
}

function DetailModal({
	detail, holiday, onClose, onOpenCourse, onTakeAttendance,
}: {
	detail: Detail;
	/** Tên ngày nghỉ lễ nếu buổi rơi đúng ngày lễ — nhắc để dời buổi */
	holiday?: string;
	onClose: () => void;
	onOpenCourse: (courseId: string) => void;
	onTakeAttendance?: (session: CalendarSession) => void;
}) {
	const { session } = detail;
	const courseId = session.course_id;
	const color = courseColor(courseId);

	const rows: [ReactNode, string, string][] = [
		[<CalendarSvg />, 'Ngày học:', formatDateVN(session.session_date)],
		[<ClockSvg />, 'Giờ học:', sessionTime(session) || 'Chưa xếp giờ'],
		[<LayersSvg />, 'Khóa học:', session.course_name],
		[<BookOpenSvg />, 'Bài học:', session.subject_name || '—'],
		[<UserSvg />, 'Giảng viên:', session.lecturer_name || '—'],
		[<BuildingSvg />, 'Phòng học:', session.room || '—'],
	];

	// Hộp chi tiết tự dựng: gắn ngữ nghĩa hộp thoại + bẫy focus, Esc để đóng
	const dialogRef = useRef<HTMLDivElement>(null);
	const titleId = useId();
	useFocusTrap(dialogRef, { active: true, onEscape: onClose });

	return (
		<div className={styles.popoverOverlay} onClick={onClose}>
			<div
				ref={dialogRef}
				className={styles.detailCard}
				role='dialog'
				aria-modal='true'
				aria-labelledby={titleId}
				tabIndex={-1}
				onClick={(e) => e.stopPropagation()}
			>
				<div className={styles.detailHead}>
					<div>
						<span className={styles.detailBadge} style={{ background: `${color}20`, color }}>
							Buổi học
						</span>
						<h3 id={titleId} className={styles.detailTitle}>
							{sessionTitle(session)}
						</h3>
					</div>
					<button type='button' className={styles.popoverClose} onClick={onClose} aria-label='Đóng chi tiết buổi học'><XSvg className='icon-glyph' aria-hidden='true' /></button>
				</div>

				<div className={styles.detailBody}>
					{holiday && (
						<p className={a11y.holidayWarn} role='note'>
							<WarnSvg aria-hidden='true' />
							Buổi học rơi vào ngày nghỉ lễ ({holiday}) — kiểm tra lại lịch.
						</p>
					)}
					{rows.map(([icon, label, val]) => (
						<div key={label} className={styles.detailRow}>
							<span className={`${styles.detailLabel} icon-label`}>
								{icon}
								{label}
							</span>
							<span className={styles.detailVal}>{val}</span>
						</div>
					))}
				</div>

				<div className={`${styles.detailFoot} ${a11y.detailFootRow}`}>
					{onTakeAttendance ? (
						<>
							<button type='button' className={a11y.detailSecondaryBtn} onClick={() => onOpenCourse(courseId)}>
								<span className='icon-label'><CalendarSvg aria-hidden='true' />Mở lịch học của khóa</span>
							</button>
							{/* Việc hay làm nhất khi bấm vào buổi học: điểm danh — mở thẳng hộp điểm danh của buổi */}
							<button type='button' className={styles.detailEditBtn} onClick={() => onTakeAttendance(session)}>
								<span className='icon-label'><UserCheckSvg aria-hidden='true' />Điểm danh</span>
							</button>
						</>
					) : (
						<button type='button' className={styles.detailEditBtn} onClick={() => onOpenCourse(courseId)}>
							<span className='icon-label'><CalendarSvg aria-hidden='true' />Mở lịch học & điểm danh của khóa</span>
						</button>
					)}
				</div>
			</div>
		</div>
	);
}
