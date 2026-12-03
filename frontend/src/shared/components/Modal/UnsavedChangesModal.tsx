import type { ReactNode } from 'react';
import type { Blocker } from 'react-router-dom';
import { Button } from '../Button';
import { Modal } from './index';

/**
 * Hộp "Rời trang khi chưa lưu?" cho `useUnsavedChangesGuard`:
 *
 *   const { blocker } = useUnsavedChangesGuard(dirty);
 *   <UnsavedChangesModal blocker={blocker}>Còn 2 mục chưa lưu…</UnsavedChangesModal>
 */
export function UnsavedChangesModal({ blocker, children }: { blocker: Blocker; children?: ReactNode }) {
	return (
		<Modal
			open={blocker.state === 'blocked'}
			onClose={() => blocker.reset?.()}
			title='Rời trang khi chưa lưu?'
			size='sm'
			footer={
				<>
					<Button
						variant='secondary'
						onClick={() => blocker.reset?.()}
					>
						Ở lại
					</Button>
					<Button
						variant='danger'
						onClick={() => blocker.proceed?.()}
					>
						Bỏ thay đổi & rời trang
					</Button>
				</>
			}
		>
			{children ?? 'Trang còn thay đổi chưa lưu. Rời trang bây giờ sẽ mất các thay đổi này.'}
		</Modal>
	);
}
