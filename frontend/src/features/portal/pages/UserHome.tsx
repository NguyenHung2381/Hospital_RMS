import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import PortalHomeHeader from '@/shared/components/PortalHomeHeader';
import {
	ActivitySvg,
	BadgeSvg,
	BellSvg,
	BookOpenSvg,
	BuildingSvg,
	CalendarSvg,
	ChevRSvg,
	ClipboardSvg,
	ClockSvg,
	DocPlusSvg,
	DocSvg,
	MailSvg,
	QrSvg,
	SendSvg,
	UserSvg,
	UsersSvg,
} from '@/assets/icons';
import UserLayout from '../../../layouts/UserLayout';
import { useUserPageGate } from '../../../layouts/UserLayout/usePageGate';
import { Badge, ErrorState, InlineLoading } from '@/shared/components';
import { formatDateRange, formatDateVN, todayVN } from '@/shared/utils/formatDate';
import { DISPLAY_STATUS_CFG, ENROLLMENT_STATUS_CFG } from '../../course/types/course.type';
import { CmeCycleProgress } from '../../seminar/components/CmeCycleProgress';
import { CME_CYCLE_STATUS, formatDaysLeft, formatHours } from '../../seminar/utils/cmeCycle';
import { HomeTasksCard } from '../components/HomeTasksCard';
import { useHomeOverview, type HomeEvent } from '../hooks/useHomeOverview';
import { ROLE_LABELS, STATUS_LABELS, useUserHome } from '../hooks/useUserHome';
import styles from './UserHome.module.css';

const WEEKDAY = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const WEEKDAY_FULL = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const EVENT_KIND: Record<HomeEvent['kind'], { label: string; tone: 'teal' | 'blue' | 'amber' }> = {
	learning: { label: 'Học', tone: 'teal' },
	teaching: { label: 'Giảng dạy', tone: 'blue' },
	hospital: { label: 'Tập huấn', tone: 'amber' },
};

/** "Hôm nay", "Ngày mai" hoặc "T5, 10/12" cho ngày YYYY-MM-DD (giờ VN). */
function dayLabel(iso: string, today: string): string {
	const [y, m, d] = iso.split('-').map(Number);
	const diff = Math.round((Date.UTC(y, m - 1, d) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
	if (diff === 0) return 'Hôm nay';
	if (diff === 1) return 'Ngày mai';
	return `${WEEKDAY[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}`;
}

const hhmm = (t: string | null) => (t ? t.slice(0, 5) : null);
function timeRange(e: HomeEvent): string | null {
	const a = hhmm(e.start);
	const b = hhmm(e.end);
	return a && b ? `${a} – ${b}` : a;
}

/** Khung thẻ chung của trang: tiêu đề + số đếm + liên kết "Xem tất cả". */
function HomeCard({
	icon,
	title,
	count,
	to,
	linkLabel = 'Xem tất cả',
	children,
}: {
	icon: ReactNode;
	title: string;
	count?: number;
	to?: string;
	linkLabel?: string;
	children: ReactNode;
}) {
	return (
		<section className={styles.card}>
			<div className={styles.cardHeader}>
				<div className={styles.cardTitleWrap}>
					<h3 className={styles.cardTitle}>
						{icon}
						{title}
					</h3>
					{count != null && <span className={styles.badgeCount}>{count}</span>}
				</div>
				{to && (
					<Link
						to={to}
						className={styles.cardLink}
					>
						{linkLabel}
						<ChevRSvg />
					</Link>
				)}
			</div>
			{children}
		</section>
	);
}

function CardEmpty({ children }: { children: ReactNode }) {
	return <p className={styles.cardEmpty}>{children}</p>;
}

export default function UserHome() {
	const d = useUserHome();
	// Phân hệ tắt ở Cấu hình hệ thống hoặc mục bị ẩn ở "Menu hiển thị" ⇒ ẩn khối / lối tắt
	// dẫn vào đó, khớp đúng menu bên trái (trang bị ẩn mở ra cũng bị chặn).
	const { modules: mods, hiddenMenus } = useUserPageGate();
	const shows = (key: string, module?: keyof typeof mods) => (!module || mods[module]) && !hiddenMenus.has(key);
	const o = useHomeOverview(mods);
	const today = todayVN();

	const showTopics = shows('myTopics', 'research');
	const showCourses = shows('myTraining', 'training');
	const showCme = shows('myCme', 'seminar');
	const showHospital = shows('myHospitalTrainings', 'seminar');
	const showSchedule = showCourses || showHospital;
	const next = showSchedule ? o.events[0] : undefined;
	const cycle = showCme ? o.cycle : null;

	// ── Đang mở đăng ký: đợt NCKH, khóa học, buổi tập huấn ──
	const openRows: { key: string; icon: ReactNode; title: string; meta: ReactNode; action: ReactNode }[] = [];
	if (showTopics && d.activeRound) {
		openRows.push({
			key: 'round',
			icon: <DocSvg />,
			title: d.activeRound.name,
			meta: (
				<>
					{d.deadline && `${d.deadline.label}: ${d.deadline.date}`}
					{d.daysRemaining !== null && (
						<span className={styles.daysLeftPill}>
							{d.daysRemaining > 0
								? `Còn ${d.daysRemaining} ngày`
								: d.daysRemaining === 0
									? 'Hôm nay là hạn cuối'
									: 'Đã quá hạn'}
						</span>
					)}
				</>
			),
			action: d.canRegisterTopic ? (
				<Link
					to='/user/register-topic'
					className={styles.openBtn}
				>
					<DocPlusSvg />
					Đăng ký đề tài
				</Link>
			) : !d.canCreateTopic && !d.topics.length ? (
				// Vai trò không được đăng ký đề tài và chưa có đề tài nào: "Xem" chỉ dẫn tới trang trống
				<span className={styles.openNote}>Chủ nhiệm đề tài đăng ký</span>
			) : (
				<Link
					to='/user/my-topics'
					className={styles.openLink}
				>
					Xem
				</Link>
			),
		});
	}
	if (showCourses && o.openCourses.length > 0) {
		const first = o.openCourses[0];
		openRows.push({
			key: 'courses',
			icon: <BookOpenSvg />,
			title: `${o.openCourses.length} khóa học đang nhận đăng ký`,
			meta:
				o.openCourses.length === 1
					? `${first.name}${first.enrollment_end_date ? ` · hạn ${formatDateVN(first.enrollment_end_date)}` : ''}`
					: o.openCourses
							.slice(0, 2)
							.map((c) => c.name)
							.join(' · ') + (o.openCourses.length > 2 ? '…' : ''),
			action: (
				<Link
					to='/user/khoa-hoc'
					className={styles.openLink}
				>
					Xem
				</Link>
			),
		});
	}
	if (showHospital && o.openHospital.length > 0) {
		const first = o.openHospital[0];
		openRows.push({
			key: 'hospital',
			icon: <CalendarSvg />,
			title: `${o.openHospital.length} buổi tập huấn mở đăng ký`,
			meta: `${first.title}${first.start_date ? ` · ${formatDateVN(first.start_date)}` : ''}${o.openHospital.length > 1 ? '…' : ''}`,
			action: (
				<Link
					to='/user/tap-huan'
					className={styles.openLink}
				>
					Xem
				</Link>
			),
		});
	}
	const showOpen = showTopics || showCourses || showHospital;

	// ── Thẻ số liệu: mỗi phân hệ 1 thẻ, mở đúng trang của nó ──
	const cmeWarn = cycle && (cycle.status === 'at_risk' || cycle.status === 'overdue_window');
	const stats: { key: string; to: string; icon: ReactNode; tone: string; value: ReactNode; label: string; attention?: boolean; pill?: string }[] = [];
	if (showTopics)
		stats.push({
			key: 'topics',
			to: '/user/my-topics?tab=approved',
			icon: <DocSvg />,
			tone: styles.iconGreen,
			value: d.loading ? '—' : d.inProgressCount,
			label: 'Đề tài đang thực hiện',
		});
	if (showCourses)
		stats.push({
			key: 'courses',
			to: '/user/khoa-hoc',
			icon: <BookOpenSvg />,
			tone: styles.iconBlue,
			value: o.loading ? '—' : o.activeCourses.length,
			label: 'Khóa học đang theo',
		});
	if (showCme)
		stats.push({
			key: 'cme',
			to: '/user/cme',
			icon: <BadgeSvg />,
			tone: cmeWarn ? styles.iconAmber : styles.iconGreen,
			value: cycle ? `${formatHours(cycle.earned)}/${formatHours(cycle.required)}` : '—',
			label: 'Giờ tín chỉ CME trong chu kỳ',
		});
	stats.push({
		key: 'notif',
		to: '/user/notifications',
		icon: <BellSvg />,
		tone: d.unreadCount > 0 ? styles.iconAttention : styles.iconGray,
		value: d.loading ? '—' : d.unreadCount,
		label: 'Thông báo mới',
		// Hồng chỉ khi có thông báo đang chờ bạn đọc
		attention: d.unreadCount > 0,
		pill: d.unreadCount > 0 ? 'Chưa đọc' : undefined,
	});

	// ── Thao tác nhanh: chỉ việc chung (mỗi phân hệ đã có khối riêng ở trên) ──
	const actions = [
		shows('attendanceCheckIn') && {
			key: 'qr',
			to: '/user/diem-danh',
			icon: <QrSvg />,
			tone: 'var(--tone-teal-bg)',
			fg: 'var(--tone-teal-fg)',
			name: 'Quét QR điểm danh',
			desc: 'Buổi học, tập huấn, hội thảo',
		},
		{
			key: 'sign',
			to: '/user/trinh-ky',
			icon: <SendSvg />,
			tone: 'var(--tone-blue-bg)',
			fg: 'var(--tone-blue-fg)',
			name: 'Hồ sơ trình ký',
			desc: 'Tạo và theo dõi hồ sơ trình ký',
		},
		shows('surveys', 'survey') && {
			key: 'survey',
			to: '/user/khao-sat',
			icon: <ClipboardSvg />,
			tone: 'var(--tone-amber-bg)',
			fg: 'var(--tone-amber-fg)',
			name: 'Khảo sát',
			desc: 'Phiếu khảo sát đang mở cho bạn',
		},
		{
			key: 'profile',
			to: '/user/profile',
			icon: <UserSvg />,
			tone: 'var(--tone-gray-bg)',
			fg: 'var(--tone-gray-fg)',
			name: 'Hồ sơ cá nhân',
			desc: 'Thông tin tài khoản, chữ ký số',
		},
	].filter((a): a is Exclude<typeof a, false> => !!a);

	const recentTopics = d.recentTopics.slice(0, 3);

	return (
		<UserLayout
			pageTitle={undefined}
			userName={d.fullName}
			userRole={d.roleName}
			userInitials={d.initials}
		>
			<div className={styles.homeContainer}>
				<PortalHomeHeader
					label='Cổng nhân viên'
					title={d.fullName || 'Trang cá nhân'}
					detail={[d.dept, d.roleName].filter(Boolean).join(' · ')}
				>
					{/* Việc gần nhất trong lịch (học / giảng / tập huấn) — không còn chỉ là đợt NCKH */}
					{next ? (
						<>
							<p>Lịch gần nhất</p>
							<h2>{next.title}</h2>
							<div className={styles.roundDeadlineContainer}>
								<span className={styles.roundDeadlineText}>
									<CalendarSvg />
									{[dayLabel(next.date, today), timeRange(next), next.place].filter(Boolean).join(' · ')}
								</span>
								<span className={styles.daysLeftPill}>{EVENT_KIND[next.kind].label}</span>
							</div>
						</>
					) : (
						// Không có lịch: vẫn cho băng đầu trang 1 thông tin hữu ích thay vì để trống
						<>
							<p>Hôm nay</p>
							<h2>
								{WEEKDAY_FULL[new Date(`${today}T00:00:00Z`).getUTCDay()]}, {formatDateVN(today)}
							</h2>
							{showSchedule && !o.loading && (
								<span className={styles.roundDeadlineText}>
									<CalendarSvg />
									Không có lịch học, giảng dạy hay tập huấn sắp tới
								</span>
							)}
						</>
					)}
				</PortalHomeHeader>

				{/* Việc đang chờ bạn — đứng trên số liệu, ẩn khi không có việc */}
				<HomeTasksCard />

				<section
					className={styles.statsGrid}
					style={{ ['--stat-cols' as string]: stats.length }}
					aria-label='Thống kê tổng quan'
				>
					{stats.map((s) => (
						<Link
							key={s.key}
							to={s.to}
							className={`${styles.statCard}${s.attention ? ` ${styles.statAttention}` : ''}`}
						>
							<div className={styles.statTopRow}>
								<div className={`${styles.statIconBox} ${s.tone}`}>{s.icon}</div>
								{s.pill && <span className={styles.statPill}>{s.pill}</span>}
							</div>
							<div className={styles.statBottomRow}>
								<div className={styles.statData}>
									<div className={styles.statValue}>{s.value}</div>
									<div className={styles.statLabel}>{s.label}</div>
								</div>
								<ChevRSvg className={styles.statArrow} />
							</div>
						</Link>
					))}
				</section>

				<div className={styles.contentGrid}>
					<div className={styles.leftColumn}>
						{showSchedule && (
							<HomeCard
								icon={<CalendarSvg className={styles.cardHeaderIcon} />}
								title='Lịch sắp tới'
								count={o.loading ? undefined : o.events.length}
								to={showCourses ? '/user/khoa-hoc' : '/user/tap-huan'}
							>
								{o.loading ? (
									<div className={styles.cardLoading}>
										<InlineLoading label='Đang tải lịch…' />
									</div>
								) : o.events.length === 0 ? (
									<CardEmpty>Không có buổi học, giảng dạy hay tập huấn nào sắp tới.</CardEmpty>
								) : (
									<ul className={styles.eventList}>
										{o.events.slice(0, 5).map((e) => {
											const [, m, day] = e.date.split('-');
											const k = EVENT_KIND[e.kind];
											return (
												<li key={e.key}>
													<Link
														to={e.to}
														className={styles.eventItem}
													>
														<span
															className={`${styles.eventDate} ${e.date === today ? styles.eventToday : ''}`}
															aria-hidden='true'
														>
															<span className={styles.eventDay}>{day}</span>
															<span className={styles.eventMonth}>Th{Number(m)}</span>
														</span>
														<span className={styles.eventBody}>
															<span className={styles.eventTitle}>{e.title}</span>
															<span className={styles.eventMeta}>
																<span>{dayLabel(e.date, today)}</span>
																{timeRange(e) && (
																	<span>
																		<ClockSvg />
																		{timeRange(e)}
																	</span>
																)}
																{e.place && (
																	<span>
																		<BuildingSvg />
																		{e.place}
																	</span>
																)}
																{e.sub && <span className={styles.eventSub}>{e.sub}</span>}
															</span>
														</span>
														<Badge tone={k.tone}>{k.label}</Badge>
													</Link>
												</li>
											);
										})}
									</ul>
								)}
							</HomeCard>
						)}

						{showCourses && (
							<HomeCard
								icon={<BookOpenSvg className={styles.cardHeaderIcon} />}
								title='Khóa học của tôi'
								count={o.loading ? undefined : o.courses.length}
								to='/user/khoa-hoc'
							>
								{o.loading ? (
									<div className={styles.cardLoading}>
										<InlineLoading label='Đang tải khóa học…' />
									</div>
								) : o.courses.length === 0 ? (
									<CardEmpty>
										Bạn chưa ghi danh khóa học nào.{' '}
										{o.openCourses.length > 0 && <Link to='/user/khoa-hoc?tab=dang-ky'>Xem khóa đang mở đăng ký</Link>}
									</CardEmpty>
								) : (
									<ul className={styles.rowList}>
										{o.courses.slice(0, 4).map((c) => {
											const st =
												c.enrollment_status === 'approved'
													? DISPLAY_STATUS_CFG[c.display_status]
													: { ...ENROLLMENT_STATUS_CFG[c.enrollment_status], tone: 'amber' as const };
											const dates = c.is_rolling ? formatDateRange(c.practice_start, c.practice_end) : formatDateRange(c.start_date, c.end_date);
											return (
												<li key={c.enrollment_id}>
													<Link
														to={`/user/khoa-hoc/${encodeURIComponent(c.id)}`}
														className={styles.rowItem}
													>
														<span className={styles.rowBody}>
															<span className={styles.rowTitle}>{c.name}</span>
															<span className={styles.rowMeta}>
																{[
																	c.program_name,
																	dates,
																	c.session_count > 0 ? `Đã học ${c.attended_count}/${c.session_count} buổi` : null,
																]
																	.filter(Boolean)
																	.join(' · ')}
															</span>
														</span>
														<Badge tone={st.tone}>{st.label}</Badge>
													</Link>
												</li>
											);
										})}
									</ul>
								)}
								{o.teachingCount > 0 && (
									<Link
										to='/user/khoa-hoc'
										className={styles.cardFootLink}
									>
										<UsersSvg />
										Bạn đang giảng dạy {o.teachingCount} khóa
										<ChevRSvg />
									</Link>
								)}
							</HomeCard>
						)}

						{showTopics && (
							<HomeCard
								icon={<DocSvg className={styles.cardHeaderIcon} />}
								title='Đề tài của tôi'
								count={d.loading ? undefined : d.topics.length}
								to='/user/my-topics'
							>
								{d.loading ? (
									<div className={styles.cardLoading}>
										<InlineLoading label='Đang tải danh sách đề tài…' />
									</div>
								) : d.error ? (
									<ErrorState
										desc={d.error}
										onRetry={d.refreshData}
									/>
								) : recentTopics.length === 0 ? (
									<CardEmpty>
										Bạn chưa tham gia đề tài nghiên cứu nào.{' '}
										{d.canRegisterTopic && <Link to='/user/register-topic'>Đăng ký đề tài mới</Link>}
									</CardEmpty>
								) : (
									<div className={styles.topicList}>
										{recentTopics.map((t) => {
											const s = STATUS_LABELS[t.status] ?? {
												label: t.status,
												color: 'var(--tone-gray-fg)',
												bg: 'var(--tone-gray-bg)',
												border: 'var(--color-gray-300)',
											};
											const role = t.my_role ? ROLE_LABELS[t.my_role] : null;
											// Chỉ hiện tiến độ khi có số thật
											const progress = typeof t.progress === 'number' ? t.progress : null;
											return (
												<Link
													key={t.id}
													to={`/user/my-topics/${t.id}`}
													state={{ topic: t }}
													className={styles.topicItem}
												>
													<div className={styles.topicHeaderRow}>
														<div className={styles.topicBadgesLeft}>
															<span className={styles.topicCodeBadge}>{t.id}</span>
															{role && (
																<span
																	className={styles.topicRoleBadge}
																	style={{ background: role.bg, color: role.color }}
																>
																	{role.label}
																</span>
															)}
														</div>
														<span
															className={styles.topicStatusBadge}
															style={{ color: s.color, background: s.bg, borderColor: s.border }}
														>
															<span
																className={styles.statusDot}
																style={{ background: s.color }}
															/>
															{s.label}
														</span>
													</div>
													<div
														className={styles.topicTitle}
														title={t.title}
													>
														{t.title}
													</div>
													<div className={styles.topicMetaRow}>
														{t.round_name && (
															<span className={styles.topicMetaItem}>
																<CalendarSvg />
																{t.round_name}
															</span>
														)}
														<span className={styles.topicMetaItem}>
															<UsersSvg />
															{t.member_count ?? 1} thành viên
														</span>
														{progress != null && (
															<span className={styles.topicMetaItem}>Tiến độ {progress}%</span>
														)}
													</div>
												</Link>
											);
										})}
									</div>
								)}
							</HomeCard>
						)}
					</div>

					<div className={styles.rightColumn}>
						{showOpen && (
							<HomeCard
								icon={<DocPlusSvg className={styles.cardHeaderIcon} />}
								title='Đang mở đăng ký'
							>
								{(o.loading || d.loading) && openRows.length === 0 ? (
									<div className={styles.cardLoading}>
										<InlineLoading label='Đang tải…' />
									</div>
								) : openRows.length === 0 ? (
									<CardEmpty>Hiện chưa có đợt đề tài, khóa học hay buổi tập huấn nào mở đăng ký.</CardEmpty>
								) : (
									<ul className={styles.rowList}>
										{openRows.map((r) => (
											<li
												key={r.key}
												className={styles.openRow}
											>
												<span className={styles.openIcon}>{r.icon}</span>
												<span className={styles.rowBody}>
													<span className={styles.rowTitle}>{r.title}</span>
													<span className={styles.rowMeta}>{r.meta}</span>
												</span>
												{r.action}
											</li>
										))}
									</ul>
								)}
							</HomeCard>
						)}

						{cycle && (
							<HomeCard
								icon={<BadgeSvg className={styles.cardHeaderIcon} />}
								title='Tín chỉ CME'
								to='/user/cme'
								linkLabel='Chi tiết'
							>
								<div className={styles.cmeBody}>
									<div className={styles.cmeTop}>
										<CmeCycleProgress
											earned={cycle.earned}
											required={cycle.required}
											status={cycle.status}
										/>
										<Badge tone={CME_CYCLE_STATUS[cycle.status].tone}>{CME_CYCLE_STATUS[cycle.status].label}</Badge>
									</div>
									<dl className={styles.cmeFacts}>
										<div>
											<dt>Chu kỳ</dt>
											<dd>
												{formatDateVN(cycle.cycle_start)} – {formatDateVN(cycle.cycle_end)}
											</dd>
										</div>
										<div>
											<dt>Còn thiếu</dt>
											<dd>{cycle.missing > 0 ? `${formatHours(cycle.missing)} giờ` : 'Đã đủ'}</dd>
										</div>
										<div>
											<dt>Còn lại</dt>
											<dd>{formatDaysLeft(cycle.days_left, cycle.basis)}</dd>
										</div>
									</dl>
								</div>
							</HomeCard>
						)}

						<HomeCard
							icon={<ActivitySvg className={styles.cardHeaderIcon} />}
							title='Thao tác nhanh'
						>
							<div className={styles.actionList}>
								{actions.map((a) => (
									<Link
										key={a.key}
										to={a.to}
										className={styles.actionBtn}
									>
										<div
											className={styles.actionIcon}
											style={{ background: a.tone, color: a.fg }}
										>
											{a.icon}
										</div>
										<div className={styles.actionText}>
											<div className={styles.actionName}>{a.name}</div>
											<div className={styles.actionDesc}>{a.desc}</div>
										</div>
										<ChevRSvg className={styles.actionArrow} />
									</Link>
								))}
							</div>
						</HomeCard>

						<section className={styles.contactBox}>
							<div className={styles.contactHeader}>
								<BuildingSvg />
								Ban QL Khoa học & Đào tạo
							</div>
							<div className={styles.contactDetails}>
								<div className={styles.contactItem}>
									<MailSvg />
									<span>Email: nckh@bvdanghean.vn</span>
								</div>
							</div>
						</section>
					</div>
				</div>
			</div>
		</UserLayout>
	);
}
