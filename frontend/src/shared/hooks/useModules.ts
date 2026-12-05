import { useEffect, useState } from 'react';
import { apiClient } from '../api/axios';

export type ModuleKey =
	| 'research'
	| 'training'
	| 'seminar'
	| 'survey'
	| 'attendance'
	| 'tuition'
	// Chức năng con bật/tắt (backend moduleGuard.FEATURES) — cùng cơ chế ẩn menu / chặn trang
	| 'program_dossier'
	| 'tt32'
	| 'cme_notices'
	| 'enrollment_bulk'
	| 'data_requests';
export type Modules = Record<ModuleKey, boolean>;

// Điểm danh, hồ sơ chương trình TT 32 mặc định tắt (backend moduleGuard.DEFAULT_OFF / FEATURES)
const ALL_ON: Modules = {
	research: true,
	training: true,
	seminar: true,
	survey: true,
	attendance: false,
	tuition: true,
	program_dossier: false,
	tt32: true,
	cme_notices: true,
	enrollment_bulk: true,
	data_requests: true,
};
let cache: Modules | null = null;
let inflight: Promise<Modules> | null = null;

const fetchModules = () =>
	(inflight ??= apiClient
		.get<Modules>('/modules')
		.then((m) => (cache = m))
		.catch(() => ALL_ON) // lỗi mạng: không ẩn gì, server vẫn chặn API của module tắt
		.finally(() => (inflight = null)));

// Hook đang mount — tải lại khi cấu hình đổi. Cần cho bộ chặn trang ở route
// (AdminPageGate, PortalPageGate): React giữ nguyên instance của nó khi chuyển giữa
// các route cùng cấu trúc, nên không tự tải lại như layout (mount lại mỗi trang).
const listeners = new Set<() => void>();

/** Gọi sau khi lưu Cấu hình hệ thống: xóa cache và cho mọi nơi đang dùng tải lại. */
export const resetModules = () => {
	cache = null;
	listeners.forEach((reload) => reload());
};

/**
 * Như useModules, kèm cờ đã tải xong (cache có sẵn hoặc request đã về, kể cả lỗi mạng)
 * — cho nơi cần chờ cấu hình thật trước khi quyết định, vd chặn trang của module tắt.
 */
export function useModulesState(): [Modules, boolean] {
	const [state, setState] = useState<[Modules, boolean]>(() =>
		cache ? [cache, true] : [ALL_ON, false],
	);
	useEffect(() => {
		let alive = true;
		const load = () => void fetchModules().then((m) => alive && setState([m, true]));
		load();
		listeners.add(load);
		return () => {
			alive = false;
			listeners.delete(load);
		};
	}, []);
	return state;
}

/** Module nghiệp vụ nào đang bật (Cấu hình hệ thống). Mặc định bật hết tới khi tải xong. */
export function useModules(): Modules {
	return useModulesState()[0];
}
