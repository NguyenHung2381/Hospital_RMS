import { useEffect, useState } from 'react';
import { Modal, ModalActions } from '@/shared/components';
import m from '@/shared/components/Modal/Modal.module.css';
import { InfoSvg, TrashSvg } from '@/assets/icons';
import { getDepartmentUsage, type DeptUsage } from '../api/departmentApi';
import type { Department } from '../types/department.type';

/**
 * Xóa khoa/phòng: tải số dữ liệu đang trỏ tới khoa (GET /departments/:id/usage) trước khi
 * cho xác nhận. Còn tài khoản, học viên, khoa con, đề tài, chương trình đào tạo… thì khóa nút
 * — phải chuyển sang khoa khác trước (backend cũng chặn 409). Các liên kết phụ (đề tài phối
 * hợp, khoa bắt buộc dự sinh hoạt khoa học, bài học gán khoa) chỉ báo là sẽ xóa kèm.
 */
export function DeptDeleteModal({
	dept,
	onClose,
	onConfirm,
	loading,
}: {
	dept: Department;
	onClose: () => void;
	onConfirm: () => void;
	loading: boolean;
}) {
	const [usage, setUsage] = useState<DeptUsage | null>(null);
	const [loadError, setLoadError] = useState('');

	useEffect(() => {
		let alive = true;
		getDepartmentUsage(dept.id)
			.then((u) => alive && setUsage(u))
			.catch((err) => {
				if (alive)
					setLoadError(
						err instanceof Error ? err.message : 'Không tải được dữ liệu liên kết của khoa/phòng',
					);
			});
		return () => {
			alive = false;
		};
	}, [dept.id]);

	const blockers = usage?.items.filter((it) => it.blocks) ?? [];
	const cleanups = usage?.items.filter((it) => !it.blocks) ?? [];
	const canDelete = !!usage?.can_delete;

	return (
		<Modal
			open
			onClose={onClose}
			title='Xóa khoa/phòng'
			subtitle={dept.name}
			icon={<TrashSvg />}
			tone='danger'
			size='sm'
			closeOnBackdrop={!loading}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={onConfirm}
					loading={loading}
					disabled={!canDelete}
					confirmLabel='Xác nhận xóa'
					danger
				/>
			}
		>
			<div className={m.stack}>
				{!usage && !loadError && (
					<p
						className={m.deleteDesc}
						role='status'
					>
						Đang kiểm tra dữ liệu đang liên kết với khoa/phòng…
					</p>
				)}
				{loadError && <div className={m.error}>{loadError}</div>}
				{usage && !canDelete && (
					<>
						<p className={m.deleteDesc}>
							Không thể xóa <strong>{dept.name}</strong> ({dept.abbreviation}) vì khoa/phòng vẫn còn:
						</p>
						<ul className={m.deleteDesc}>
							{blockers.map((it) => (
								<li key={it.key}>
									<strong>{it.count}</strong> {it.label}
								</li>
							))}
						</ul>
						<div className={m.warnBox}>
							<InfoSvg />
							<span>Hãy chuyển các dữ liệu trên sang khoa/phòng khác trước khi xóa.</span>
						</div>
					</>
				)}
				{usage && canDelete && (
					<>
						<p className={m.deleteDesc}>
							Bạn có chắc muốn xóa <strong>{dept.name}</strong> ({dept.abbreviation}) khỏi hệ thống?
						</p>
						{cleanups.length > 0 && (
							<div className={m.warnBox}>
								<InfoSvg />
								<span>
									Liên kết sau sẽ được xóa kèm:{' '}
									{cleanups.map((it, i) => (
										<span key={it.key}>
											{i > 0 && ', '}
											<strong>{it.count}</strong> {it.label}
										</span>
									))}
									.
								</span>
							</div>
						)}
					</>
				)}
			</div>
		</Modal>
	);
}
