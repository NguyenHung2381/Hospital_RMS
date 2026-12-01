import { matchPath, useLocation } from 'react-router-dom';
import { useHiddenMenusState } from '../../shared/hooks/useMenuConfig';
import { useModulesState } from '../../shared/hooks/useModules';
import { NAV, TRAINEE_MENU } from './nav';

/**
 * Trang cổng học viên (/hoc-vien) đang đứng có bị tắt không: mục bị ẩn ở "Menu
 * hiển thị" hoặc thuộc phân hệ đã tắt (kể cả trang con). Dùng chung cho
 * TraineeLayout (vẽ menu, báo lý do) và PortalPageGate (chặn ở route để trang tắt
 * không mount, không gọi API). `ready` = đã tải xong cấu hình phân hệ + menu.
 */
export function useTraineePageGate() {
	const { pathname } = useLocation();
	const [modules, modulesReady] = useModulesState();
	const [hiddenMenus, menusReady] = useHiddenMenusState('trainee', TRAINEE_MENU);
	const offItem = NAV.find(
		(i) =>
			(hiddenMenus.has(i.key) || (i.module && !modules[i.module])) &&
			matchPath({ path: i.to, end: !!i.end }, pathname),
	);
	const moduleOff = offItem?.module && !modules[offItem.module] ? offItem.module : undefined;

	return {
		modules,
		hiddenMenus,
		offItem,
		moduleOff,
		pageOff: !!offItem,
		ready: modulesReady && menusReady,
	};
}
