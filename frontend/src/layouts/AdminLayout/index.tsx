import {
	ChevDSvg,
	ChevLSvg,
	LogoutSvg,
	MenuSvg,
	MoreVSvg,
	UserSvg,
	XSvg,
} from '@/assets/icons';
import React, {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import Logo from '../../assets/logo.png';
import { logout, type LoginUser } from '../../features/auth/api/authApi';
import { dataRequestCountQuery, pendingEnrollmentsQuery } from '../../features/course/api/courseApi';
import { getMyTasks } from '../../features/my-tasks/api/myTasksApi';
import { NotificationPanel } from '../../features/notifications/components/NotificationPanel';
import { useNotifications } from '../../features/notifications/hooks/useNotifications';
import { toNotif } from '../../features/notifications/utils/notifUtils';
import TwoFactorReminder from '../../shared/components/TwoFactorReminder';
import { useMediaQuery } from '../../shared/hooks/useMediaQuery';
import { usePageActionsMarks } from '../../shared/hooks/usePageActionsMarks';
import { usePermission } from '../../shared/hooks/usePermission';
import { maxWidth } from '../../shared/utils/breakpoints';
import { getInitials } from '../../shared/utils/helper';
import { getStoredUser } from '../../shared/utils/storage';
import { DisabledFeature } from '../components/DisabledFeature';
import { MAIN_ID, SkipLink } from '../components/SkipLink';
import { useAccountMenu } from '../hooks/useAccountMenu';
import { useMobileDrawer } from '../hooks/useMobileDrawer';
import { useRealtimeUpdate } from '../hooks/useRealtime';
import styles from './AdminLayout.module.css';
import {
	KEY_TO_PATH,
	NAV_GROUPS,
	moduleOf,
	sectionTabsOf,
	isTabActive,
	tabsAreSwitches,
} from './nav';
import { useAdminPageGate } from './usePageGate';

// ─── STORAGE KEY ──────────────────────────
const SIDEBAR_KEY = 'rms_sidebar_collapsed';
const NAV_SCROLL_KEY = 'rms_sidebar_scroll';
const NAV_GROUPS_KEY = 'rms_sidebar_closed_groups';

// Badge nav nào là "việc đang chờ bạn" (magenta). Các badge khác chỉ là số đếm.
const PENDING_BADGE_KEYS = new Set(['myTasks', 'notifications', 'pendingEnrollments', 'dataRequests']);

// ─── PROPS ────────────────────────────────
export interface AdminLayoutProps {
	children?: React.ReactNode;
	pageTitle?: string;
	pageSubtitle?: string;
	/** Điều khiển đứng ngay sau tiêu đề trang (vd ô chọn chương trình ở chi tiết khóa). */
	titleAddon?: React.ReactNode;
	/** Dòng thông tin phụ dưới tiêu đề (chip trạng thái, ngày…) — thay cho thẻ tóm tắt riêng. */
	pageMeta?: React.ReactNode;
	/** Cấp giữa (ngoài nhóm menu). Nhãn trùng tên một nhóm menu bị bỏ — nhóm luôn
	 *  lấy theo sidebar để đường dẫn và menu không nói 2 kiểu. */
	breadcrumbs?: { label: string; path?: string }[];
	/** Trang chi tiết (vd 1 khóa học): hiện làm cấp cuối, tên mục menu thành liên kết về danh sách. */
	currentCrumb?: string;
	headerActions?: React.ReactNode;
	/** Mục menu cần tô sáng khi không suy ra được từ URL (vd chi tiết khóa → loại của khóa). */
	activeKey?: string;
}

// ─── COMPONENT ────────────────────────────
export default function AdminLayout({
	children,
	pageTitle,
	pageSubtitle,
	titleAddon,
	pageMeta,
	breadcrumbs,
	currentCrumb,
	headerActions: pageActions,
	activeKey,
}: AdminLayoutProps) {
	const storedUser = getStoredUser<LoginUser>();
	const userName = storedUser?.full_name ?? 'Người dùng';
	const userRole = storedUser?.role ?? '';
	const navigate = useNavigate();
	const location = useLocation();

	// Lọc menu theo quyền của vai trò, module bật và mục quản trị tắt ở tab
	// "Menu hiển thị" (giữ nhóm nếu còn ít nhất 1 mục).
	const { has } = usePermission();
	const {
		modules,
		hiddenMenus,
		tabVisible,
		allowedTabs,
		moduleOff,
		activePage,
		pageOff,
		ready: gateReady,
	} = useAdminPageGate(activeKey);
	// Trang đã tắt thì nút thao tác của trang (Thêm, Xuất Excel…) cũng ẩn theo.
	const headerActions = pageOff ? undefined : pageActions;
	const navGroups = NAV_GROUPS.map((g) => ({
		...g,
		items: g.items.filter(
			(it) =>
				has(it.perm) &&
				allowedTabs(it.key)?.length !== 0 &&
				modules[moduleOf(g.section, it.key)] !== false &&
				(tabsAreSwitches(it.key) || !hiddenMenus.has(it.key)),
		),
	})).filter((g) => g.items.length > 0);

	// ── Ngày hôm nay (topbar) ──
	const todayLabel = new Date().toLocaleDateString('vi-VN', {
		weekday: 'long',
		day: '2-digit',
		month: '2-digit',
		year: 'numeric',
	});

	// ── Sidebar collapsed state (persist) ───
	const [collapsed, setCollapsed] = useState<boolean>(() => {
		if (typeof window === 'undefined') return false;
		return localStorage.getItem(SIDEBAR_KEY) === 'true';
	});

	const isMobile = useMediaQuery(maxWidth('lg'));
	// Tablet (769–1024px): sidebar thu thành thanh icon luôn hiện thay vì giấu hẳn sau nút ☰ —
	// vẫn chuyển trang bằng 1 chạm; bấm nút mở rộng ở logo thì bung ngăn kéo đầy đủ đè lên.
	const isPhone = useMediaQuery(maxWidth('md'));
	const isTablet = isMobile && !isPhone;
	const pageActionsRef = usePageActionsMarks();

	const [mobileNavOpen, setMobileNavOpen] = useState(false);
	// Thanh icon đang hiện (tablet, ngăn kéo chưa mở)
	const rail = isTablet && !mobileNavOpen;
	const effectiveCollapsed = rail || (!isMobile && collapsed);

	const closeMobileNav = useCallback(() => setMobileNavOpen(false), []);
	// Kéo cửa sổ rộng quá mốc lg khi drawer đang mở: đóng luôn, để lớp phủ
	// không còn che trang và lần sau thu hẹp lại không tự bật drawer.
	if (!isMobile && mobileNavOpen) setMobileNavOpen(false);
	// Drawer mobile thật sự đang hiện: màn hẹp và đang mở
	const drawerActive = isMobile && mobileNavOpen;
	const mobileTriggerRef = useRef<HTMLButtonElement>(null);
	// Nút mở ngăn kéo trên thanh icon (tablet) — đóng ngăn kéo thì trả focus về đây
	const railTriggerRef = useRef<HTMLButtonElement>(null);
	const drawerCloseRef = useRef<HTMLButtonElement>(null);
	const drawerRef = useRef<HTMLElement>(null);
	useMobileDrawer({
		active: drawerActive,
		onClose: closeMobileNav,
		initialFocusRef: drawerCloseRef,
		triggerRef: isTablet ? railTriggerRef : mobileTriggerRef,
		containerRef: drawerRef,
	});

	// ── Nhóm menu thu gọn (persist) ──────────
	// Lưu tên các nhóm đang đóng. Nhóm chứa trang đang mở luôn mở ra khi vào
	// trang (layout remount mỗi lần chuyển trang nên tính lúc khởi tạo là đủ).
	const activeSection = NAV_GROUPS.find((g) =>
		g.items.some((it) => it.key === activePage),
	)?.section;
	const [closedGroups, setClosedGroups] = useState<Set<string>>(() => {
		let saved: string[] = [];
		try {
			saved = JSON.parse(localStorage.getItem(NAV_GROUPS_KEY) ?? '[]');
		} catch {
			/* giá trị hỏng → coi như mở hết */
		}
		return new Set(saved.filter((s) => s !== activeSection));
	});
	const toggleGroup = (section: string) =>
		setClosedGroups((prev) => {
			const next = new Set(prev);
			if (!next.delete(section)) next.add(section);
			localStorage.setItem(NAV_GROUPS_KEY, JSON.stringify([...next]));
			return next;
		});

	const toggleSidebar = useCallback(() => {
		setCollapsed((prev) => {
			const next = !prev;
			localStorage.setItem(SIDEBAR_KEY, String(next));
			return next;
		});
	}, []);

	// Thu hồi phiên trên server (refresh token trong cookie) rồi mới rời trang
	const handleLogout = useCallback(async () => {
		await logout();
		navigate('/login');
	}, [navigate]);

	// ── Nav badge counts (từ API) ────────────
	const [navBadges, setNavBadges] = useState<{
		myTasks?: number;
		notifications?: number;
	}>({});

	const fetchBadges = useCallback(() => {
		// myTasks: số việc THỰC SỰ chờ actor này (đề tài chờ duyệt theo
		// allowed_actions + chấm tiến độ hội đồng). Không đặt thêm badge ở mục
		// "Phê duyệt" — số đó đã nằm trong "Việc của tôi", hiện 2 lần gây trùng.
		// Không đặt badge TỔNG số đề tài ở "Đề tài & phê duyệt": người dùng đọc
		// mọi con số trên menu là "đang chờ tôi" (audit 2026-12-04).
		getMyTasks()
			.then((tasks) => {
				setNavBadges({ myTasks: tasks.total || undefined });
			})
			.catch(() => {});
	}, []);

	useEffect(() => {
		fetchBadges();
	}, [fetchBadges]);

	// "Việc của tôi" gồm cả hồ sơ trình ký tới lượt ký (sign_request) và bước duyệt của quy
	// trình nhiều bước (workflow_instance — bước giữa chỉ chuyển việc sang người duyệt bước
	// sau, đề tài không đổi nên không có sự kiện 'topic')
	useRealtimeUpdate(['topic', 'sign_request', 'workflow_instance'], fetchBadges);

	// Đơn đăng ký khóa học chờ duyệt (mọi khóa) — chỉ là "việc chờ bạn" với người duyệt được.
	// Dùng chung cache với trang Đăng ký chờ duyệt.
	const canApproveEnrollments = has('courses:approve') && modules.training !== false;
	const { data: pendingEnrollments, refetch: refetchPendingEnrollments } = useQuery({
		...pendingEnrollmentsQuery,
		enabled: canApproveEnrollments,
		staleTime: 30_000,
	});
	useRealtimeUpdate('course_enrollment', () => {
		if (canApproveEnrollments) void refetchPendingEnrollments();
	});
	// Yêu cầu về dữ liệu cá nhân của người đăng ký còn chờ trả lời — cùng người duyệt đơn. Chờ
	// cấu hình phân hệ tải xong: trước đó mọi chức năng tạm coi là bật, gọi sớm sẽ dính 403
	// khi chức năng đã tắt
	const dataRequestsOn = canApproveEnrollments && gateReady && modules.data_requests !== false;
	const { data: dataRequestCount, refetch: refetchDataRequestCount } = useQuery({
		...dataRequestCountQuery,
		enabled: dataRequestsOn,
		staleTime: 30_000,
	});
	useRealtimeUpdate('registration_data_request', () => {
		if (dataRequestsOn) void refetchDataRequestCount();
	});

	// ── Notification state ───────────────────
	const [notifOpen, setNotifOpen] = useState(false);
	const {
		notifications: rawNotifs,
		unreadCount,
		markOne,
		markAll,
	} = useNotifications();
	const notifs = rawNotifs.map(toNotif);

	const badges = {
		...navBadges,
		notifications: unreadCount > 0 ? unreadCount : undefined,
		pendingEnrollments: pendingEnrollments?.length || undefined,
		dataRequests: (dataRequestsOn && dataRequestCount?.open) || undefined,
	};

	// ── User menu state ──────────────────────
	const {
		open: userMenuOpen,
		toggle: toggleUserMenu,
		wrapRef: userMenuWrapRef,
		triggerRef: userMenuTriggerRef,
		menuRef: userMenuListRef,
		onMenuKeyDown: onUserMenuKeyDown,
		onTriggerKeyDown: onUserTriggerKeyDown,
	} = useAccountMenu();

	// Đóng bảng thông báo khi bấm Escape (menu tài khoản và drawer tự xử lý Esc)
	useEffect(() => {
		const handler = (e: KeyboardEvent) => {
			if (e.key === 'Escape') setNotifOpen(false);
		};
		window.addEventListener('keydown', handler);
		return () => window.removeEventListener('keydown', handler);
	}, []);

	// ── Initials ─────────────────────────────
	const initials = getInitials(userName);

	// ── Current page label ───────────────────
	const currentLabel =
		NAV_GROUPS.flatMap((g) => g.items).find((i) => i.key === activePage)
			?.label ?? 'Tổng quan';
	// Cấp đầu đường dẫn = nhóm menu chứa trang (khớp sidebar), không phải tên phần mềm
	const currentSection = NAV_GROUPS.find((g) => g.items.some((i) => i.key === activePage))?.section;
	const sectionNames = new Set(NAV_GROUPS.map((g) => g.section));
	// Quy ước cũ: cấp đầu (không link) của `breadcrumbs` là tên nhóm do trang tự ghi —
	// có khi lệch sidebar ("Đào tạo" cho Bảng công, "Hệ thống" cho Khảo sát) ⇒ thay bằng nhóm thật.
	const extraCrumbs = currentSection && breadcrumbs?.[0] && !breadcrumbs[0].path ? breadcrumbs.slice(1) : (breadcrumbs ?? []);
	// Thứ tự: nhóm → mục menu (link về danh sách) → các cấp trang tự thêm → trang hiện tại.
	// Mục menu đứng trước cấp riêng của trang: "Đào tạo / Đào tạo liên tục / <khóa> / Tạo đề thi".
	const crumbs: { label: string; path?: string }[] = [
		...(currentSection ? [{ label: currentSection }] : []),
		...(currentCrumb && activePage ? [{ label: currentLabel, path: allowedTabs(activePage)?.[0]?.to ?? KEY_TO_PATH[activePage] }] : []),
		...extraCrumbs.filter((bc) => !sectionNames.has(bc.label) && bc.label !== currentLabel),
	];

	const sectionTabs = sectionTabsOf(location.pathname)?.filter(tabVisible);

	// ── Nav target ────────────────────────────
	// Mục nav là link thật (<a href>): mở tab mới / chép link / aria-current được.
	const navPathOf = (key: string) =>
		allowedTabs(key)?.[0]?.to ?? KEY_TO_PATH[key] ?? '#';

	// Mỗi trang tự bọc AdminLayout riêng nên sidebar bị remount khi chuyển tab
	// (mất vị trí cuộn). Khôi phục scrollTop đã lưu trước khi paint; nếu mục
	// active vẫn nằm ngoài khung (vd vào trang bằng link khác) thì cuộn tới nó.
	const navRef = useRef<HTMLElement>(null);
	const activeItemRef = useRef<HTMLAnchorElement>(null);
	useLayoutEffect(() => {
		if (navRef.current)
			navRef.current.scrollTop =
				Number(sessionStorage.getItem(NAV_SCROLL_KEY)) || 0;
		activeItemRef.current?.scrollIntoView({ block: 'nearest' });
	}, []);

	return (
		<div className={styles.adminWrapper}>
			<SkipLink />
			{/* Mobile Backdrop Overlay */}
			{drawerActive && (
				<div
					className={styles.mobileBackdrop}
					onClick={closeMobileNav}
				/>
			)}

			{/* ══ SIDEBAR ════════════════════════════ */}
			<aside
				ref={drawerRef}
				id='admin-sidebar'
				className={`${styles.sidebar} ${effectiveCollapsed ? styles.collapsed : ''} ${mobileNavOpen ? styles.mobileDrawerOpen : ''} ${isTablet ? styles.tablet : ''} ${rail ? styles.rail : ''}`}
				// Drawer mobile đang đóng nằm ngoài màn hình: không cho Tab / trình đọc màn hình đi vào
				// (thanh icon tablet thì đang hiện — vẫn dùng được)
				inert={isMobile && !mobileNavOpen && !rail ? true : undefined}
			>
				{/* Header */}
				<div className={styles.sidebarHeader}>
					<div className={styles.sidebarBrand}>
						<div className={styles.logoToggleWrap}>
							<div className={styles.sidebarLogo}>
								<img
									src={Logo}
									alt='Logo BV Nghệ An'
								/>
							</div>
							<button
								ref={railTriggerRef}
								type='button'
								className={styles.collapseBtn}
								// Thanh icon tablet: "mở rộng" = bung ngăn kéo đè lên (không đẩy nội dung)
								onClick={rail ? () => setMobileNavOpen(true) : toggleSidebar}
								aria-label={
									effectiveCollapsed ? 'Mở rộng menu' : 'Thu gọn menu'
								}
								aria-expanded={rail ? false : undefined}
								aria-controls={rail ? 'admin-sidebar' : undefined}
								title={effectiveCollapsed ? 'Mở rộng' : 'Thu gọn'}
							>
								<ChevLSvg />
							</button>
						</div>
						<div className={styles.sidebarBrandText}>
							<div className={styles.sidebarBrandName}>
								<span className={styles.sidebarBrandLine}>Bệnh viện</span>
								<span className={styles.sidebarBrandLine}>
									Hữu nghị Đa khoa Nghệ An
								</span>
							</div>
							<div className={styles.sidebarBrandSub}>NCKH – Đào tạo – CME</div>
						</div>
					</div>
					<button
						ref={drawerCloseRef}
						type='button'
						className={styles.mobileMenuBtn}
						onClick={closeMobileNav}
						aria-label='Đóng menu'
					>
						<XSvg />
					</button>
				</div>

				{/* Nav */}
				<nav
					ref={navRef}
					className={`${styles.sidebarNav} ${mobileNavOpen ? styles.mobileOpen : ''}`}
					onScroll={(e) =>
						sessionStorage.setItem(
							NAV_SCROLL_KEY,
							String(e.currentTarget.scrollTop),
						)
					}
				>
					{navGroups.map((group, gi) => {
						// Sidebar dạng icon không có tiêu đề nhóm → luôn hiện đủ mục.
						const open = effectiveCollapsed || !closedGroups.has(group.section);
						const groupId = `admin-nav-group-${gi}`;
						// Nhóm đóng mà còn việc chờ bạn (Việc của tôi, thông báo chưa đọc) → chấm magenta ở tiêu đề.
						const pendingHidden =
							!open &&
							group.items.some(
								(it) =>
									PENDING_BADGE_KEYS.has(it.key) &&
									(badges[it.key as keyof typeof badges] ?? 0) > 0,
							);
						return (
							<React.Fragment key={group.section}>
								<button
									type='button'
									className={styles.navSection}
									aria-expanded={open}
									aria-controls={groupId}
									onClick={() => toggleGroup(group.section)}
								>
									<span className={styles.navSectionLabel}>{group.section}</span>
									{pendingHidden && (
										<span className={styles.navSectionDot} role='img' aria-label='Có việc chờ xử lý' />
									)}
									<ChevDSvg className={styles.navSectionChev} aria-hidden />
								</button>
								<div id={groupId} className={styles.navGroupItems} hidden={!open}>
									{group.items.map((item) => (
										<Link
											key={item.key}
											ref={activePage === item.key ? activeItemRef : undefined}
											to={navPathOf(item.key)}
											aria-current={activePage === item.key ? 'page' : undefined}
											className={`${styles.navItem} ${activePage === item.key ? styles.active : ''}`}
											data-label={item.label}
											onClick={closeMobileNav}
											onMouseEnter={(e) => {
												const r = e.currentTarget.getBoundingClientRect();
												e.currentTarget.style.setProperty(
													'--tip-y',
													`${r.top + r.height / 2}px`,
												);
											}}
											title={
												effectiveCollapsed
													? PENDING_BADGE_KEYS.has(item.key) && (badges[item.key as keyof typeof badges] ?? 0) > 0
														? `${item.label} (${badges[item.key as keyof typeof badges]} đang chờ)`
														: item.label
													: undefined
											}
										>
											{item.icon}
											<span className={styles.navLabel}>{item.label}</span>
											{badges[item.key as keyof typeof badges] !== undefined && (
												<span
													className={
														// Magenta CHỈ cho việc đang chờ chính người này xử lý
														// (myTasks, thông báo chưa đọc) — tổng số đề tài là
														// thông tin, luôn xám dù lớn bao nhiêu.
														PENDING_BADGE_KEYS.has(item.key) &&
														(badges[item.key as keyof typeof badges] ?? 0) > 0
															? styles.navBadge
															: styles.navBadgeGray
													}
												>
													{badges[item.key as keyof typeof badges]}
												</span>
											)}
										</Link>
									))}
								</div>
							</React.Fragment>
						);
					})}
				</nav>

				{/* Footer user */}
				<div
					className={`${styles.sidebarFooter} ${mobileNavOpen ? styles.mobileOpen : ''}`}
				>
					<div
						className={styles.userMenuWrap}
						ref={userMenuWrapRef}
					>
						{userMenuOpen && (
							<div
								ref={userMenuListRef}
								className={styles.userDropdown}
								role='menu'
								aria-label='Tài khoản'
								onKeyDown={onUserMenuKeyDown}
							>
								<button
									type='button'
									role='menuitem'
									className={styles.userDropdownItem}
									onClick={() => navigate('/admin/profile')}
								>
									<UserSvg />
									<span>Cài đặt tài khoản</span>
								</button>
								<button
									type='button'
									role='menuitem'
									className={styles.userDropdownItem}
									onClick={handleLogout}
								>
									<LogoutSvg />
									<span>Đăng xuất</span>
								</button>
							</div>
						)}
						<button
							ref={userMenuTriggerRef}
							type='button'
							className={styles.userCard}
							title={effectiveCollapsed ? userName : undefined}
							aria-haspopup='menu'
							aria-expanded={userMenuOpen}
							onClick={toggleUserMenu}
							onKeyDown={onUserTriggerKeyDown}
						>
							<div className={styles.userAvatar}>{initials}</div>
							<div className={styles.userInfo}>
								<div className={styles.userName}>{userName}</div>
								<div className={styles.userRole}>{userRole}</div>
							</div>
							<span className={styles.userMenuIcon}>
								<MoreVSvg style={{ width: 14, height: 14 }} />
							</span>
						</button>
					</div>
				</div>
			</aside>

			{/* ══ MAIN ═══════════════════════════════ */}
			<div
				className={styles.mainContent}
				// Drawer mobile đang mở: focus không được lọt ra sau lớp phủ
				inert={drawerActive ? true : undefined}
			>
				{/* Topbar */}
				<header className={styles.topbar}>
					<div className={styles.topbarLeft}>
						<button
							ref={mobileTriggerRef}
							type='button'
							className={styles.mobileNavTrigger}
							onClick={() => setMobileNavOpen(true)}
							aria-label='Mở menu'
							aria-expanded={mobileNavOpen}
							aria-controls='admin-sidebar'
						>
							<MenuSvg />
						</button>
						<div className={styles.mobileHeaderBrand}>
							<img
								src={Logo}
								alt='Logo'
								className={styles.mobileBrandLogo}
							/>
							<span className={styles.mobileBrandTitle}>NCKH &amp; Đào tạo</span>
						</div>
						{/* Breadcrumb */}
						<nav
							className={styles.breadcrumb}
							aria-label='Vị trí trang'
						>
							<ol className={styles.breadcrumbList}>
								{crumbs.map((bc, i) => (
									<li
										key={i}
										className={styles.breadcrumbItem}
									>
										{bc.path ? (
											<Link
												to={bc.path}
												className={styles.breadcrumbLink}
											>
												{bc.label}
											</Link>
										) : (
											bc.label
										)}
										<span
											className={styles.breadcrumbSep}
											aria-hidden='true'
										>
											/
										</span>
									</li>
								))}
								<li
									className={styles.breadcrumbCurrent}
									aria-current='page'
								>
									{currentCrumb ?? currentLabel}
								</li>
							</ol>
						</nav>
					</div>

					<div className={styles.topbarRight}>
						{/* Ngày hôm nay */}
						<span className={styles.roundIndicator}>
							<span className={styles.roundDot} />
							{todayLabel}
						</span>
						<div className={styles.topbarDivider} />

						{/* Notification */}
						<NotificationPanel
							open={notifOpen}
							onToggle={() => setNotifOpen((o) => !o)}
							onClose={() => setNotifOpen(false)}
							notifications={notifs}
							unreadCount={unreadCount}
							onMarkAll={markAll}
							onMarkOne={markOne}
							buttonClassName={styles.topbarIconBtn}
							activeClassName={styles.active}
							viewAllPath='/admin/notifications'
						/>
					</div>
				</header>

				{/* Page content */}
				<main
					id={MAIN_ID}
					tabIndex={-1}
					className={styles.pageArea}
				>
					{/* Mục menu gộp nhiều trang: thanh tab chuyển giữa các trang cùng mảng */}
					{sectionTabs && sectionTabs.length > 1 && (
						<nav
							className={styles.sectionTabs}
							aria-label={currentLabel}
						>
							{sectionTabs.map((t) => (
								<NavLink
									key={t.to}
									to={t.to}
									end
									className={({ isActive }) =>
										`${styles.sectionTab} ${isActive || isTabActive(t, location.pathname) ? styles.sectionTabActive : ''}`
									}
								>
									{t.label}
								</NavLink>
							))}
						</nav>
					)}
					{(pageTitle || headerActions) && (
						<div className={styles.pageHeader}>
							<div className={styles.pageHeaderLeft}>
								{pageTitle &&
									(titleAddon ? (
										<div className={styles.pageTitleRow}>
											<h1 className={styles.pageTitle}>{pageTitle}</h1>
											{titleAddon}
										</div>
									) : (
										<h1 className={styles.pageTitle}>{pageTitle}</h1>
									))}
								{pageSubtitle && (
									<p className={styles.pageSubtitle}>{pageSubtitle}</p>
								)}
								{pageMeta && <div className={styles.pageMeta}>{pageMeta}</div>}
							</div>
							{headerActions && (
								<div className={styles.pageHeaderRight} ref={pageActionsRef} data-page-actions=''>{headerActions}</div>
							)}
						</div>
					)}

					<TwoFactorReminder />
					{pageOff ? (
						<DisabledFeature
							homePath='/admin'
							reason={moduleOff ? { kind: 'module', module: moduleOff } : { kind: 'menu' }}
						/>
					) : (
						children
					)}
				</main>
			</div>
		</div>
	);
}
