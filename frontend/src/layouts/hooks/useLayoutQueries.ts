import { useQuery } from '@tanstack/react-query';
import { getMyProgressCount } from '../../features/council/api/councilApi';
import { getMyTasks } from '../../features/my-tasks/api/myTasksApi';
import { mentoringApi } from '../../features/portal/api/mentoringApi';
import { useRealtimeUpdate } from './useRealtime';

// Số liệu của khung trang (badge menu, chuông, mục menu theo vai trò). Mỗi trang tự bọc
// <AdminLayout>/<UserLayout> nên layout dựng lại ở MỖI lần chuyển trang — trước đây mỗi
// lần như vậy lại gọi lại các API này. Giữ trong cache TanStack Query (dùng chung mọi
// lần dựng lại): chuyển trang hiện ngay số cũ, chỉ tải lại khi quá LAYOUT_STALE_MS hoặc
// khi có sự kiện realtime liên quan. Đổi tài khoản: Login.tsx gọi queryClient.clear().
export const LAYOUT_STALE_MS = 60_000;
// Rải lần tải lại theo sự kiện realtime (xem useRealtimeUpdate)
export const LAYOUT_SPREAD_MS = 3_000;
// Thứ ít đổi (có ghế hội đồng không, có hướng dẫn thực hành không)
const RARE_STALE_MS = 5 * 60_000;

/** Số việc chờ actor ("Việc của tôi"). */
export function useMyTasksTotal(enabled = true): number {
	const q = useQuery({
		queryKey: ['layout', 'my-tasks'],
		queryFn: getMyTasks,
		staleTime: LAYOUT_STALE_MS,
		enabled,
	});
	// Gồm cả hồ sơ trình ký tới lượt (sign_request) và bước duyệt của quy trình nhiều bước
	// (workflow_instance — bước giữa đổi người duyệt mà đề tài không đổi nên không có 'topic')
	useRealtimeUpdate(['topic', 'sign_request', 'workflow_instance'], () => {
		if (enabled) void q.refetch();
	}, LAYOUT_SPREAD_MS);
	return q.data?.total ?? 0;
}

/** Actor có ghế trong hội đồng nào không (mục "Đánh giá tiến độ"). */
export function useIsCouncilMember(enabled = true): boolean {
	const q = useQuery({
		queryKey: ['layout', 'council-progress-count'],
		queryFn: getMyProgressCount,
		staleTime: RARE_STALE_MS,
		enabled,
	});
	useRealtimeUpdate('council', () => {
		if (enabled) void q.refetch();
	}, LAYOUT_SPREAD_MS);
	return (q.data?.count ?? 0) > 0;
}

/** Vòng thực hành actor hướng dẫn (mục "Hướng dẫn thực hành" + badge chờ đánh giá). */
export function useMentoringCount(enabled = true): { total: number; awaiting: number } {
	const q = useQuery({
		queryKey: ['layout', 'mentoring-count'],
		queryFn: mentoringApi.count,
		staleTime: RARE_STALE_MS,
		enabled,
	});
	useRealtimeUpdate('course_enrollment', () => {
		if (enabled) void q.refetch();
	}, LAYOUT_SPREAD_MS);
	return q.data ?? { total: 0, awaiting: 0 };
}
