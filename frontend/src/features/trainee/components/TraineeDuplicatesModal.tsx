import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { LayersSvg, UsersSvg } from '@/assets/icons';
import { Badge, Button, Modal, Tabs, confirmDialog } from '@/shared/components';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN } from '@/shared/utils/formatDate';
import { dismissTraineeDuplicates, getTraineeDuplicates } from '../api/traineeApi';
import type { TraineeDuplicateGroup, TraineeDuplicateReason } from '../types/trainee.type';
import { MemberData } from './TraineeMergeModal';
import { TraineeMergeHistory } from './TraineeMergeHistory';
import styles from './TraineeMerge.module.css';
import { errorMessage } from '@/shared/utils/errorMessage';
import { traineeDetailState } from '../utils/detailNav';

const DUPLICATE_REASON_LABEL: Record<TraineeDuplicateReason, string> = {
	NAME_DOB: 'Cùng tên + ngày sinh',
	NAME_PHONE: 'Cùng tên + điện thoại',
	NAME_EMAIL: 'Cùng tên + email',
	PHONE_DOB: 'Cùng điện thoại + ngày sinh',
};


/**
 * Danh sách nhóm học viên nghi trùng (GET /trainees/duplicates): mở hộp gộp cho từng nhóm hoặc
 * đánh dấu "không phải cùng một người". Tab "Đã gộp": lịch sử gộp + hoàn tác.
 * refreshKey đổi ⇒ tải lại (sau khi gộp / hoàn tác).
 */
export function TraineeDuplicatesModal({
	refreshKey,
	canMerge,
	onClose,
	onMerge,
	onChanged,
	onUndone,
}: {
	refreshKey: number;
	canMerge: boolean;
	onClose: () => void;
	onMerge: (traineeIds: string[]) => void;
	/** Số nhóm còn lại sau khi tải / bỏ qua */
	onChanged: (total: number) => void;
	/** Vừa hoàn tác 1 lần gộp — trang tải lại danh sách học viên */
	onUndone: () => void;
}) {
	const [tab, setTab] = useState<'duplicates' | 'merged'>('duplicates');
	const [groups, setGroups] = useState<TraineeDuplicateGroup[] | null>(null);
	const [error, setError] = useState('');
	const [busyKey, setBusyKey] = useState('');

	useEffect(() => {
		let stale = false;
		getTraineeDuplicates()
			.then((r) => {
				if (stale) return;
				setGroups(r.groups);
				setError('');
				onChanged(r.total);
			})
			.catch((e) => {
				if (!stale) setError(errorMessage(e, 'Không tải được danh sách học viên trùng'));
			});
		return () => {
			stale = true;
		};
		// onChanged đổi mỗi lần render của trang — chỉ tải lại theo refreshKey
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [refreshKey]);

	const dismiss = async (g: TraineeDuplicateGroup) => {
		const ok = await confirmDialog({
			title: 'Không phải cùng một người?',
			message: `${g.members.map((m) => m.full_name).join(', ')} sẽ không hiện lại trong danh sách học viên trùng.`,
			confirmLabel: 'Đúng, khác người',
		});
		if (!ok) return;
		setBusyKey(g.key);
		try {
			await dismissTraineeDuplicates(g.members.map((m) => m.id));
			const rest = (groups ?? []).filter((x) => x.key !== g.key);
			setGroups(rest);
			onChanged(rest.length);
		} catch (e) {
			showToast('error', errorMessage(e, 'Không lưu được'));
		} finally {
			setBusyKey('');
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			size='xl'
			icon={<UsersSvg />}
			title='Học viên trùng'
			subtitle='Hồ sơ cùng tên và cùng ngày sinh / điện thoại / email, hoặc cùng điện thoại và ngày sinh'
		>
			<Tabs
				aria-label='Học viên trùng'
				className={styles.tabs}
				value={tab}
				onChange={(id) => setTab(id as 'duplicates' | 'merged')}
				items={[
					{ id: 'duplicates', label: 'Nghi trùng', badge: groups?.length || undefined },
					{ id: 'merged', label: 'Đã gộp' },
				]}
			/>
			{tab === 'merged' ? (
				<TraineeMergeHistory
					refreshKey={refreshKey}
					canUndo={canMerge}
					onUndone={onUndone}
				/>
			) : error ? (
				<div className={styles.blocker}>{error}</div>
			) : !groups ? (
				<div className={styles.loading}>Đang tìm học viên trùng…</div>
			) : groups.length === 0 ? (
				<div className={styles.empty}>Không có học viên nào nghi trùng.</div>
			) : (
				<div className={styles.groupList}>
					{groups.map((g) => (
						<section
							key={g.key}
							className={styles.group}
							aria-label={`Nhóm ${g.members.map((m) => m.full_name).join(', ')}`}
						>
							<div className={styles.groupHead}>
								<div className={styles.groupReasons}>
									{g.reasons.map((r) => (
										<Badge
											key={r}
											tone={r === 'NAME_DOB' ? 'amber' : 'gray'}
										>
											{DUPLICATE_REASON_LABEL[r]}
										</Badge>
									))}
								</div>
								{canMerge && (
									<div className={styles.groupActions}>
										<Button
											variant='ghost'
											size='sm'
											disabled={busyKey === g.key}
											onClick={() => dismiss(g)}
										>
											Không phải trùng
										</Button>
										<Button
											variant='secondary'
											size='sm'
											icon={<LayersSvg />}
											disabled={busyKey === g.key}
											onClick={() => onMerge(g.members.map((m) => m.id))}
										>
											Gộp
										</Button>
									</div>
								)}
							</div>
							{g.members.map((m) => (
								<div
									key={m.id}
									className={styles.groupMember}
								>
									<div className={styles.groupMemberMain}>
										<Link
											to={`/admin/trainees/${m.id}?tab=info`}
											state={traineeDetailState('Về danh bạ học viên')}
											className={styles.groupMemberName}
										>
											{m.full_name}
										</Link>
										<span className={styles.memberId}>
											{m.id} · tạo {formatDateVN(m.created_at)}
										</span>
									</div>
									<div className={styles.groupMemberMore}>
										<span className={styles.facts}>
											{[
												m.dob ? `Sinh ${formatDateVN(m.dob)}` : null,
												m.national_id ? `CCCD ${m.national_id}` : null,
												m.phone,
												m.email,
											]
												.filter(Boolean)
												.join(' · ') || 'Chưa có thông tin liên hệ'}
										</span>
										<MemberData m={m} />
									</div>
								</div>
							))}
						</section>
					))}
				</div>
			)}
		</Modal>
	);
}
