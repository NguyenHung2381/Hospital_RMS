import { useQuery } from '@tanstack/react-query';
import { LAYOUT_STALE_MS } from '../../../layouts/hooks/useLayoutQueries';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { getRounds } from '../api/roundApi';

/**
 * Có đợt nào đang MỞ cửa sổ "Đăng ký đề tài" ngay bây giờ không?
 *
 * Dùng để ẩn/hiện mục "Đăng ký đề tài" ở cổng người dùng: chỉ hiển thị khi có
 * ít nhất một đợt `active` mà mốc `topic_registration` đang mở (server tính sẵn
 * cờ `registration_open`; đợt chưa cấu hình mốc này coi như luôn mở).
 *
 * `open` mặc định `true` (fail-open) trong lúc tải / khi lỗi mạng — việc chặn
 * cứng vẫn do server đảm nhiệm khi tạo đề tài.
 */
export function useRegistrationOpen(enabled = true): {
	open: boolean;
	loading: boolean;
} {
	// Cache dùng chung (layout dựng lại mỗi lần chuyển trang); mốc đăng ký theo giờ nên
	// vẫn hết hạn sau LAYOUT_STALE_MS, có sự kiện 'round' thì tải lại ngay.
	const q = useQuery({
		queryKey: ['rounds', 'registration-open'],
		queryFn: async () => {
			const res = await getRounds({ limit: 20 });
			const active = (res.data ?? []).filter((r) => r.status === 'active');
			return active.length > 0 && active.some((r) => r.registration_open !== false);
		},
		staleTime: LAYOUT_STALE_MS,
		enabled,
	});
	useRealtimeUpdate(['round'], () => {
		if (enabled) void q.refetch();
	});

	return { open: q.isError ? true : (q.data ?? true), loading: enabled && q.isPending };
}
