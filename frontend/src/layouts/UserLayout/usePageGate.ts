import { useLocation } from 'react-router-dom';
import { useHiddenMenusState } from '../../shared/hooks/useMenuConfig';
import { useModulesState } from '../../shared/hooks/useModules';
import { ALL_NAV, KEY_TO_PATH, PATH_TO_KEY, USER_MENU } from './nav';

/**
 * Trang cổng nhân viên (/user) đang đứng có bị tắt không: mục bị ẩn ở "Menu hiển
 * thị", hoặc mục thuộc phân hệ đã tắt (kể cả trang con). Dùng chung cho
 * UserLayout (vẽ menu, báo lý do) và PortalPageGate (chặn ở route để trang tắt
 * không mount, không gọi API). `ready` = đã tải xong cấu hình phân hệ + menu.
 */
export function useUserPageGate() {
	const location = useLocation();
	const [modules, modulesReady] = useModulesState();
	const [hiddenMenus, menusReady] = useHiddenMenusState('user', USER_MENU);

	// Trang con (/user/khoa-hoc/:id, /user/my-topics/:id) thuộc mục cha.
	const activePage =
		PATH_TO_KEY[location.pathname] ??
		Object.keys(KEY_TO_PATH).find(
			(k) => KEY_TO_PATH[k] !== '/user' && location.pathname.startsWith(`${KEY_TO_PATH[k]}/`),
		) ??
		'home';
	const module = ALL_NAV.find((i) => i.key === activePage)?.module;
	const moduleOff = module && !modules[module] ? module : undefined;
	const pageOff = !!moduleOff || hiddenMenus.has(activePage);

	return {
		modules,
		hiddenMenus,
		activePage,
		moduleOff,
		pageOff,
		ready: modulesReady && menusReady,
	};
}
