import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRSvg, CalendarSvg, CopySvg, EditSvg, MoreVSvg, QrSvg, TrashSvg } from '@/assets/icons';
import { ActionMenu } from '@/shared/components/ActionMenu';
import { formatDateRange } from '@/shared/utils';
import { DISPLAY_STATUS_CFG, type Course } from '../types/course.type';
import { courseReviewLink } from '../utils/courseLinks';
import ProgramTags from './ProgramTags';
import styles from './CourseCards.module.css';

const range = formatDateRange;

/** Lưới thẻ khóa học — mỗi thẻ là 1 khóa, bấm để vào trang làm việc của khóa.
 *  Ngoài thẻ chỉ để Chia sẻ (khóa công khai); Sửa / Nhân bản / Xóa gom vào menu "…". */
export function CourseCards({
	items,
	practice,
	onOpen,
	onEdit,
	onDelete,
	onShareLink,
	onClone,
	empty,
}: {
	items: Course[];
	/** Đợt thực hành GPHN — nhãn thao tác gọi là "đợt" */
	practice?: boolean;
	onOpen: (c: Course) => void;
	onEdit: (c: Course) => void;
	onDelete: (c: Course) => void;
	/** Mở link + QR đăng ký (chỉ khóa đăng ký công khai) */
	onShareLink?: (c: Course) => void;
	/** Nhân bản khóa (mở form thêm mới điền sẵn) */
	onClone?: (c: Course) => void;
	/** Hiện khi không có thẻ nào (chưa có dữ liệu / lọc không ra) */
	empty: ReactNode;
}) {
	if (!items.length) return <>{empty}</>;
	const noun = practice ? 'đợt' : 'khóa';
	return (
		<div className={styles.grid}>
			{items.map((c) => {
				const cfg = DISPLAY_STATUS_CFG[c.display_status];
				return (
					<article
						key={c.id}
						className={styles.card}
						style={{ ['--accent' as string]: cfg.color }}
					>
						<button
							type='button'
							className={styles.open}
							onClick={() => onOpen(c)}
							aria-label={`Mở ${noun} ${c.name}`}
						/>
						<div className={styles.top}>
							<span
								className={styles.status}
								style={{ background: cfg.bg, color: cfg.color }}
							>
								{cfg.label}
							</span>
							<span className={styles.tools}>
								{onShareLink && c.is_public_registration && (
									<button
										type='button'
										title={`Chia sẻ ${noun} này`}
										aria-label={`Chia sẻ link đăng ký ${noun} ${c.name}`}
										onClick={() => onShareLink(c)}
									>
										<QrSvg />
									</button>
								)}
								<ActionMenu
									label={`Thao tác với ${noun} ${c.name}`}
									items={[
										{ key: 'edit', icon: <EditSvg width={14} />, label: 'Sửa thông tin' },
										...(onClone
											? [{ key: 'clone', icon: <CopySvg width={14} />, label: `Nhân bản ${noun}` }]
											: []),
										{ type: 'divider' as const },
										{ key: 'delete', icon: <TrashSvg width={14} />, label: `Xóa ${noun}`, danger: true },
									]}
									onSelect={(key) =>
										key === 'edit' ? onEdit(c) : key === 'clone' ? onClone?.(c) : onDelete(c)
									}
								>
									<button
										type='button'
										title='Thao tác khác'
										aria-label={`Thao tác khác: ${c.name}`}
									>
										<MoreVSvg />
									</button>
								</ActionMenu>
							</span>
						</div>
						<h3 className={styles.name}>{c.name}</h3>
						<div className={styles.date}>
							<CalendarSvg />
							{c.is_rolling ? 'Mở liên tục — mỗi học viên có lịch riêng' : (range(c.start_date, c.end_date) ?? 'Chưa đặt ngày học')}
						</div>
						<div className={styles.programs}>
							<ProgramTags names={c.program_names} />
						</div>
						<div className={styles.stats}>
							<span>
								<strong>{c.approved_count}</strong> học viên
							</span>
							{c.pending_count > 0 ? (
								<Link
									className={styles.pending}
									to={courseReviewLink(c.id)}
									aria-label={`Duyệt ${c.pending_count} đăng ký của ${c.name}`}
								>
									<strong>{c.pending_count}</strong> chờ duyệt
								</Link>
							) : (
								<span>
									<strong>0</strong> chờ duyệt
								</span>
							)}
							{c.waitlisted_count > 0 && (
								<span>
									<strong>{c.waitlisted_count}</strong> danh sách chờ
								</span>
							)}
						</div>
						<div className={styles.foot}>
							<span className={c.enrollment_open ? styles.open1 : styles.closed}>
								{c.enrollment_open ? 'Đang nhận đăng ký' : 'Đã đóng đăng ký'}
								{c.is_public_registration ? ' · công khai' : ''}
							</span>
							<span className={styles.cta}>
								Mở {noun} <ArrowRSvg />
							</span>
						</div>
					</article>
				);
			})}
		</div>
	);
}
