import { useMemo } from 'react';
import { AlertSvg, BookOpenSvg, ChevRSvg } from '@/assets/icons';
import { SearchInput } from '@/shared/components';
import { foldText } from '@/shared/utils/helper';
import { daysUntil, formatDateOr } from '../../../../shared/utils/formatDate';
import type { PublicCourse } from '../../api/publicApi';
import { CourseProgramPicker } from '../CourseProgramPicker';
import styles from '../../pages/PublicPortal.module.css';
import s from '../../pages/CourseRegisterPublic.module.css';

// Nhiều khóa thì mới cần ô tìm
const SEARCH_FROM = 6;

// Nhãn hạn đăng ký (date null = không giới hạn ⇒ không hiện)
function DeadlineTag({ date }: { date: string | null }) {
	const left = daysUntil(date);
	if (left == null || left < 0) return null;
	const soon = left <= 7;
	return (
		<span className={`${s.tag} ${soon ? s.tagWarn : ''}`}>
			{left === 0 ? 'Hết hạn hôm nay' : soon ? `Còn ${left} ngày` : `Hạn ĐK ${formatDateOr(date)}`}
		</span>
	);
}

interface Props {
	courses: PublicCourse[];
	loading: boolean;
	loadError: string;
	/** Link ?khoa=… trỏ tới khóa không còn mở đăng ký */
	linkMissing: boolean;
	course: PublicCourse | undefined;
	programId: string;
	query: string;
	onQuery: (q: string) => void;
	onPickCourse: (c: PublicCourse | null) => void;
	onPickProgram: (id: string) => void;
	error?: string;
	/** Cách gọi 1 khóa: trang đăng ký thực hành dùng 'đợt' (đợt thực hành) */
	noun?: 'khóa' | 'đợt';
}

// Bước 1: chọn khóa học, rồi chương trình trong khóa
export function StepCourse({
	courses,
	loading,
	loadError,
	linkMissing,
	course,
	programId,
	query,
	onQuery,
	onPickCourse,
	onPickProgram,
	error,
	noun = 'khóa',
}: Props) {
	const full = noun === 'đợt' ? 'đợt thực hành' : 'khóa học';
	const Full = full[0].toUpperCase() + full.slice(1);
	const visibleCourses = useMemo(() => {
		const q = foldText(query.trim());
		if (!q) return courses;
		return courses.filter((c) =>
			foldText(`${c.name} ${c.program_name ?? ''} ${c.programs.map((p) => p.name).join(' ')}`).includes(q),
		);
	}, [courses, query]);

	return (
		<div id='f-course'>
			{linkMissing && !course && !loading && (
				<div
					className={s.linkNotice}
					role='status'
				>
					<AlertSvg />
					<span>
						{Full} trong link bạn mở đã hết hạn hoặc không còn nhận đăng ký.
						{courses.length > 0 && ` Bạn có thể chọn một ${noun} khác đang mở bên dưới.`}
					</span>
				</div>
			)}
			{course ? (
				<CourseProgramPicker
					course={course}
					value={programId}
					onChange={onPickProgram}
					onBack={() => onPickCourse(null)}
					backLabel={courses.length > 1 ? `Chọn ${noun} khác` : `Xem danh sách ${noun}`}
					external
				/>
			) : loading ? (
				<div className={styles.emptyNotice}>Đang tải danh sách {full}...</div>
			) : loadError ? (
				<div className={styles.emptyNotice}>{loadError}</div>
			) : courses.length === 0 ? (
				<div className={styles.emptyNotice}>Hiện chưa có {full} nào đang mở đăng ký.</div>
			) : (
				<>
					{courses.length >= SEARCH_FROM && (
						<div className={s.courseToolbar}>
							<SearchInput
								value={query}
								onChange={onQuery}
								placeholder={`Tìm ${full}, chương trình...`}
							/>
						</div>
					)}
					<div
						className={s.courseGrid}
						role='group'
						aria-label={`Danh sách ${full}`}
					>
						{visibleCourses.map((c) => (
							<button
								type='button'
								key={c.id}
								className={s.courseItem}
								onClick={() => onPickCourse(c)}
							>
								<span className={s.courseIcon}>
									<BookOpenSvg />
								</span>
								<span className={s.courseBody}>
									<span className={s.courseTitle}>{c.name}</span>
									<span className={s.courseSub}>
										{c.programs.length > 1
											? `${c.programs.length} chương trình để chọn`
											: (c.programs[0]?.name ?? c.program_name ?? 'Chương trình chưa xác định')}
									</span>
									<span className={s.courseTags}>
										{c.start_date && <span className={s.tag}>Khai giảng {formatDateOr(c.start_date)}</span>}
										<DeadlineTag date={c.enrollment_end_date} />
									</span>
								</span>
								<span className={s.courseArrow}>
									<ChevRSvg />
								</span>
							</button>
						))}
					</div>
					{visibleCourses.length === 0 && <div className={styles.emptyNotice}>
							Không có {full} khớp "{query}".
						</div>}
				</>
			)}
			{error && (
				<div
					className={`${s.fieldError} ${s.blockError}`}
					role='alert'
				>
					{error}
				</div>
			)}
		</div>
	);
}
