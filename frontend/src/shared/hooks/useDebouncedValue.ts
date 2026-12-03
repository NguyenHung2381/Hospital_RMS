import { useEffect, useState } from 'react';

/** Giá trị đi sau `value` một nhịp `delay` ms — dùng cho ô tìm kiếm gọi API (gõ xong mới tải). */
export function useDebouncedValue<T>(value: T, delay = 300): T {
	const [debounced, setDebounced] = useState(value);
	useEffect(() => {
		const t = setTimeout(() => setDebounced(value), delay);
		return () => clearTimeout(t);
	}, [value, delay]);
	return debounced;
}
