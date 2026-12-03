import { Link, useLocation } from 'react-router-dom';
import React, { useEffect, useState } from 'react';
import { ApproveSvg, BellSvg, CheckCircleSvg, DocSvg, FilterSvg, InfoSvg, WarnSvg, RefreshSvg } from '@/assets/icons';
import { Button, EmptyState, Pagination } from '@/shared/components';
import { usePermission } from '@/shared/hooks/usePermission';
import UserLayout from '../../../layouts/UserLayout';
import { getStoredUser } from '../../../shared/utils/storage';
import type { StoredUser } from '../../../shared/utils/storage';
import {
	getNotifications,
	markAllNotificationsRead,
	markNotificationRead,
} from '../api/notificationApi';
import type { Notification } from '../api/notificationApi';
import { NOTIF_TYPES } from '../types/notification.type';
import type { NotifCategory } from '../types/notification.type';
import { categoryTypeFilter, toNotif } from '../utils/notifUtils';
import styles from './UserNotifications.module.css';

const LIMIT = 15;

export default function UserNotifications() {
	const user = getStoredUser<StoredUser>();

	const [tab, setTab] = useState<'all' | 'unread'>('all');
	const [filterCategory, setFilterCategory] = useState<NotifCategory | ''>('');
	const [page, setPage] = useState(1);

	const [items, setItems] = useState<Notification[]>([]);
	const [total, setTotal] = useState(0);
	const [loading, setLoading] = useState(false);
	const [loadError, setLoadError] = useState('');
	const [reloadKey, setReloadKey] = useState(0);
	const [markingAll, setMarkingAll] = useState(false);

	useEffect(() => {
		let cancelled = false;
		queueMicrotask(async () => {
			if (cancelled) return;
			setLoading(true);
			setLoadError('');
			try {
				// Lọc danh mục ở server: lọc trên 15 mục của trang hiện tại thì mục thuộc
				// danh mục nằm ở trang sau không hiện, còn số trang vẫn theo tổng chưa lọc
				const res = await getNotifications({
					page,
					limit: LIMIT,
					unread_only: tab === 'unread' ? true : undefined,
					...(filterCategory ? categoryTypeFilter(filterCategory) : {}),
				});
				if (!cancelled) {
					setItems(res.data);
					setTotal(res.pagination.total);
				}
			} catch (err) {
				// Bỏ danh sách cũ: để lại thì nó nằm dưới tab/trang/bộ lọc mới như thể là kết quả
				if (!cancelled) {
					setItems([]);
					setTotal(0);
					setLoadError(err instanceof Error && err.message ? err.message : 'Không tải được thông báo');
				}
			} finally {
				if (!cancelled) setLoading(false);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [page, tab, filterCategory, reloadKey]);

	const handleMarkOne = async (id: string) => {
		const item = items.find((n) => n.id === id);
		if (!item || item.is_read) return;
		setItems((prev) =>
			prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)),
		);
		try {
			await markNotificationRead(id);
		} catch {
			setItems((prev) =>
				prev.map((n) => (n.id === id ? { ...n, is_read: false } : n)),
			);
		}
	};

	const handleMarkAll = async () => {
		setMarkingAll(true);
		try {
			await markAllNotificationsRead();
			setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
		} catch {
			// ignore
		} finally {
			setMarkingAll(false);
		}
	};

	const totalPages = Math.ceil(total / LIMIT);
	const unreadCount = items.filter((n) => !n.is_read).length;

	const iconMap: Record<NotifCategory, { el: React.ReactNode; cls: string }> = {
		approval: { el: <ApproveSvg />, cls: styles.iconApproval },
		topic: { el: <DocSvg />, cls: styles.iconTopic },
		system: { el: <InfoSvg />, cls: styles.iconSystem },
		warning: { el: <WarnSvg />, cls: styles.iconWarning },
	};

	const categoryLabel: Record<NotifCategory, string> = {
		approval: 'Phê duyệt',
		topic: 'Đề tài',
		system: 'Hệ thống',
		warning: 'Cảnh báo',
	};

	const typeLabel = (t: string) =>
		NOTIF_TYPES.find((x) => x.value === t)?.label ?? t;
	// Thực hành GPHN (nhắc chuyển khoa, hoàn thành): phòng Đào tạo mở thẳng hồ sơ / danh sách lọc sẵn;
	// người không có quyền xem khóa học (khoa, NHD, học viên) chỉ đọc nội dung
	const canOpenPractice = usePermission().has('courses:read');
	const { pathname } = useLocation();
	const practiceLink = (n: Notification) =>
		!canOpenPractice
			? null
			: n.ref_type === 'practice_record' && n.ref_id
				? { to: `/admin/practice-records/${encodeURIComponent(n.ref_id)}`, label: 'Mở hồ sơ thực hành' }
				: n.ref_type === 'practice_board'
					? { to: '/admin/practice-records?phase=switch', label: 'Xem học viên sắp chuyển khoa' }
					: n.ref_type === 'practice_completed'
						? { to: '/admin/practice-records?stage=completed', label: 'Xem học viên đã hoàn thành' }
						: null;

	// Đề tài / khóa học: mở thẳng trang của người nhận. Loại khác không có trang ở cổng này
	// thì không hiện gì (trước đây hiện mã thô kiểu "topic: 123").
	const inTraineePortal = pathname.startsWith('/hoc-vien');
	const refLink = (n: Notification) =>
		!n.ref_id
			? null
			: n.ref_type === 'topic' && !inTraineePortal
				? { to: `/user/my-topics/${encodeURIComponent(n.ref_id)}`, label: 'Mở đề tài' }
				: n.ref_type === 'course'
					? { to: `${inTraineePortal ? '/hoc-vien' : '/user'}/khoa-hoc/${encodeURIComponent(n.ref_id)}`, label: 'Mở khóa học' }
					: null;

	return (
		<UserLayout
			pageTitle='Thông báo'
			pageSubtitle='Tất cả thông báo của bạn'
			userName={user?.full_name}
			userRole={user?.role}
		>
			<div className={styles.container}>
				{/* Toolbar */}
				<div className={styles.toolbar}>
					<div className={styles.tabs}>
						{(['all', 'unread'] as const).map((t) => (
							<button
								type='button'
								key={t}
								aria-pressed={tab === t}
								className={`${styles.tab} ${tab === t ? styles.tabActive : ''}`}
								onClick={() => { setTab(t); setPage(1); }}
							>
								{t === 'all' ? 'Tất cả' : 'Chưa đọc'}
								{t === 'unread' && unreadCount > 0 && (
									<span className={styles.tabBadge}>{unreadCount}</span>
								)}
							</button>
						))}
					</div>

					<div className={styles.toolbarRight}>
						<div className={styles.filterWrap}>
							<FilterSvg style={{ width: 13, height: 13 }} />
							<select
								className={styles.filterSelect}
								aria-label='Lọc thông báo theo danh mục'
								value={filterCategory}
								onChange={(e) => {
									setFilterCategory(e.target.value as NotifCategory | '');
									setPage(1);
								}}
							>
								<option value=''>Tất cả danh mục</option>
								{(Object.keys(categoryLabel) as NotifCategory[]).map((c) => (
									<option
										key={c}
										value={c}
									>
										{categoryLabel[c]}
									</option>
								))}
							</select>
						</div>

						{unreadCount > 0 && (
							<button
								type='button'
								className={styles.btnMarkAll}
								onClick={handleMarkAll}
								disabled={markingAll}
							>
								{markingAll ? (
									<span className={styles.spinner} />
								) : (
									<CheckCircleSvg style={{ width: 13, height: 13 }} />
								)}
								Đánh dấu tất cả đã đọc
							</button>
						)}
					</div>
				</div>

				{/* List */}
				<div className={styles.listCard}>
					{loading ? (
						<div className={styles.loadingWrap}>
							<span className={styles.spinnerDark} />
						</div>
					) : loadError ? (
						<EmptyState
							icon={<WarnSvg />}
							title='Không tải được thông báo'
							desc={loadError}
							action={<Button onClick={() => setReloadKey((k) => k + 1)} icon={<RefreshSvg />}>Thử lại</Button>}
						/>
					) : items.length === 0 ? (
						<EmptyState
							icon={<BellSvg />}
							title={
								filterCategory
									? `Không có thông báo ${tab === 'unread' ? 'chưa đọc ' : ''}thuộc danh mục ${categoryLabel[filterCategory]}`
									: tab === 'unread'
										? 'Không có thông báo chưa đọc'
										: 'Chưa có thông báo nào'
							}
							desc='Thông báo mới sẽ hiển thị tại đây'
						/>
					) : (
						<ul className={styles.list}>
							{items.map((n) => {
								const notif = toNotif(n);
								const cfg = iconMap[notif.type];
								return (
									<li
										key={n.id}
										className={`${styles.item} ${!n.is_read ? styles.unread : ''}`}
										onClick={() => handleMarkOne(n.id)}
									>
										{!n.is_read && <span className={styles.unreadDot} aria-hidden='true' />}
										<div className={`${styles.itemIcon} ${cfg.cls}`}>
											{cfg.el}
										</div>
										<div className={styles.itemBody}>
											<div className={styles.itemTop}>
												{/* Bấm cả dòng vẫn đánh dấu đã đọc (chuột); nút này là đường đi cho bàn phím */}
												{n.is_read ? (
													<span className={styles.itemTitle}>{n.title}</span>
												) : (
													<button
														type='button'
														className={styles.itemTitle}
														aria-label={`Đánh dấu đã đọc: ${n.title}`}
														onClick={(e) => {
															e.stopPropagation();
															void handleMarkOne(n.id);
														}}
													>
														{n.title}
													</button>
												)}
												<span
													className={`${styles.typeBadge} ${styles[`type_${n.type}`] ?? styles[`type_${notif.type}`]}`}
												>
													{typeLabel(n.type)}
												</span>
											</div>
											{n.message && (
												<div className={styles.itemMsg}>{n.message}</div>
											)}
											<div className={styles.itemMeta}>
												<span className={styles.itemTime}>{notif.time}</span>
												{n.ref_type === 'sign_request' && n.ref_id ? (
													<Link
														className={styles.itemRef}
														to={`/user/trinh-ky/${n.ref_id}`}
														onClick={(e) => e.stopPropagation()}
													>
														Mở hồ sơ trình ký
													</Link>
												) : practiceLink(n) ? (
													<Link
														className={styles.itemRef}
														to={practiceLink(n)?.to ?? '#'}
														onClick={(e) => e.stopPropagation()}
													>
														{practiceLink(n)?.label}
													</Link>
												) : refLink(n) ? (
													<Link
														className={styles.itemRef}
														to={refLink(n)?.to ?? '#'}
														onClick={(e) => e.stopPropagation()}
													>
														{refLink(n)?.label}
													</Link>
												) : null}
											</div>
										</div>
									</li>
								);
							})}
						</ul>
					)}
				</div>

				{totalPages > 1 && (
					<Pagination
						page={page}
						totalPages={totalPages}
						total={total}
						rowsPerPage={LIMIT}
						onPageChange={setPage}
						itemLabel='thông báo'
						hideSizeSelect
					/>
				)}
			</div>
		</UserLayout>
	);
}
