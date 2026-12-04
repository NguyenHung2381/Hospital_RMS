/**
 * Tài khoản vừa được cấp NGẦM trong một thao tác khác (vd duyệt ghi danh xong server tự cấp
 * tài khoản học viên). Lớp API đẩy vào đây, <GrantedAccountsHost /> gắn ở AppProviders hiện
 * hộp thoại "Tài khoản đã được cấp" — mọi màn duyệt dùng chung, không phải tự gắn modal.
 *
 * Duyệt hàng loạt gọi API nhiều lần liền nhau ⇒ cộng dồn vào cùng một hộp thoại đang mở.
 * Mật khẩu tạm chỉ nằm trong bộ nhớ (không URL / localStorage), xóa khi đóng hộp thoại.
 */
import type { GrantedCredential } from './index';

let accounts: GrantedCredential[] = [];
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());

export const grantedAccountsStore = {
	getSnapshot: () => accounts,
	subscribe(listener: () => void) {
		listeners.add(listener);
		return () => {
			listeners.delete(listener);
		};
	},
	clear() {
		accounts = [];
		emit();
	},
};

/** Thêm tài khoản vừa cấp (bỏ qua trùng user_id). Danh sách rỗng / không có thì không làm gì. */
export function pushGrantedAccounts(list: GrantedCredential[] | null | undefined) {
	if (!list?.length) return;
	const seen = new Set(accounts.map((a) => a.user_id));
	const fresh = list.filter((a) => !seen.has(a.user_id));
	if (!fresh.length) return;
	accounts = [...accounts, ...fresh];
	emit();
}

/** Bọc kết quả API có `granted_accounts`: đẩy vào kho rồi trả nguyên kết quả. */
export function takeGrantedAccounts<T extends { granted_accounts?: GrantedCredential[] | null }>(result: T): T {
	pushGrantedAccounts(result?.granted_accounts);
	return result;
}
