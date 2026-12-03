import { useCallback, useRef } from 'react';

const setFlag = (el: Element, name: string, on: boolean) => {
	if (on === el.hasAttribute(name)) return;
	if (on) el.setAttribute(name, '');
	else el.removeAttribute(name);
};

const isAction = (el: Element | null): boolean => !!el && (el.tagName === 'BUTTON' || el.tagName === 'A');

/**
 * Gắn data-* cho thanh nút đầu trang ([data-page-actions], global.css) thay cho `:has()` —
 * Chromium 88–89 trên máy người dùng không hiểu `:has()` nên cả luật bị bỏ:
 * - `data-pa-primary` trên thanh: có nút chính (variant primary).
 * - `data-pa-wrap` trên <div> bọc trực tiếp nút: hiển thị `contents` để mọi nút cùng một hàng.
 * - `data-pa-compact` trên nút phụ (secondary, hoặc còn nút đứng sau cùng cấp); `data-pa-main` trên nút chính cuối.
 * Theo dõi thay đổi DOM (nút bật/tắt theo quyền, trạng thái) bằng MutationObserver — chỉ nghe
 * `class` nên việc tự gắn data-* không kích lại chính nó.
 */
export function usePageActionsMarks(): (el: HTMLElement | null) => void {
	const moRef = useRef<MutationObserver | null>(null);
	// Ref dạng callback: thanh nút có thể gắn/gỡ theo headerActions mà không cần render lại hook
	return useCallback((root: HTMLElement | null) => {
		moRef.current?.disconnect();
		moRef.current = null;
		if (!root) return;
		const mark = () => {
			setFlag(root, 'data-pa-primary', !!root.querySelector("[class*='_primary_']"));
			root.querySelectorAll('div').forEach((div) => {
				setFlag(div, 'data-pa-wrap', Array.from(div.children).some(isAction));
			});
			root.querySelectorAll('button, a').forEach((el) => {
				let later = false;
				for (let n = el.nextElementSibling; n; n = n.nextElementSibling)
					if (isAction(n)) {
						later = true;
						break;
					}
				const compact = later || /(^|\s)\S*_secondary_/.test(el.getAttribute('class') ?? '');
				setFlag(el, 'data-pa-compact', compact);
				setFlag(el, 'data-pa-main', !compact);
			});
		};
		mark();
		const mo = new MutationObserver(mark);
		mo.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
		moRef.current = mo;
	}, []);
}
