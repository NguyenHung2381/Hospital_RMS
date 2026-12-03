import { useEffect, useId, useRef, useState } from 'react';
import { UserSvg, EditSvg } from '@/assets/icons';
import { useLocation, useSearchParams } from 'react-router-dom';
import AdminLayout from '../../../layouts/AdminLayout';
import UserLayout from '../../../layouts/UserLayout';
import { InlineLoading } from '@/shared/components';
import { Tabs } from '@/shared/components/Tabs';
import { useProfile } from '../hooks/useProfile';
import ProfileExtraCard from '../components/ProfileExtraCard';
import ProfileSecurityTab from '../components/ProfileSecurityTab';
import TraineeProfileCard from '../components/TraineeProfileCard';
import { traineeRecordApi, type TraineeSelfProfile } from '../../trainee/api/traineeRecordApi';
import { useFormConfig } from '@/shared/formConfig/useFormConfig';
import MySignatureCard from '../../signing/components/MySignatureCard';
import styles from './Profile.module.css';
import { formatDateOr } from '@/shared/utils/formatDate';

/** id tab = giá trị ?tab= trên URL (link cũ #chu-ky-so vẫn mở tab Chữ ký số) */
type ProfileTab = 'thong-tin' | 'hoc-vien' | 'bao-mat' | 'chu-ky-so';
const DEFAULT_TAB: ProfileTab = 'thong-tin';

export default function Profile() {
	const d = useProfile();
	// Nhãn / độ dài họ tên + trường tùy chỉnh hồ sơ theo Cấu hình form
	const cfg = useFormConfig('user_profile', 'profile');
	// Dùng chung 2 cổng như MyTasks: vào từ /admin/... thì giữ layout admin.
	const { pathname, hash } = useLocation();
	const isAdmin = pathname.startsWith('/admin');
	const Layout = isAdmin ? AdminLayout : UserLayout;
	const tabPrefix = useId();

	// Hồ sơ học viên (cổng người dùng): undefined = đang tải, null = không có ⇒ ẩn tab
	const [trainee, setTrainee] = useState<TraineeSelfProfile | null | undefined>(isAdmin ? null : undefined);
	useEffect(() => {
		if (isAdmin) return;
		traineeRecordApi
			.myProfile()
			.then((p) => setTrainee(p ?? null))
			.catch(() => setTrainee(null));
	}, [isAdmin]);

	const items: { id: ProfileTab; label: string }[] = [
		{ id: 'thong-tin', label: 'Thông tin' },
		...(trainee ? [{ id: 'hoc-vien' as const, label: 'Hồ sơ học viên' }] : []),
		{ id: 'bao-mat', label: 'Bảo mật' },
		{ id: 'chu-ky-so', label: 'Chữ ký số' },
	];

	const [searchParams, setSearchParams] = useSearchParams();
	const wanted = searchParams.get('tab') ?? (hash === '#chu-ky-so' ? 'chu-ky-so' : null);
	const tab: ProfileTab = items.find((t) => t.id === wanted)?.id ?? DEFAULT_TAB;
	const goTab = (id: string) =>
		setSearchParams(
			(prev) => {
				const next = new URLSearchParams(prev);
				if (id === DEFAULT_TAB) next.delete('tab');
				else next.set('tab', id);
				return next;
			},
			{ replace: true },
		);

	// Điện thoại: thanh tab cuộn ngang — đưa tab đang chọn vào khung nhìn
	const headerRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		headerRef.current
			?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
			?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}, [tab]);

	// Mọi panel đều được render (ẩn bằng `hidden`) để đổi tab không mất phần đang nhập dở
	const panel = (id: ProfileTab) => ({
		role: 'tabpanel' as const,
		id: `${tabPrefix}-panel-${id}`,
		'aria-labelledby': `${tabPrefix}-tab-${id}`,
		hidden: tab !== id,
		className: styles.panel,
	});

	const p = d.profile;

	return (
		<Layout
			pageTitle='Hồ sơ cá nhân'
			pageSubtitle='Xem và quản lý thông tin tài khoản của bạn'
			breadcrumbs={[{ label: 'Hồ sơ cá nhân' }]}
			{...(!isAdmin && {
				userName: d.fullName,
				userRole: d.userRole,
				userInitials: d.initials,
			})}
		>
			<div className={styles.page}>
				{/* Thẻ danh tính + thanh tab */}
				<div
					className={styles.headerCard}
					ref={headerRef}
				>
					<div className={styles.identity}>
						<div
							className={styles.avatarCircle}
							aria-hidden
						>
							{d.initials}
						</div>
						<div className={styles.identityText}>
							<div className={styles.identityName}>
								{d.fullName}
								{p && (
									<span
										className={styles.statusChip}
										style={
											p.is_active
												? { background: 'var(--tone-green-bg)', color: 'var(--tone-green-fg)' }
												: { background: 'var(--tone-red-bg)', color: 'var(--tone-red-fg)' }
										}
									>
										{p.is_active ? 'Đang hoạt động' : 'Đã khóa'}
									</span>
								)}
							</div>
							<div className={styles.identityMeta}>
								<span>{p?.role ?? d.userRole}</span>
								{p?.username && <span className={styles.mono}>{p.username}</span>}
								{p?.staff_number && <span>Mã NV {p.staff_number}</span>}
							</div>
						</div>
					</div>
					<Tabs
						aria-label='Mục hồ sơ'
						items={items}
						value={tab}
						onChange={goTab}
						idPrefix={tabPrefix}
					/>
				</div>

				{/* ── Thông tin ── */}
				<div {...panel('thong-tin')}>
					{d.loadingProfile && <InlineLoading label='Đang tải thông tin…' />}
					{p && (
						<div className={styles.detailCard}>
							<div className={styles.detailCardHeader}>
								<div
									className={styles.detailCardIcon}
									style={{ background: 'var(--tone-blue-bg)', color: 'var(--tone-blue-fg)' }}
								>
									<UserSvg />
								</div>
								<div>
									<div className={styles.detailCardTitle}>Thông tin tài khoản</div>
									<div className={styles.detailCardSub}>Chỉ sửa được họ tên; thông tin khác do quản trị cấp</div>
								</div>
							</div>

							<div className={styles.detailGrid}>
								<div className={styles.detailItem}>
									<div className={styles.detailLabel}>{cfg.label('full_name', 'Họ và tên')}</div>
									{d.nameDraft === null ? (
										<div className={styles.detailValue}>
											{p.full_name}{' '}
											<button
												type='button'
												className={styles.linkBtn}
												onClick={() => d.setNameDraft(p.full_name)}
											>
												<span className='icon-label'><EditSvg aria-hidden='true' />Sửa</span></button>
										</div>
									) : (
										<form
											className={styles.nameForm}
											onSubmit={(e) => {
												e.preventDefault();
												void d.handleSaveName();
											}}
										>
											<input
												className={styles.nameInput}
												value={d.nameDraft}
												maxLength={cfg.maxLength('full_name') ?? 200}
												autoFocus
												aria-label={cfg.label('full_name', 'Họ và tên')}
												onChange={(e) => d.setNameDraft(e.target.value)}
											/>
											<button
												type='submit'
												className={styles.btnPrimary}
												disabled={d.nameSaving}
											>
												{d.nameSaving ? 'Đang lưu...' : 'Lưu'}
											</button>
											<button
												type='button'
												className={styles.linkBtn}
												onClick={() => d.setNameDraft(null)}
												disabled={d.nameSaving}
											>
												Hủy
											</button>
										</form>
									)}
								</div>
								<div className={styles.detailItem}>
									<div className={styles.detailLabel}>Tên đăng nhập</div>
									<div className={`${styles.detailValue} ${styles.mono}`}>{p.username}</div>
								</div>
								<div className={styles.detailItem}>
									<div className={styles.detailLabel}>Email</div>
									<div className={styles.detailValue}>{p.email || '—'}</div>
								</div>
								<div className={styles.detailItem}>
									<div className={styles.detailLabel}>Mã nhân viên</div>
									<div className={styles.detailValue}>{p.staff_number ?? '—'}</div>
								</div>
								<div className={styles.detailItem}>
									<div className={styles.detailLabel}>Chức vụ / vai trò</div>
									<div className={styles.detailValue}>{p.role ?? d.userRole}</div>
								</div>
								<div className={styles.detailItem}>
									<div className={styles.detailLabel}>Ngày tạo tài khoản</div>
									<div className={styles.detailValue}>{formatDateOr(p.created_at)}</div>
								</div>
							</div>
						</div>
					)}

					{p && (
						<ProfileExtraCard
							key={p.id}
							cfg={cfg}
							initial={p.custom ?? {}}
						/>
					)}
				</div>

				{/* ── Hồ sơ học viên ── */}
				{trainee && (
					<div {...panel('hoc-vien')}>
						<TraineeProfileCard p={trainee} />
					</div>
				)}

				{/* ── Bảo mật ── */}
				<div {...panel('bao-mat')}>
					<ProfileSecurityTab d={d} />
				</div>

				{/* ── Chữ ký số VIN-HSM (tài khoản cá nhân) ── */}
				<div {...panel('chu-ky-so')}>
					<MySignatureCard />
				</div>
			</div>
		</Layout>
	);
}
