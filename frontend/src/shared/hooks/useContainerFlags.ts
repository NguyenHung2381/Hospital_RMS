import { useEffect, useRef, type RefObject } from 'react';

/** Điều kiện theo bề rộng khung (px): `min` ≤ width ≤ `max`, thiếu đầu nào thì bỏ đầu đó. */
export type ContainerFlag = { min?: number; max?: number };

/**
 * Dự phòng `@container` cho Chromium 88–89 (container query có từ Chrome 105): đo bề rộng
 * khung bằng ResizeObserver rồi gắn `data-cq-<tên>` khi điều kiện đúng. CSS viết luật
 * tương ứng trong `@supports not (container-type: inline-size)`:
 *
 *   useContainerFlags(ref, { wide: { min: 860 } });
 *   @supports not (container-type: inline-size) { .detail[data-cq-wide] .body { … } }
 *
 * Trình duyệt mới vẫn dùng @container; hook chỉ gắn thuộc tính (không render lại React).
 * `flags` nên là hằng số khai báo ngoài component.
 */
export function useContainerFlags(ref: RefObject<HTMLElement | null>, flags: Record<string, ContainerFlag>) {
	const watched = useRef<{ el: HTMLElement; ro: ResizeObserver } | null>(null);
	// Không deps: khung có thể gắn/gỡ theo điều kiện render — mỗi lần render kiểm lại phần tử
	useEffect(() => {
		const el = ref.current;
		if (watched.current?.el === el) return;
		watched.current?.ro.disconnect();
		watched.current = null;
		if (!el || typeof ResizeObserver === 'undefined') return;
		const apply = (width: number) => {
			for (const [name, { min, max }] of Object.entries(flags)) {
				const on = (min == null || width >= min) && (max == null || width <= max);
				const attr = `data-cq-${name}`;
				if (on !== el.hasAttribute(attr)) {
					if (on) el.setAttribute(attr, '');
					else el.removeAttribute(attr);
				}
			}
		};
		const ro = new ResizeObserver((entries) => {
			const e = entries[entries.length - 1];
			if (e) apply(e.contentRect.width);
		});
		ro.observe(el);
		watched.current = { el, ro };
	});
	useEffect(
		() => () => {
			watched.current?.ro.disconnect();
			watched.current = null;
		},
		[],
	);
}
