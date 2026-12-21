import { useEffect, useState } from 'react';

/** Mục đang nằm ở phần trên màn hình (tô đậm trong mục lục). Trình duyệt thiếu IntersectionObserver ⇒ luôn mục đầu. */
export function useActiveSection(enabled: boolean, count: number, idOf: (i: number) => string) {
	const [active, setActive] = useState(0);
	useEffect(() => {
		if (!enabled || typeof IntersectionObserver === 'undefined') return;
		const els = Array.from({ length: count }, (_, i) => document.getElementById(idOf(i)));
		// Dải mỏng cách mép trên ~30% màn hình: mỗi lúc chỉ 1 mục cắt qua dải này
		const io = new IntersectionObserver(
			(entries) => {
				const hit = entries.find((e) => e.isIntersecting);
				if (hit) setActive(els.indexOf(hit.target as HTMLElement));
			},
			{ rootMargin: '-30% 0px -69% 0px' },
		);
		els.forEach((el) => el && io.observe(el));
		return () => io.disconnect();
	}, [enabled, count, idOf]);
	return active;
}
