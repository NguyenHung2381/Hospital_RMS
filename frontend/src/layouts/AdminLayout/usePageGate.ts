import { useLocation } from 'react-router-dom';
import { DASHBOARD_TABS } from '../../features/dashboard/constants/dashboardTabs';
import { useHiddenMenusState } from '../../shared/hooks/useMenuConfig';
import { useModulesState, type ModuleKey } from '../../shared/hooks/useModules';
import { usePermission } from '../../shared/hooks/usePermission';
import {
	ADMIN_MENU,
	KEY_TO_PATH,
	NAV_GROUPS,
	PATH_TO_KEY,
	SECTION_TABS,
	type SectionTab,
	moduleOf,
	switchTabOf,
	tabModuleOf,
	tabsAreSwitches,
} from './nav';

/**
 * Trang quản trị đang đứng có bị tắt không (cả phân hệ tắt, hoặc riêng mục bị ẩn ở
 * "Ẩn/hiện chức năng"). Dùng chung cho AdminLayout (vẽ menu, báo lý do) và
 * AdminPageGate (chặn ngay ở route để trang tắt không mount, không gọi API).
 * `ready` = đã tải xong cấu hình phân hệ + menu; trước đó kết quả chỉ là tạm.
 */
export function useAdminPageGate(activeKey?: string) {
	const location = useLocation();
	const { has } = usePermission();
	const [modules, modulesReady] = useModulesState();
	const [hiddenMenus, menusReady] = useHiddenMenusState('admin', ADMIN_MENU);

	// Mục gộp nhiều tab: hiện khi còn ít nhất 1 tab có quyền và không bị tắt.
	// Tab mang key (trang trước đây là mục menu riêng) tắt riêng từng tab.
	const tabModuleOff = (t: SectionTab) => {
		const m = tabModuleOf(t.key);
		return m && modules[m] === false ? m : undefined;
	};
	const tabVisible = (t: SectionTab) =>
		has(t.perm) && !(t.key && hiddenMenus.has(t.key)) && !tabModuleOff(t);
	const allowedTabs = (key: string) =>
		SECTION_TABS[key]?.filter(tabVisible) ?? null;

	// Phân hệ đã tắt mà trang đang đứng thuộc về (để báo đúng lý do), undefined = không.
	const moduleOff = (
		[
			...NAV_GROUPS.flatMap((g) => {
				const mod = (key: string) => moduleOf(g.section, key);
				return g.items
					.filter((it) => modules[mod(it.key)] === false)
					.flatMap((it) =>
						[KEY_TO_PATH[it.key], ...(SECTION_TABS[it.key] ?? []).flatMap((t) => [t.to, ...(t.also ?? [])])].map(
							(p) => [p, mod(it.key)] as const,
						),
					);
			}),
			...Object.values(SECTION_TABS)
				.flat()
				.filter((t) => tabModuleOff(t))
				.flatMap((t) => [t.to, ...(t.also ?? [])].map((p) => [p, tabModuleOff(t)] as const)),
			...DASHBOARD_TABS.filter(
				(t) => t.module && modules[t.module] === false,
			).map((t) => [t.to, t.module] as const),
		] as (readonly [string | undefined, ModuleKey | undefined])[]
	).find(
		([p]) =>
			p && (location.pathname === p || location.pathname.startsWith(`${p}/`)),
	)?.[1];

	// Tự detect activePage từ URL hiện tại
	// Trang chi tiết (/admin/courses/:id, /admin/seminars/:id…) → mục của trang cha
	const activePage =
		activeKey ??
		PATH_TO_KEY[location.pathname] ??
		PATH_TO_KEY[location.pathname.replace(/\/[^/]+$/, '')] ??
		'dashboard';
	// Vào thẳng URL của mục đã tắt (kể cả trang con) cũng chặn như module tắt.
	// Mục có tab mang key: chặn theo tab đang đứng.
	const currentTab = switchTabOf(activePage, location.pathname);
	const pageOff =
		!!moduleOff ||
		(tabsAreSwitches(activePage)
			? !!currentTab?.key && hiddenMenus.has(currentTab.key)
			: hiddenMenus.has(activePage));

	return {
		modules,
		hiddenMenus,
		tabVisible,
		allowedTabs,
		moduleOff,
		activePage,
		pageOff,
		ready: modulesReady && menusReady,
	};
}
