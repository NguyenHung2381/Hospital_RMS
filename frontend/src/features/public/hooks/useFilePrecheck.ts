import { useEffect, useState } from 'react';
import { precheckRegistrationFile, type RegistrationFileKind, type RegistrationPrecheck } from '../api/publicApi';

export type PrecheckState = { phase: 'checking' } | { phase: 'done'; result: RegistrationPrecheck };

// Kết quả theo từng File đã chọn (+ loại + số CCCD) — quay lại bước trước rồi sang lại, hay ô được
// dựng lại, không gửi file lần nữa. WeakMap: bỏ file thì kết quả tự được dọn.
const cache = new WeakMap<File, Map<string, Promise<RegistrationPrecheck>>>();

const run = (kind: RegistrationFileKind, file: File, nationalId: string): Promise<RegistrationPrecheck> => {
	const key = `${kind}|${nationalId}`;
	let byKey = cache.get(file);
	if (!byKey) cache.set(file, (byKey = new Map()));
	let p = byKey.get(key);
	if (!p) {
		// Kiểm trước chỉ là gợi ý: lỗi mạng / quá lượt / máy chủ bận ⇒ coi như chưa kiểm, không báo lỗi.
		// Không nhớ kết quả lỗi — ô được dựng lại (sang bước khác rồi quay lại) thì thử lại.
		const map = byKey;
		p = precheckRegistrationFile(kind, file, nationalId || undefined).catch((): RegistrationPrecheck => {
			map.delete(key);
			return { status: 'error' };
		});
		byKey.set(key, p);
	}
	return p;
};

/**
 * Máy đọc file vừa chọn để báo ngay nếu có vẻ nộp nhầm (backend docCheckPrecheck). null = chưa
 * chọn file. Không chặn việc gửi đơn.
 */
export function useFilePrecheck(
	kind: RegistrationFileKind,
	file: File | null | undefined,
	nationalId = '',
): PrecheckState | null {
	const [state, setState] = useState<{ file: File; key: string; value: PrecheckState } | null>(null);
	const key = `${kind}|${nationalId}`;

	useEffect(() => {
		if (!file) return;
		let alive = true;
		const p = run(kind, file, nationalId);
		// Đồng bộ với yêu cầu mạng ngoài React (đổi file giữa chừng thì bỏ kết quả cũ)
		// eslint-disable-next-line react-hooks/set-state-in-effect
		setState({ file, key, value: { phase: 'checking' } });
		void p.then((result) => {
			if (alive) setState({ file, key, value: { phase: 'done', result } });
		});
		return () => {
			alive = false;
		};
	}, [kind, file, nationalId, key]);

	if (!file) return null;
	// Kết quả của file / loại khác (effect chưa chạy lại) ⇒ đang kiểm
	return state && state.file === file && state.key === key ? state.value : { phase: 'checking' };
}
