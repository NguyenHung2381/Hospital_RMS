import { useEffect, useRef, type RefObject } from 'react';
import { FOCUSABLE_SELECTOR } from '@/shared/hooks/useFocusTrap';

interface Options {
	/** Drawer đang hiển thị thật sự: màn hẹp VÀ đang mở. */
	active: boolean;
	onClose: () => void;
	/** Phần tử nhận focus khi mở (thường là nút đóng). */
	initialFocusRef: RefObject<HTMLElement | null>;
	/** Nút mở menu — nhận lại focus khi đóng. */
	triggerRef: RefObject<HTMLElement | null>;
	/** Khung ngăn kéo — Tab / Shift+Tab vòng trong khung khi đang mở. */
	containerRef?: RefObject<HTMLElement | null>;
}

/**
 * Quản lý focus + phím cho drawer điều hướng ở màn hẹp.
 * - mở: focus vào drawer · Esc: đóng · đóng: trả focus về nút mở menu
 * - Tab / Shift+Tab vòng trong drawer (containerRef): layout đặt `inert` lên cột nội dung nhưng
 *   Chromium 88–89 của người dùng chưa hỗ trợ `inert` nên focus vẫn lọt ra trang phía sau.
 */
export function useMobileDrawer({
	active,
	onClose,
	initialFocusRef,
	triggerRef,
	containerRef,
}: Options) {
	const wasActive = useRef(false);

	useEffect(() => {
		if (active) {
			wasActive.current = true;
			initialFocusRef.current?.focus({ preventScroll: true });
		} else if (wasActive.current) {
			wasActive.current = false;
			triggerRef.current?.focus({ preventScroll: true });
		}
	}, [active, initialFocusRef, triggerRef]);

	useEffect(() => {
		if (!active) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key === 'Escape') {
				// Esc đã được lớp trên (hộp thoại, ô chọn mở trong drawer) xử lý
				if (!e.defaultPrevented) onClose();
				return;
			}
			const box = containerRef?.current;
			if (e.key !== 'Tab' || !box || e.defaultPrevented) return;
			const items = Array.from(box.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
				(el) => el.offsetParent !== null || el === document.activeElement,
			);
			if (!items.length) return;
			const first = items[0];
			const last = items[items.length - 1];
			const activeEl = document.activeElement;
			if (!box.contains(activeEl)) {
				e.preventDefault();
				(e.shiftKey ? last : first).focus();
			} else if (e.shiftKey && (activeEl === first || activeEl === box)) {
				e.preventDefault();
				last.focus();
			} else if (!e.shiftKey && activeEl === last) {
				e.preventDefault();
				first.focus();
			}
		};
		window.addEventListener('keydown', onKey);
		return () => window.removeEventListener('keydown', onKey);
	}, [active, onClose, containerRef]);
}
