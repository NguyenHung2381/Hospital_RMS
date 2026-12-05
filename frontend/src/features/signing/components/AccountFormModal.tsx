import { HelpTip, Modal, ModalActions, ToggleField } from '@/shared/components';
import { FormField } from '@/shared/components/Input/FormField';
import { PasswordInput } from '@/shared/components/Input/PasswordInput';
import m from '@/shared/components/Modal/Modal.module.css';
import base from '@/shared/components/Table/CrudPage.module.css';
import { useId, useState } from 'react';
import type { SigningAccount, SigningAccountForm } from '../types/signing.type';
import type { UserOption } from '../api/signRequestApi';
import { UserSearch } from './UserSearch';
import styles from '../pages/SigningAdmin.module.css';

/**
 * Thêm / sửa tài khoản ký số: chứng thư bệnh viện, hoặc quản trị cấp sẵn chứng thư cho 1 cán bộ
 * (cán bộ nhận thông báo, tự quản lý tiếp ở Hồ sơ cá nhân). Sửa: API key / secret để trống = giữ nguyên.
 */
export function AccountFormModal({
	account,
	loading,
	onClose,
	onSave,
}: {
	account: SigningAccount | null;
	loading: boolean;
	onClose: () => void;
	onSave: (d: SigningAccountForm) => void;
}) {
	const uid = useId();
	const [kind, setKind] = useState<'organization' | 'personal'>(account?.kind ?? 'organization');
	const [owner, setOwner] = useState<UserOption | null>(null);
	const isOrg = kind === 'organization';
	const initial: SigningAccountForm = {
		label: account?.label ?? '',
		region: account?.region ?? 'hn10',
		api_key: '',
		secret: '',
		use_for_certificates: account?.use_for_certificates ?? false,
	};
	const [form, setForm] = useState<SigningAccountForm>(initial);
	const dirty = JSON.stringify(form) !== JSON.stringify(initial);
	const set = <K extends keyof SigningAccountForm>(k: K, v: SigningAccountForm[K]) =>
		setForm((f) => ({ ...f, [k]: v }));
	const missing =
		!account && (!form.label.trim() || !form.api_key.trim() || !form.secret.trim() || (!isOrg && !owner));

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			title={account ? 'Sửa tài khoản ký số' : 'Thêm tài khoản ký số'}
			subtitle={
				account
					? account.kind === 'personal'
						? `Chứng thư cá nhân của ${account.user_name ?? account.user_id}`
						: account.cert_subject ?? undefined
					: undefined
			}
			className={base.modal}
			fixedHeight={!account}
			bodyClassName={base.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() =>
						onSave(
							account
								? form
								: { ...form, kind, user_id: isOrg ? null : (owner?.id ?? null), use_for_certificates: isOrg && form.use_for_certificates },
						)
					}
					loading={loading}
					disabled={missing}
					confirmLabel={account ? 'Lưu thay đổi' : 'Thêm và kiểm tra kết nối'}
				/>
			}
		>
			{!account && (
				<div className={m.formGroup}>
					<span className={m.formLabelRow}>
						<span
							id={`${uid}-kind`}
							className={m.formLabel}
						>
							Loại chứng thư
						</span>
						<HelpTip>
							Chứng thư bệnh viện: con dấu / chứng thư tổ chức, dùng ký giấy chứng nhận. Cấp cho cán bộ: chứng thư
							cá nhân bệnh viện mua cho cán bộ — cán bộ được báo.
						</HelpTip>
					</span>
					<div
						className={styles.kindPick}
						role='radiogroup'
						aria-labelledby={`${uid}-kind`}
					>
						{(
							[
								['organization', 'Chứng thư bệnh viện'],
								['personal', 'Cấp cho cán bộ'],
							] as const
						).map(([k, t]) => (
							<button
								key={k}
								type='button'
								role='radio'
								aria-checked={kind === k}
								className={kind === k ? `${styles.kindOpt} ${styles.kindOn}` : styles.kindOpt}
								onClick={() => setKind(k)}
							>
								<span className={styles.kindTitle}>{t}</span>
							</button>
						))}
					</div>
				</div>
			)}
			{!account && !isOrg && (
				<FormField
					label='Cán bộ sở hữu chứng thư'
					required
				>
					{owner ? (
						<div className={styles.owner}>
							<span>{owner.full_name}</span>
							<button
								type='button'
								className={styles.textAction}
								onClick={() => setOwner(null)}
							>
								Đổi
							</button>
						</div>
					) : (
						<UserSearch
							exclude={new Set()}
							onPick={(u) => {
								setOwner(u);
								if (!form.label.trim()) set('label', `Chứng thư cá nhân — ${u.full_name}`);
							}}
							placeholder='Gõ tên hoặc mã nhân viên'
						/>
					)}
				</FormField>
			)}
			<FormField
				label='Tên hiển thị'
				required
			>
				<input
					className={base.formInput}
					value={form.label}
					onChange={(e) => set('label', e.target.value)}
					placeholder='VD: Chứng thư Bệnh viện HNĐK Nghệ An'
					maxLength={200}
					autoFocus
				/>
			</FormField>
			<FormField
				label='Vùng máy chủ'
				help='Phần sau "sign-" trong địa chỉ nhà cung cấp gửi, vd sign-hn10.vin-hsm.com → hn10.'
			>
				<input
					className={`${base.formInput} ${styles.mono}`}
					value={form.region}
					onChange={(e) => set('region', e.target.value)}
					placeholder='hn10'
					maxLength={20}
				/>
			</FormField>
			<FormField
				label='API key'
				required={!account}
				help='Tài khoản dịch vụ ký số VIN-HSM — mỗi tài khoản gắn với 1 chứng thư.'
			>
				<input
					className={`${base.formInput} ${styles.mono}`}
					value={form.api_key}
					onChange={(e) => set('api_key', e.target.value)}
					placeholder={account ? `Để trống = giữ ${account.api_key}` : 'Chuỗi do VIN-HSM cấp'}
					autoComplete='off'
					spellCheck={false}
					maxLength={200}
				/>
			</FormField>
			<FormField
				label='Secret'
				required={!account}
				help='Mã hóa trên máy chủ, không hiện lại sau khi lưu.'
			>
				<PasswordInput
					className={base.formInput}
					value={form.secret}
					onChange={(v: string) => set('secret', v)}
					placeholder={account ? 'Để trống = giữ secret cũ' : 'Secret do VIN-HSM cấp'}
					autoComplete='new-password'
				/>
			</FormField>
			{isOrg && (
				<ToggleField
					label='Dùng ký giấy chứng nhận CME'
					help='Giấy chứng nhận xuất có chọn "Ký số" sẽ ký bằng chứng thư này. Chỉ 1 tài khoản được chọn — bật ở đây sẽ bỏ chọn tài khoản khác.'
					checked={form.use_for_certificates}
					onChange={(next) => set('use_for_certificates', next)}
				/>
			)}
		</Modal>
	);
}
