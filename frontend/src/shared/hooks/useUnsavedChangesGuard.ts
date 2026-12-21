import { useCallback, useEffect, useRef } from 'react';
import { useBlocker } from 'react-router-dom';

/** Chặn rời trang khi còn thay đổi chưa lưu:
 *  - đổi route trong app ⇒ trả về `blocker` (state 'blocked') để trang tự hiện hộp thoại xác nhận;
 *  - đóng tab / tải lại ⇒ hộp thoại mặc định của trình duyệt (beforeunload).
 *  `includeSearch`: đổi query cũng chặn — dùng cho khối nằm trong tab của trang (?tab=, ?program=…),
 *  vì đổi tab gỡ khối khỏi giao diện dù đường dẫn không đổi.
 *  `allowNextNavigation()` gọi ngay trước `navigate()` sau khi lưu xong (state `dirty` chưa kịp cập nhật).
 *  React Router chỉ cho 1 blocker hoạt động mỗi lúc — đừng gắn 2 khối dùng hook này trên cùng màn hình. */
export function useUnsavedChangesGuard(dirty: boolean, { includeSearch = false }: { includeSearch?: boolean } = {}) {
	const dirtyRef = useRef(dirty);
	const bypassRef = useRef(false);
	useEffect(() => {
		dirtyRef.current = dirty;
		bypassRef.current = false; // lưu khi chưa sửa gì rồi sửa tiếp: cờ bỏ qua của lần lưu không được giữ lại
	}, [dirty]);

	const blocker = useBlocker(
		({ currentLocation, nextLocation }) =>
			!bypassRef.current &&
			dirtyRef.current &&
			(currentLocation.pathname !== nextLocation.pathname ||
				(includeSearch && currentLocation.search !== nextLocation.search)),
	);

	useEffect(() => {
		if (!dirty) return;
		const warn = (e: BeforeUnloadEvent) => {
			e.preventDefault();
			e.returnValue = '';
		};
		window.addEventListener('beforeunload', warn);
		return () => window.removeEventListener('beforeunload', warn);
	}, [dirty]);

	const allowNextNavigation = useCallback(() => {
		bypassRef.current = true;
	}, []);

	return { blocker, allowNextNavigation };
}
