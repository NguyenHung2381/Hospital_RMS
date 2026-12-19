import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ArrowRSvg, BookOpenSvg, CalendarSvg, ClockSvg, DocPlusSvg, LayersSvg } from '@/assets/icons';
import { Badge, Button, Card, EmptyState } from '@/shared/components';
import { daysUntil, formatDateVN } from '@/shared/utils/formatDate';
import { notify } from '@/shared/utils/feedback';
import { CourseCard } from '../../trainee-portal/components/TraineeCards';
import { dateRange as range } from '../../trainee-portal/utils/traineePaths';
import { CourseProgramPicker } from '../../public/components/CourseProgramPicker';
import { registerMyCourse, type MyTraining, type OpenCourse } from '../api/meApi';
import page from '../../trainee-portal/pages/TraineePortal.module.css';
import styles from '../pages/SelfService.module.css';

/**
 * "Khóa học của tôi" — phần học viên dùng chung cho cổng nhân viên (/user/khoa-hoc) và cổng học
 * viên (/hoc-vien/khoa-hoc): 3 nhóm Đang học / Đã kết thúc / Có thể đăng ký (?tab= trên URL), thẻ
 * khóa đang học và thẻ khóa đang mở đăng ký. Mỗi cổng tự quyết khi bấm 1 khóa đang mở đăng ký
 * (onOpenCourse) và đường dẫn trang chi tiết khóa (coursePathOf).
 */

type MyCourseTab = 'current' | 'done' | 'open';
/** ?tab= trên URL của từng nhóm (nhóm "Đang học" = không có ?tab=; giá trị khác, vd ?tab=giang-day
 *  của cổng nhân viên, cũng là "Đang học"). */
const TAB_PARAM: Record<MyCourseTab, string | null> = {
	current: null,
	done: 'hoan-thanh',
	open: 'dang-ky',
};
const tabOf = (v: string | null): MyCourseTab =>
	v === TAB_PARAM.open ? 'open' : v === TAB_PARAM.done ? 'done' : 'current';

export function OpenCourseCard({ course: c, onOpen }: { course: OpenCourse; onOpen: () => void }) {
	// Số ngày còn lại tới hạn đăng ký — ngày lịch giờ VN, dùng chung với các màn khác
	const left = daysUntil(c.enrollment_end_date);
	return (
		<button
			type='button'
			className={styles.openCard}
			onClick={onOpen}
		>
			<div className={styles.openTop}>
				<span className={styles.openIcon}>
					<BookOpenSvg />
				</span>
				{left == null ? (
					<Badge tone='green'>Đang nhận đăng ký</Badge>
				) : left <= 7 ? (
					<Badge tone='amber'>{left <= 0 ? 'Hết hạn hôm nay' : `Còn ${left} ngày`}</Badge>
				) : (
					<Badge tone='green'>Hạn {formatDateVN(c.enrollment_end_date)}</Badge>
				)}
			</div>
			<div className={styles.openName}>{c.name}</div>
			<ul className={styles.openInfo}>
				<li>
					<CalendarSvg />
					{range(c.start_date, c.end_date)}
				</li>
				<li>
					<LayersSvg />
					{c.programs.length > 1
						? `${c.programs.length} chương trình để chọn`
						: (c.program_name ?? 'Chưa chia chương trình')}
				</li>
				{left != null && left <= 7 && (
					<li>
						<ClockSvg />
						Hạn đăng ký {formatDateVN(c.enrollment_end_date)}
					</li>
				)}
			</ul>
			<span className={styles.openCta}>
				Xem chương trình & đăng ký <ArrowRSvg />
			</span>
		</button>
	);
}

// Mở 1 khóa đang tuyển ⇒ xem chi tiết, chọn 1 chương trình rồi gửi đăng ký
export function OpenCourseDetail({
	course,
	onBack,
	onDone,
}: {
	course: OpenCourse;
	onBack: () => void;
	onDone: () => void;
}) {
	const [programId, setProgramId] = useState(course.programs.length === 1 ? course.programs[0].id : '');
	const [saving, setSaving] = useState(false);

	const submit = async () => {
		setSaving(true);
		try {
			await registerMyCourse(course.id, programId || undefined);
			notify.success('Đã gửi đăng ký, vui lòng chờ phòng Đào tạo duyệt.');
			onDone();
		} catch (err) {
			notify.error(err instanceof Error ? err.message : 'Đăng ký thất bại');
			setSaving(false);
		}
	};

	return (
		<Card>
			<Card.Body>
				<CourseProgramPicker
					course={course}
					value={programId}
					onChange={setProgramId}
					onBack={onBack}
					backLabel='Khóa học của tôi'
					footer={
						<Button
							loading={saving}
							disabled={course.programs.length > 0 && !programId}
							onClick={submit}
						>
							Gửi đăng ký
						</Button>
					}
				/>
			</Card.Body>
		</Card>
	);
}

export function MyCourseTabs({
	data,
	onOpenCourse,
	coursePathOf,
}: {
	data: MyTraining;
	onOpenCourse: (c: OpenCourse) => void;
	coursePathOf?: (id: string, tab?: string) => string;
}) {
	const [params, setParams] = useSearchParams();
	const tab = tabOf(params.get('tab'));
	const onTab = (t: MyCourseTab) => {
		const v = TAB_PARAM[t];
		setParams(v ? { tab: v } : {}, { replace: true });
	};
	const enrolled = data.enrolled;
	const done = enrolled.filter((c) => c.display_status === 'completed' || c.display_status === 'cancelled');
	const current = enrolled.filter((c) => !done.includes(c));
	const open = data.open_courses;
	const list = tab === 'done' ? done : current;
	const tabs: { key: MyCourseTab; label: string; count: number }[] = [
		{ key: 'current', label: 'Đang học', count: current.length },
		{ key: 'done', label: 'Đã kết thúc', count: done.length },
		{ key: 'open', label: 'Có thể đăng ký', count: open.length },
	];

	return (
		<>
			<div
				className={page.segment}
				role='tablist'
				aria-label='Nhóm khóa học'
			>
				{tabs.map((t) => (
					<button
						key={t.key}
						type='button'
						role='tab'
						aria-selected={tab === t.key}
						className={`${page.segmentItem} ${tab === t.key ? page.segmentActive : ''}`}
						onClick={() => onTab(t.key)}
					>
						{t.label}
						<span className={page.segmentCount}>{t.count}</span>
					</button>
				))}
			</div>

			{tab === 'open' ? (
				open.length === 0 ? (
					<EmptyState
						icon={<DocPlusSvg />}
						title='Hiện chưa có khóa học nào mở đăng ký'
						// Khóa đang mở mà bạn đã đăng ký không hiện ở đây — nói rõ để khỏi tưởng thiếu khóa
						desc={
							current.length > 0
								? 'Khóa bạn đã đăng ký nằm ở tab Đang học. Khi phòng Đào tạo mở khóa mới, khóa sẽ hiện ở đây.'
								: 'Khi phòng Đào tạo mở khóa mới, khóa sẽ hiện ở đây để bạn đăng ký.'
						}
						action={
							current.length > 0 ? (
								<Button
									variant='secondary'
									onClick={() => onTab('current')}
								>
									Xem khóa đang học
								</Button>
							) : undefined
						}
					/>
				) : (
					<div className={page.courseGrid}>
						{open.map((c) => (
							<OpenCourseCard
								key={c.id}
								course={c}
								onOpen={() => onOpenCourse(c)}
							/>
						))}
					</div>
				)
			) : list.length === 0 ? (
				<EmptyState
					icon={<BookOpenSvg />}
					title={tab === 'done' ? 'Chưa có khóa học nào kết thúc' : 'Bạn chưa tham gia khóa học nào'}
					desc={tab === 'current' && open.length ? 'Chuyển sang tab "Có thể đăng ký" để đăng ký học.' : undefined}
				/>
			) : (
				<div className={page.courseGrid}>
					{list.map((c) => (
						<CourseCard
							key={c.enrollment_id}
							c={c}
							pathOf={coursePathOf}
						/>
					))}
				</div>
			)}
		</>
	);
}
