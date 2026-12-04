import { useSyncExternalStore } from 'react';
import { GrantedAccountsModal } from './index';
import { grantedAccountsStore } from './grantedAccountsStore';

/** Hộp thoại tài khoản vừa cấp ngầm (grantedAccountsStore) — gắn một lần ở AppProviders. */
export function GrantedAccountsHost() {
	const accounts = useSyncExternalStore(grantedAccountsStore.subscribe, grantedAccountsStore.getSnapshot);
	if (!accounts.length) return null;
	return (
		<GrantedAccountsModal
			accounts={accounts}
			onClose={grantedAccountsStore.clear}
		/>
	);
}
