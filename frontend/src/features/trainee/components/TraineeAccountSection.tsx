import { useState } from 'react';
import { KeySvg } from '@/assets/icons';
import { confirmDialog } from '@/shared/components';
import { showToast } from '@/shared/utils/feedback';
import {
	grantTraineeAccounts,
	resetTraineeAccountPassword,
	setTraineeAccountActive,
	type GrantedTraineeAccount,
} from '../api/traineeApi';
import type { Trainee } from '../types/trainee.type';
import { GrantedAccountsModal } from '@/shared/components/GrantedAccountsModal';
import ds from '../pages/TraineeDetail.module.css';
import styles from '../pages/Trainees.module.css';

/**
 * Tài khoản đăng nhập của học viên. Ngoại viện: tài khoản học viên CẤP RIÊNG (không hiện ở
 * trang Quản lý người dùng) — cấp / khóa / đặt lại mật khẩu ngay tại đây. Nội viện: dùng tài
 * khoản nhân viên (staff_user_id), chỉ hiện tài khoản đó / nút gắn, không cấp tài khoản học viên.
 */
export function TraineeAccountSection({
	trainee,
	canManage,
	onChanged,
}: {
	trainee: Trainee;
	canManage: boolean;
	onChanged: () => void;
}) {
	const [busy, setBusy] = useState(false);
	// Tài khoản + mật khẩu mặc định hiện sau khi cấp / đặt lại để sao chép gửi học viên
	const [shown, setShown] = useState<GrantedTraineeAccount[]>([]);
	const granted = trainee.account_granted && !!trainee.account_username;
	const active = trainee.account_active !== false;
	// Nội viện (từ 2026-12-04): không cấp tài khoản học viên, đăng nhập bằng tài khoản nhân viên.
	// Tài khoản học viên riêng đã cấp trước đó vẫn giữ và quản lý như cũ.
	const staffLinked = !granted && !!trainee.staff_user_id;
	const staffPending = !granted && !trainee.staff_user_id && trainee.is_employee;

	const run = async (action: () => Promise<void>, fallback: string) => {
		setBusy(true);
		try {
			await action();
			onChanged();
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : fallback);
		} finally {
			setBusy(false);
		}
	};

	const grant = () =>
		run(async () => {
			const r = await grantTraineeAccounts([trainee.id]);
			const staff = r.staff_accounts?.[0];
			if (staff) {
				showToast(
					'success',
					`Đã gắn tài khoản nhân viên${staff.username ? ` ${staff.username}` : ''} — học viên đăng nhập bằng tài khoản này`,
				);
			} else if (r.credentials.length) {
				setShown(r.credentials);
				showToast('success', 'Đã cấp tài khoản học viên');
			} else {
				showToast('error', r.skipped[0]?.reason ?? 'Không cấp được tài khoản');
			}
		}, 'Cấp tài khoản thất bại');

	const reset = async () => {
		const ok = await confirmDialog({
			title: 'Đặt lại mật khẩu?',
			message: `Đặt lại mật khẩu tài khoản ${trainee.account_username} về mật khẩu mặc định của học viên? Học viên sẽ bị đăng xuất khỏi mọi phiên.`,
			confirmLabel: 'Đặt lại mật khẩu',
		});
		if (!ok) return;
		void run(async () => {
			const r = await resetTraineeAccountPassword(trainee.id);
			if (r?.temporary_password && trainee.user_id && trainee.account_username) {
				setShown([
					{
						trainee_id: trainee.id,
						user_id: trainee.user_id,
						username: trainee.account_username,
						full_name: trainee.full_name,
						password_plain: r.temporary_password,
					},
				]);
			}
			showToast('success', 'Đã đặt lại mật khẩu');
		}, 'Đặt lại mật khẩu thất bại');
	};

	const toggle = async () => {
		if (
			active &&
			!(await confirmDialog({
				title: 'Khóa tài khoản?',
				message: `Khóa tài khoản ${trainee.account_username}? Học viên sẽ không đăng nhập được.`,
				confirmLabel: 'Khóa tài khoản',
				tone: 'danger',
			}))
		)
			return;
		void run(async () => {
			await setTraineeAccountActive(trainee.id, !active);
			showToast('success', active ? 'Đã khóa tài khoản' : 'Đã mở khóa tài khoản');
		}, 'Cập nhật tài khoản thất bại');
	};

	return (
		<section className={ds.infoSection}>
			<h3 className={ds.infoSectionTitle}>
				{staffLinked || staffPending ? 'Tài khoản đăng nhập' : 'Tài khoản học viên'}
			</h3>
			<div className={ds.infoGrid}>
				<div className={ds.infoItem}>
					<span className={ds.factLabel}>{staffLinked || staffPending ? 'Tài khoản nhân viên' : 'Tên đăng nhập'}</span>
					<span className={granted || staffLinked ? ds.infoValue : ds.infoEmpty}>
						{granted
							? trainee.account_username
							: staffLinked
								? (trainee.staff_username ?? trainee.staff_user_id)
								: staffPending
									? 'Chưa gắn'
									: 'Chưa cấp'}
					</span>
				</div>
				{granted && (
					<div className={ds.infoItem}>
						<span className={ds.factLabel}>Trạng thái</span>
						<span>
							<span className={active ? ds.chipDone : ds.chipMissing}>
								{active ? 'Đang hoạt động' : 'Đã khóa'}
							</span>
						</span>
					</div>
				)}
				<div className={`${ds.infoItem} ${ds.infoItemFull}`}>
					<span className={ds.factLabel}>
						{staffLinked
							? 'Học viên nội viện đăng nhập bằng tài khoản nhân viên để học (Khóa học của tôi): không cấp tài khoản học viên riêng. Đổi / quên mật khẩu xử lý ở trang Quản lý người dùng.'
							: staffPending
								? 'Học viên nội viện không được cấp tài khoản học viên riêng mà dùng tài khoản nhân viên. Bấm "Gắn tài khoản nhân viên" để tìm tài khoản cùng họ tên + ngày sinh. Người không còn là nhân viên thì bỏ đánh dấu "Là nhân viên bệnh viện" để cấp tài khoản học viên.'
								: `Tài khoản học viên được cấp riêng cho học viên ngoại viện${granted && trainee.is_employee ? ' (hồ sơ nội viện này được cấp trước khi nội viện chuyển sang dùng tài khoản nhân viên)' : ''}. Tên đăng nhập là số CCCD của học viên (hồ sơ phải có CCCD); mật khẩu mặc định CDT@2026 — phải đổi ở lần đăng nhập đầu. Xóa hoặc ngừng hồ sơ học viên sẽ khóa tài khoản.`}
					</span>
				</div>
			</div>
			{canManage && !staffLinked && (
				<div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
					{!granted ? (
						<button type='button'
							className={styles.btnGhost}
							onClick={() => void grant()}
							disabled={busy}
						>
							<KeySvg /> {staffPending ? 'Gắn tài khoản nhân viên' : 'Cấp tài khoản'}
						</button>
					) : (
						<>
							<button type='button'
								className={styles.btnGhost}
								onClick={() => void reset()}
								disabled={busy}
							>
								<KeySvg /> Đặt lại mật khẩu
							</button>
							<button type='button'
								className={styles.btnGhost}
								onClick={() => void toggle()}
								disabled={busy}
							>
								{active ? 'Khóa tài khoản' : 'Mở khóa tài khoản'}
							</button>
						</>
					)}
				</div>
			)}
			{shown.length > 0 && (
				<GrantedAccountsModal
					accounts={shown}
					audience='trainee'
					onClose={() => setShown([])}
				/>
			)}
		</section>
	);
}
