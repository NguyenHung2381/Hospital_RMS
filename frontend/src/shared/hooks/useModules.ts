import { useEffect, useState } from 'react';
import { apiClient } from '../api/axios';

export type ModuleKey = 'research' | 'training' | 'seminar' | 'survey' | 'attendance' | 'tuition';
export type Modules = Record<ModuleKey, boolean>;

// Điểm danh mặc định tắt (backend moduleGuard.DEFAULT_OFF)
const ALL_ON: Modules = { research: true, training: true, seminar: true, survey: true, attendance: false, tuition: true };
let cache: Modules | null = null;
let inflight: Promise<Modules> | null = null;

const fetchModules = () =>
	(inflight ??= apiClient
		.get<Modules>('/modules')
		.then((m) => (cache = m))
		.catch(() => ALL_ON) // lỗi mạng: không ẩn gì, server vẫn chặn API của module tắt
		.finally(() => (inflight = null)));

/** Gọi sau khi lưu Cấu hình hệ thống để lần render sau tải lại. */
export const resetModules = () => {
	cache = null;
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
		fetchModules().then((m) => alive && setState([m, true]));
		return () => {
			alive = false;
		};
	}, []);
	return state;
}

/** Module nghiệp vụ nào đang bật (Cấu hình hệ thống). Mặc định bật hết tới khi tải xong. */
export function useModules(): Modules {
	return useModulesState()[0];
}
