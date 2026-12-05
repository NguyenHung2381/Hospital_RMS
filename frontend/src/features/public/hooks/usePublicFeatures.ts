import { useEffect, useState } from 'react';
import { getPublicFeatures, type PublicFeatures } from '../api/publicApi';

// Chức năng bật/tắt ở Cấu hình hệ thống mà cổng công khai cần biết để ẩn menu / khối. Theo mặc
// định của máy chủ tới khi tải xong (hay lỗi mạng): máy chủ vẫn chặn API của chức năng đã tắt.
const DEFAULTS: PublicFeatures = { tt32: true, program_dossier: false, data_requests: true };
let cache: PublicFeatures | null = null;
let inflight: Promise<PublicFeatures> | null = null;

const load = () =>
	(inflight ??= getPublicFeatures()
		.then((f) => (cache = f))
		.catch(() => DEFAULTS)
		.finally(() => (inflight = null)));

/** Như usePublicFeatures, kèm cờ đã tải xong — cho nơi cần chờ cấu hình thật mới gọi API. */
export function usePublicFeaturesState(): [PublicFeatures, boolean] {
	const [state, setState] = useState<[PublicFeatures, boolean]>(() =>
		cache ? [cache, true] : [DEFAULTS, false],
	);
	useEffect(() => {
		let alive = true;
		void load().then((f) => alive && setState([f, true]));
		return () => {
			alive = false;
		};
	}, []);
	return state;
}

export function usePublicFeatures(): PublicFeatures {
	return usePublicFeaturesState()[0];
}
