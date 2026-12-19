import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Tabs } from '@/shared/components/Tabs';
import { BadgeSvg, BookOpenSvg, UserCheckSvg, UsersSvg } from '@/assets/icons';
import { DISPLAY_STATUS_CFG } from '@/features/course/types/course.type';
import { formatDateVN } from '../../../shared/utils/formatDate';
import AdminLayout from '../../../layouts/AdminLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { getTrainingStats } from '../api/trainingDashboardApi';
import { DashboardTabs } from '../components/DashboardTabs';
import { ProgramStatsView } from '../components/ProgramStatsView';
import {
	ActivityChart,
	AttentionStrip,
	KpiBand,
	Panel,
	RankBars,
	ShareDonut,
	ShortList,
} from '../components/DashKit';
import { dk, fmt, last12Months, monthLabel, panelState } from '../components/dashKitHelpers';
import type { ActiveCourse, ActiveCourseStatus, TrainingStats } from '../types/trainingDashboard.type';
import { usePermission } from '@/shared/hooks/usePermission';
import { CHART_COLORS } from '../utils/dashboardHelpers';

// Trạng thái hiển thị suy ra từ ngày tháng — cùng nhãn với màn Khóa học (DISPLAY_STATUS_CFG).
const COURSE_STATUS: Record<string, { label: string; color: string }> = {
	enrolling: { label: DISPLAY_STATUS_CFG.enrolling.label, color: '#0A9B4A' },
	in_progress: { label: DISPLAY_STATUS_CFG.in_progress.label, color: '#0B7285' },
	upcoming: { label: DISPLAY_STATUS_CFG.upcoming.label, color: '#B45309' },
	completed: { label: DISPLAY_STATUS_CFG.completed.label, color: '#1A6ABD' },
	cancelled: { label: DISPLAY_STATUS_CFG.cancelled.label, color: '#E24B4A' },
};

const COURSE_TABS: { id: ActiveCourseStatus; empty: string }[] = [
	{ id: 'in_progress', empty: 'Không có khóa nào đang diễn ra' },
	{ id: 'enrolling', empty: 'Không có khóa nào đang mở đăng ký' },
	{ id: 'upcoming', empty: 'Không có khóa nào sắp khai giảng' },
];

/** Mốc ngày đáng quan tâm nhất của khóa theo trạng thái. */
function courseMilestone(c: ActiveCourse): string | null {
	if (c.status === 'in_progress') {
		if (c.is_rolling) return 'Mở liên tục';
		if (c.end_date) return `Kết thúc ${formatDateVN(c.end_date)}`;
		return c.start_date ? `Bắt đầu ${formatDateVN(c.start_date)}` : null;
	}
	if (c.status === 'enrolling') {
		if (c.enrollment_end_date) return `Hạn đăng ký ${formatDateVN(c.enrollment_end_date)}`;
		return c.start_date ? `Khai giảng ${formatDateVN(c.start_date)}` : null;
	}
	return c.start_date ? `Khai giảng ${formatDateVN(c.start_date)}` : null;
}

export default function TrainingDashboard() {
	const [stats, setStats] = useState<TrainingStats | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [refreshKey, setRefreshKey] = useState(0);
	const [courseTab, setCourseTab] = useState<ActiveCourseStatus | null>(null);
	useRealtimeUpdate(['course', 'trainee', 'course_enrollment', 'certificate'], () =>
		setRefreshKey((k) => k + 1),
	);

	useEffect(() => {
		let alive = true;
		getTrainingStats()
			.then((s) => {
				if (!alive) return;
				setStats(s);
				setError(false);
			})
			.catch(() => alive && setError(true))
			.finally(() => alive && setLoading(false));
		return () => {
			alive = false;
		};
	}, [refreshKey]);

	const kpi = stats?.kpi;
	const year = new Date().getFullYear();

	const months = last12Months();
	const trendMap = new Map((stats?.enrollment_trend ?? []).map((r) => [r.month, r.cnt]));
	const trendValues = months.map((m) => trendMap.get(m) ?? 0);
	const hasTrend = trendValues.some((v) => v > 0);

	const fullCourses = (stats?.top_full_courses ?? []).filter((c) => c.fill_rate >= 100).length;
	const fillData = (stats?.top_full_courses ?? []).map((c) => ({
		label: c.name,
		value: c.fill_rate,
		warn: c.fill_rate >= 100,
		display: (
			<>
				{c.fill_rate}% <small>· {c.approved_count}/{c.capacity}</small>
			</>
		),
	}));

	const traineeShare = (stats?.trainees_by_type ?? []).map((t, i) => ({
		key: t.name,
		name: t.name,
		value: t.cnt,
		color: CHART_COLORS[i % CHART_COLORS.length],
	}));
	const courseShare = (stats?.courses_by_status ?? []).map((c) => ({
		key: c.status,
		name: COURSE_STATUS[c.status]?.label ?? c.status,
		value: c.cnt,
		color: COURSE_STATUS[c.status]?.color ?? '#7A8996',
	}));

	// Thẻ "Khóa học": tab theo trạng thái, số trên tab là tổng thật (courses_by_status),
	// danh sách chỉ hiện tối đa 8 khóa gần mốc nhất của mỗi trạng thái.
	const statusCount = new Map((stats?.courses_by_status ?? []).map((c) => [c.status, c.cnt]));
	const activeCourses = stats?.active_courses ?? [];
	const tab = courseTab ?? COURSE_TABS.find((t) => (statusCount.get(t.id) ?? 0) > 0)?.id ?? 'in_progress';
	const tabCourses = activeCourses.filter((c) => c.status === tab);
	const tabTotal = statusCount.get(tab) ?? 0;
	const noActiveCourse = COURSE_TABS.every((t) => !statusCount.get(t.id));

	const canApproveEnroll = usePermission().has('courses:approve');
	// ?view=programs: thống kê chương trình, bài học, tài liệu
	const [params, setParams] = useSearchParams();
	const view = params.get('view') === 'programs' ? 'programs' : 'courses';

	return (
		<AdminLayout
			pageTitle='Tổng quan đào tạo'
			pageSubtitle='Đăng ký chờ duyệt, khóa học, sĩ số lớp, xu hướng đăng ký; chương trình, bài học và tài liệu'
		>
			<DashboardTabs />

			<Tabs
				aria-label='Nội dung thống kê đào tạo'
				value={view}
				onChange={(id) => setParams(id === 'programs' ? { view: 'programs' } : {}, { replace: true })}
				items={[
					{ id: 'courses', label: 'Khóa học & học viên' },
					{ id: 'programs', label: 'Chương trình & tài liệu' },
				]}
			>
				{view === 'programs' ? (
					<ProgramStatsView />
				) : (
					<>
						<AttentionStrip
							loading={loading}
							error={error}
							onRetry={() => {
								setLoading(true);
								setRefreshKey((k) => k + 1);
							}}
							items={[
								{
									// Cùng đích với dashboard Tổng quan; magenta chỉ khi người xem duyệt được
									kind: canApproveEnroll ? 'pending' : 'info',
									count: kpi?.pending_enrollments ?? 0,
									label: 'đăng ký khóa học chờ duyệt',
									to: '/admin/courses/pending-enrollments',
								},
								{
									kind: 'warn',
									count: kpi?.certificates_expiring ?? 0,
									label: 'chứng chỉ hết hạn trong 30 ngày',
									to: '/admin/dtlt/hoc-vien',
								},
								{
									kind: 'warn',
									count: fullCourses,
									label: 'lớp đã đủ sĩ số',
									to: '/admin/dtlt',
								},
								{
									kind: 'info',
									count: kpi?.sessions_next_7_days ?? 0,
									label: 'buổi học trong 7 ngày tới',
									to: '/admin/dtlt/lich-hoc',
								},
							]}
						/>

						<KpiBand
							loading={loading}
							items={[
								{
									icon: BookOpenSvg,
									label: 'Khóa học đang mở',
									value: fmt(kpi?.open_courses),
									context: `trên ${fmt(kpi?.total_courses)} khóa trong hệ thống`,
									to: '/admin/dtlt',
								},
								{
									icon: UsersSvg,
									label: 'Học viên đang hoạt động',
									value: fmt(kpi?.total_trainees),
									// Học viên được duyệt vào khóa bắt đầu trong năm — như trang Báo cáo Đào tạo
									context: `${fmt(kpi?.trainees_this_year)} học viên ở khóa năm ${year}`,
									to: '/admin/trainees',
								},
								{
									icon: UserCheckSvg,
									label: 'Giảng viên, báo cáo viên',
									value: fmt(kpi?.total_lecturers),
									to: '/admin/lecturers',
								},
								{
									icon: BadgeSvg,
									label: 'Chứng chỉ còn hiệu lực',
									value: fmt(kpi?.certificates_issued),
								},
							]}
						/>

						<div className={dk.grid2}>
							<Panel
								title='Khóa học'
								subtitle='Đang diễn ra, đang mở đăng ký và sắp khai giảng'
								action={{ label: 'Khóa học', to: '/admin/dtlt' }}
							>
								{panelState(loading, error, noActiveCourse, 'Không có khóa nào đang diễn ra hay sắp mở', 200) ?? (
									<Tabs
										aria-label='Trạng thái khóa học'
										value={tab}
										onChange={(id) => setCourseTab(id as ActiveCourseStatus)}
										items={COURSE_TABS.map((t) => ({
											id: t.id,
											label: DISPLAY_STATUS_CFG[t.id].label,
											badge: fmt(statusCount.get(t.id) ?? 0),
										}))}
										className={dk.courseTabs}
										panelClassName={dk.courseTabPanel}
									>
										{tabCourses.length === 0 ? (
											<div className={dk.note}>{COURSE_TABS.find((t) => t.id === tab)?.empty}</div>
										) : (
											<>
												<ShortList
													items={tabCourses.map((c) => ({
														id: c.id,
														title: c.name,
														meta: [c.training_type_name, courseMilestone(c)].filter(Boolean).join(' · ') || undefined,
														side: `${fmt(c.approved_count)} học viên`,
														sideSub:
															c.pending_count > 0 ? (
																<span className={dk.pendingText}>{fmt(c.pending_count)} chờ duyệt</span>
															) : undefined,
														to: `/admin/courses/${c.id}`,
													}))}
												/>
												{tabTotal > tabCourses.length && (
													<p className={dk.listMore}>
														Đang hiện {tabCourses.length}/{fmt(tabTotal)} khóa gần mốc nhất
													</p>
												)}
											</>
										)}
									</Tabs>
								)}
							</Panel>

							<Panel
								title='Lớp đầy chỗ nhất'
								subtitle='Tỷ lệ học viên đã duyệt trên sĩ số tối đa'
								action={{ label: 'Khóa học', to: '/admin/dtlt' }}
							>
								{panelState(
									loading,
									error,
									fillData.length === 0,
									'Chưa có chương trình nào đặt sĩ số tối đa',
									200,
								) ?? (
									<RankBars
										data={fillData}
										max={100}
									/>
								)}
							</Panel>
						</div>

						<div className={dk.grid2}>
							<Panel
								title='Lượt đăng ký khóa học'
								subtitle='12 tháng gần nhất; cột đậm là tháng hiện tại'
							>
								{panelState(loading, error, !hasTrend, 'Chưa có lượt đăng ký nào trong 12 tháng qua', 200) ?? (
									<ActivityChart
										labels={months.map(monthLabel)}
										series={[{ name: 'Lượt đăng ký', values: trendValues, unit: 'lượt' }]}
										height={220}
										totalLabel='12 tháng'
									/>
								)}
							</Panel>

							<Panel title='Cơ cấu'>
								{panelState(loading, error, traineeShare.length + courseShare.length === 0, undefined, 200) ?? (
									<>
										{traineeShare.length > 0 && (
											<div className={dk.shareGroup}>
												<h3 className={dk.shareGroupTitle}>Học viên theo đối tượng</h3>
												<ShareDonut
													data={traineeShare}
													unit='học viên'
												/>
											</div>
										)}
										{courseShare.length > 0 && (
											<div className={dk.shareGroup}>
												<h3 className={dk.shareGroupTitle}>Khóa học theo trạng thái</h3>
												<ShareDonut
													data={courseShare}
													unit='khóa học'
												/>
											</div>
										)}
									</>
								)}
							</Panel>
						</div>
					</>
				)}
			</Tabs>
		</AdminLayout>
	);
}
