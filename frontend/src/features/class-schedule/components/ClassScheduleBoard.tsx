import { useCallback, useMemo, useState } from 'react';
import { CalendarSvg, DownloadSvg, ListSvg } from '@/assets/icons';
import { Button, InlineLoading } from '@/shared/components';
import { fileTitle, saveBlob } from '@/shared/utils/saveBlob';
import { buildSessionsIcs } from '../utils/sessionIcs';
import { YearPicker } from '../../schedule/components/YearPicker';
import { CAL_MODES, useCalendarNav } from '../../schedule/hooks/useCalendarNav';
import styles from '../../schedule/pages/Schedule.module.css';
import { ClassCalendarView } from './ClassCalendarView';
import { SessionListView } from './SessionListView';
import { useClassSchedule } from '../hooks/useClassSchedule';
import { getClassCalendar } from '../api/classScheduleApi';
import type { CalendarSession, ClassCalendarResponse } from '../types/classSchedule.type';
import { parseDate } from '../../../shared/utils/formatDate';

/**
 * Lịch học tuần / tháng / năm + danh sách buổi — dùng cho lịch toàn hệ thống lẫn lịch
 * riêng của 1 học viên (hồ sơ học viên, cổng /me). `load` phải ổn định (useCallback /
 * hàm ngoài component) vì đổi `load` là tải lại.
 */
export function ClassScheduleBoard({
	load = getClassCalendar,
	onOpenCourse,
	onTakeAttendance,
	courseFilterLabel = 'Tất cả khóa học',
	exportName,
	embedded,
}: {
	/** Lịch nằm trong một thẻ đã có viền (tab hồ sơ học viên, cổng /me) → thanh công cụ,
	 *  thanh tháng, nhóm khóa không đóng khung riêng (tránh khối lồng khối). */
	embedded?: boolean;
	load?: (from: string, to: string) => Promise<ClassCalendarResponse>;
	/** Không truyền = không mở được khóa (vd cổng học viên). */
	onOpenCourse?: (courseId: string) => void;
	/** Có = popup buổi học có nút "Điểm danh" (trang quản trị, người sửa được khóa). */
	onTakeAttendance?: (session: CalendarSession) => void;
	courseFilterLabel?: string;
	/** Có = hiện nút tải lịch .ics (các buổi của năm đang xem, theo bộ lọc khóa); là tên tệp / tên lịch. */
	exportName?: string;
}) {
	const {
		currentYear, minYear, maxYear,
		year, calMode, calStart, calWeekStart,
		handleCalMode, handleYearChange, handleSelectMonth,
		calPrev, calNext, calGoToday,
		calCanPrev, calCanNext, calShowsToday, todayTitle,
	} = useCalendarNav('month');

	const [viewMode, setViewMode] = useState<'calendar' | 'list'>('calendar');
	const [filterCourseId, setFilterCourseId] = useState('');
	const { sessions, courses, loading, error } = useClassSchedule(year, load);

	// Ô lọc: mọi khóa có buổi học hoặc có thời gian học trong khoảng đang tải
	const courseOptions = useMemo(() => {
		const map = new Map<string, string>();
		courses.forEach((c) => map.set(c.id, c.name));
		sessions.forEach((s) => map.set(s.course_id, s.course_name));
		return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1], 'vi'));
	}, [courses, sessions]);

	const shownSessions = useMemo(
		() => (filterCourseId ? sessions.filter((s) => s.course_id === filterCourseId) : sessions),
		[sessions, filterCourseId],
	);
	const shownCourses = useMemo(
		() => (filterCourseId ? courses.filter((c) => c.id === filterCourseId) : courses),
		[courses, filterCourseId],
	);
	const yearSessionCount = useMemo(
		() => shownSessions.filter((s) => parseDate(s.session_date)?.getFullYear() === year).length,
		[shownSessions, year],
	);

	const handleOpenCourse = useCallback((courseId: string) => onOpenCourse?.(courseId), [onOpenCourse]);

	const exportIcs = () => {
		const inYear = shownSessions.filter((s) => parseDate(s.session_date)?.getFullYear() === year);
		const name = `${exportName} ${year}`;
		saveBlob(new Blob([buildSessionsIcs(inYear, name)], { type: 'text/calendar;charset=utf-8' }), `${fileTitle(name)}.ics`);
	};

	return (
			<div className={embedded ? `${styles.page} ${styles.embedded}` : styles.page}>
				<div className={styles.toolbar}>
					<div className={styles.viewSwitcher}>
						<button type='button'
							className={`${styles.viewBtn}${viewMode === 'calendar' ? ` ${styles.viewBtnActive}` : ''}`}
							aria-pressed={viewMode === 'calendar'}
							onClick={() => setViewMode('calendar')}
						>
							<span className='icon-label'><CalendarSvg aria-hidden='true' />Lịch</span>
						</button>
						<button type='button'
							className={`${styles.viewBtn}${viewMode === 'list' ? ` ${styles.viewBtnActive}` : ''}`}
							aria-pressed={viewMode === 'list'}
							onClick={() => setViewMode('list')}
						>
							<span className='icon-label'><ListSvg aria-hidden='true' />Danh sách buổi học</span>
						</button>
					</div>
					{/* Xem tuần / tháng: thanh "‹ Tháng 12, 2026 ›" đã tự sang năm — thêm ô Năm là
					    2 bộ chuyển thời gian cho cùng một việc. Chỉ cần ở chế độ Năm và Danh sách. */}
					{(viewMode === 'list' || calMode === 'year') && (
						<YearPicker
							value={year}
							onChange={handleYearChange}
							min={minYear}
							max={maxYear}
							currentYear={currentYear}
						/>
					)}
					<select
						aria-label='Lọc theo khóa học'
						className={styles.roundFilter}
						value={filterCourseId}
						onChange={(e) => setFilterCourseId(e.target.value)}
						disabled={loading}
					>
						<option value=''>{courseFilterLabel}</option>
						{courseOptions.map(([id, name]) => (
							<option key={id} value={id}>{id} — {name}</option>
						))}
					</select>
					{exportName && (
						<Button
							variant='secondary'
							icon={<DownloadSvg />}
							onClick={exportIcs}
							disabled={loading || yearSessionCount === 0}
							title='Tải tệp .ics để thêm các buổi học vào Google Calendar hoặc lịch điện thoại'
						>
							Tải lịch (.ics)
						</Button>
					)}
					{viewMode === 'calendar' && (
						<div className={styles.actionGroup}>
							<div className={styles.calViewGroup} role='tablist' aria-label='Chế độ xem lịch'>
								{CAL_MODES.map(({ key, label }) => (
									<button type='button'
										key={key}
										role='tab'
										aria-selected={calMode === key}
										className={`${styles.calViewBtn}${calMode === key ? ` ${styles.calViewBtnActive}` : ''}`}
										onClick={() => handleCalMode(key)}
									>
										{label}
									</button>
								))}
							</div>
							{!calShowsToday && (
								<button type='button' className={styles.todayBtn} onClick={calGoToday} title={todayTitle}>
									<span className={styles.todayDot} />
									Hôm nay
								</button>
							)}
						</div>
					)}
				</div>

				{loading ? (
					<InlineLoading label='Đang tải lịch học…' />
				) : error ? (
					<div className={styles.emptyState}>
						<span className={styles.errorTxt}>{error}</span>
					</div>
				) : viewMode === 'list' && yearSessionCount === 0 ? (
					<div className={styles.emptyState}>
						<CalendarSvg className={styles.emptyIcon} />
						<p className={styles.emptyTxt}>Không có buổi học nào trong năm {year}</p>
					</div>
				) : viewMode === 'list' ? (
					<SessionListView
						sessions={shownSessions}
						courses={shownCourses}
						year={year}
						onOpenCourse={handleOpenCourse}
						embedded={embedded}
					/>
				) : (
					<ClassCalendarView
						sessions={shownSessions}
						year={year}
						mode={calMode}
						startMonth={calMode === 'year' ? 0 : calStart}
						weekStart={calWeekStart}
						onPrev={calPrev}
						onNext={calNext}
						canPrev={calCanPrev}
						canNext={calCanNext}
						onSelectMonth={handleSelectMonth}
						onOpenCourse={handleOpenCourse}
						onTakeAttendance={onTakeAttendance}
						embedded={embedded}
					/>
				)}

				{viewMode === 'calendar' && !loading && !error && (
					<p className={styles.hint}>
						Mỗi khóa học một màu · Ô đỏ nhạt là ngày nghỉ lễ · Nhấp vào buổi học để xem chi tiết · Shift + lăn chuột (hoặc vuốt ngang) để chuyển tuần/tháng
					</p>
				)}
			</div>
	);
}
