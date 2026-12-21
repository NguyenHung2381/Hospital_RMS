/**
 * Các ô của `current` khác bản đã gửi lưu `sent` — người dùng gõ tiếp trong lúc đang lưu thì ô đó
 * phải giữ lại, không xóa cùng các ô vừa lưu xong.
 */
export const keepEditedSince = <T extends object>(current: T, sent: Partial<T>): Partial<T> =>
	Object.fromEntries(
		Object.entries(current).filter(([k, v]) => v !== sent[k as keyof T]),
	) as Partial<T>;
