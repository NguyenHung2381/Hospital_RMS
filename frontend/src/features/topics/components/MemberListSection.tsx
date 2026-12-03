import { AlertSvg as IcAlert, InfoSvg as IcInfo, TrashSvg as IcTrash, CheckSvg } from '@/assets/icons';
import type { Topic, TopicMember } from '../types/topic.type';
import { getInitials } from '../../../shared/utils/helper';
import { genMemberUsername, MEMBER_ROLE_CFG } from '../utils/topicHelpers';
import { Badge } from '@/shared/components';
import styles from '../pages/Topic.module.css';
import { CustomValuesInline, useFormConfig } from '@/shared/formConfig';

interface MemberListSectionProps {
	topic: Topic;
	members: TopicMember[];
	grantingIds: Set<string>;
	grantError: string;
	pendingMembers: TopicMember[];
	membersMissingEmail: TopicMember[];
	canGrantAccountsNoEmail: boolean;
	handleGrantAccountsNoEmail: () => void;
	handleGrantSingleMember: (memberId: string) => void;
	handleDeleteMember: (memberId: string) => void;
}

export function MemberListSection({
	topic,
	members,
	grantingIds,
	grantError,
	pendingMembers,
	membersMissingEmail,
	canGrantAccountsNoEmail,
	handleGrantAccountsNoEmail,
	handleGrantSingleMember,
	handleDeleteMember,
}: MemberListSectionProps) {
	// Trường tùy chỉnh thành viên khai ở cổng nhân viên (Cấu hình form 'topic_member')
	const cfg = useFormConfig('topic_member', 'portal');
	return (
		<>
			{pendingMembers.length > 0 && (
				<div className={styles.grantBar}>
					<div className={styles.grantBarText}>
						<IcInfo />
						{pendingMembers.length} thành viên chưa có tài khoản
					</div>
					<button
						type='button'
						className={styles.grantBarBtn}
						onClick={() => handleGrantAccountsNoEmail()}
						disabled={grantingIds.size > 0 || !canGrantAccountsNoEmail}
					>
						{grantingIds.size > 0 ? 'Đang cấp...' : 'Cấp tài khoản cho tất cả'}
					</button>
				</div>
			)}

			{(grantError || (pendingMembers.length > 0 && topic.status !== 'approved') || membersMissingEmail.length > 0) && (
				<div className={styles.warningBox}>
					{grantError && (
						<div className={styles.errorItem}>
							<IcAlert />
							<span>{grantError}</span>
						</div>
					)}

					{pendingMembers.length > 0 && topic.status !== 'approved' && (
						<div className={styles.warningItem}>
							<IcInfo />
							<span>Cần duyệt đề tài trước khi cấp tài khoản thành viên.</span>
						</div>
					)}

					{membersMissingEmail.length > 0 && (
						<div className={styles.warningItem}>
							<IcInfo />
							<span>
								{membersMissingEmail.length} thành viên chưa có email nên
								chưa thể tạo tài khoản.
							</span>
						</div>
					)}
				</div>
			)}

			{members.length === 0 ? (
				<p
					style={{
						fontSize: 13,
						color: 'var(--color-gray-400)',
						textAlign: 'center',
						padding: '32px 0',
					}}
				>
					Chưa có thành viên nào
				</p>
			) : (
				<div className={styles.memberList}>
					{members.map((m) => {
						const rc = MEMBER_ROLE_CFG[m.role];
						const isGranting = grantingIds.has(m.id);
						const expiryDate = m.account_expires_at
							? new Date(m.account_expires_at).toLocaleDateString('vi-VN', {
									day: '2-digit',
									month: '2-digit',
									year: 'numeric',
								})
							: null;
						return (
							<div
								key={m.id}
								className={styles.memberItem}
							>
								<div className={styles.memberAvatar}>
									{getInitials(m.ho_ten)}
								</div>
								<div className={styles.memberInfo}>
									<div className={styles.memberName}>{m.ho_ten}</div>
									<div className={styles.memberMeta}>
										{m.staff_number && <span>MNV: {m.staff_number} · </span>}
										{m.email} · {m.chuc_vu ?? 'N/A'}
									</div>
									<CustomValuesInline
										cfg={cfg}
										data={m.custom}
									/>
								</div>
								<div className={styles.memberRight}>
									<Badge tone={rc.tone}>{rc.label}</Badge>
									{m.account_granted ? (
										<div className={styles.memberAccountInfo}>
											<span className={`${styles.memberAccountGranted} icon-label`}>
												<CheckSvg aria-hidden='true' />
												{m.username}
											</span>
											{expiryDate && (
												<span className={styles.memberAccountExpiry}>
													HH đến {expiryDate}
												</span>
											)}
										</div>
									) : m.existing_account_name_mismatch ? (
										<div className={styles.memberAccountInfo}>
											<span
												style={{
													fontSize: 11,
													color: 'var(--status-danger-fg)',
													fontWeight: 600,
												}}
												title={`Tài khoản có cùng ${m.existing_account_match === 'email' ? 'email' : 'mã NV'} nhưng khác họ tên — cấp tài khoản sẽ không liên kết. Kiểm tra lại họ tên / ${m.existing_account_match === 'email' ? 'email' : 'mã NV'} của thành viên.`}
											>
												TK trùng {m.existing_account_match === 'email' ? 'email' : 'MNV'}, khác họ tên
											</span>
										</div>
									) : m.has_existing_account ? (
										<div className={styles.memberAccountInfo}>
											<span
												style={{
													fontSize: 11,
													color: 'var(--color-amber-600, #d97706)',
													fontWeight: 600,
												}}
											>
												Đã có TK
											</span>
											{m.staff_number && (
												<span
													style={{
														fontSize: 11,
														color: 'var(--color-gray-400)',
													}}
												>
													TK: {genMemberUsername(m.ho_ten, m.staff_number)}
												</span>
											)}
										</div>
									) : (
										<div
											style={{
												display: 'flex',
												flexDirection: 'column',
												alignItems: 'flex-end',
												gap: 2,
											}}
										>
											{m.staff_number && (
												<span
													style={{
														fontSize: 11,
														color: 'var(--color-gray-400)',
													}}
												>
													TK: {genMemberUsername(m.ho_ten, m.staff_number)}
												</span>
											)}
											<button
												type='button'
												className={styles.grantBtn}
												onClick={() => handleGrantSingleMember(m.id)}
												disabled={
													isGranting ||
													grantingIds.size > 0 ||
													!canGrantAccountsNoEmail
												}
											>
												{isGranting ? '...' : 'Cấp TK'}
											</button>
										</div>
									)}
								</div>
								<button
									type='button'
									className={`${styles.actionBtn} ${styles.danger}`}
									title='Xóa thành viên'
									aria-label={`Xóa thành viên ${m.ho_ten}`}
									onClick={() => handleDeleteMember(m.id)}
									style={{ marginLeft: 4, flexShrink: 0 }}
								>
									<IcTrash />
								</button>
							</div>
						);
					})}
				</div>
			)}
		</>
	);
}
