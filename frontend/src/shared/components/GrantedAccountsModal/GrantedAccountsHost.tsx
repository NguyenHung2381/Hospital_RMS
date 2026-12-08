import { useSyncExternalStore } from 'react';
import { GrantedAccountsModal } from './index';
import { grantedAccountsStore } from './grantedAccountsStore';

/** Hộp thoại tài khoản vừa cấp ngầm (grantedAccountsStore) — gắn một lần ở AppProviders.
 *  Kho chỉ nhận tài khoản HỌC VIÊN (duyệt / ghi danh khóa học) ⇒ lời nhắc mật khẩu mặc định. */
export function GrantedAccountsHost() {
	const accounts = useSyncExternalStore(grantedAccountsStore.subscribe, grantedAccountsStore.getSnapshot);
	if (!accounts.length) return null;
	return (
		<GrantedAccountsModal
			accounts={accounts}
			audience='trainee'
			onClose={grantedAccountsStore.clear}
		/>
	);
}
