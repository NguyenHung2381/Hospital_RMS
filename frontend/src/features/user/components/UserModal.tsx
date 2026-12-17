import { Toggle } from '@/shared/components/Input/Toggle';
import { FormField } from '@/shared/components/Input/FormField';
import { PasswordInput } from '@/shared/components/Input/PasswordInput';
import { Modal, SearchableSelect, ToggleField } from '@/shared/components';
import { ChevDSvg, EditSvg, KeySvg } from '@/assets/icons';
import { useState } from 'react';
import type { SimpleItem } from '../api/userApi';
import styles from '../pages/UserList.module.css';
import type { FormErrors, User, UserForm } from '../types/user.type';
import { getInitials } from '../../../shared/utils/helper';
import { suggestUsername } from '../utils/userHelpers';
import { checkPassword } from '../../../shared/utils/password';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';
import { useFormDirty } from '@/shared/hooks/useFormDirty';

function Avatar({
	name,
	cls,
	size = 'md',
}: {
	name: string;
	cls: string;
	size?: 'sm' | 'md' | 'lg';
}) {
	const sizeCls =
		`avatar${size.charAt(0).toUpperCase() + size.slice(1)}` as keyof typeof styles;
	return (
		<div
			className={`${styles.avatar} ${styles[cls as keyof typeof styles]} ${styles[sizeCls]}`}
		>
			{getInitials(name)}
		</div>
	);
}

interface UserModalProps {
	mode: 'create' | 'edit';
	user?: User;
	departments: SimpleItem[];
	roles: SimpleItem[];
	defaultDeptId?: string;
	onClose: () => void;
	onSave: (form: UserForm) => Promise<void>;
}

export function UserModal({
	mode,
	user,
	departments,
	roles,
	defaultDeptId,
	onClose,
	onSave,
}: UserModalProps) {
	const [form, setForm] = useState<UserForm>({
		username: user?.username ?? '',
		staff_number: user?.staff_number != null ? String(user.staff_number) : '',
		full_name: user?.full_name ?? '',
		email: user?.email ?? '',
		department_id: user?.department_id ?? defaultDeptId ?? '',
		role_id: user?.role_id ?? '',
		is_active: user?.is_active ?? true,
		// Để trống ⇒ server đặt mật khẩu = tên đăng nhập (bắt đổi ở lần đăng nhập đầu)
		password: '',
	});
	// Esc / bấm nền / X / Hủy hỏi lại khi form đã sửa (Modal `dirty`)
	const dirty = useFormDirty(form);
	const [errors, setErrors] = useState<FormErrors>({});
	const { loading, run } = useAsyncAction();
	const [usernameTouched, setUsernameTouched] = useState(mode === 'edit');
	// Ô tên đăng nhập đang chứa gợi ý tự sinh (chưa sửa tay) ⇒ vào ô là chọn hết, gõ là thay cả
	// gợi ý thay vì nối đuôi ("qtv_99001qa_test…"). Sửa tay rồi thì ô hoạt động bình thường.
	const usernameIsSuggestion = mode === 'create' && !usernameTouched && form.username !== '';
	const [saveError, setSaveError] = useState<string | null>(null);

	const set = (field: keyof UserForm, value: unknown) => {
		if (field === 'username') setUsernameTouched(true);
		setForm((p) => {
			const next = { ...p, [field]: value };
			if (
				mode === 'create' &&
				!usernameTouched &&
				(field === 'full_name' || field === 'staff_number')
			) {
				next.username = suggestUsername(
					field === 'full_name' ? (value as string) : p.full_name,
					field === 'staff_number' ? (value as string) : p.staff_number,
				);
			}
			return next;
		});
		if (errors[field as string])
			setErrors((p) => {
				const n = { ...p };
				delete n[field as string];
				return n;
			});
	};

	const validate = (): boolean => {
		const e: FormErrors = {};
		if (!form.full_name.trim()) e.full_name = 'Vui lòng nhập họ và tên';
		const staffNumStr = String(form.staff_number ?? '').trim();
		// Bắt buộc khi tạo mới (nhãn có *); tài khoản cũ không có mã (vd tài khoản khoa) vẫn sửa được
		if (!staffNumStr) {
			if (mode === 'create') e.staff_number = 'Vui lòng nhập mã nhân viên';
		} else if (!/^\d{1,9}$/.test(staffNumStr))
			e.staff_number = 'Mã nhân viên chỉ gồm chữ số (tối đa 9 chữ số)';
		if (!form.username.trim()) e.username = 'Vui lòng nhập tên đăng nhập';
		else if (form.username.length < 3)
			e.username = 'Tên đăng nhập ít nhất 3 ký tự';
		if (form.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email))
			e.email = 'Email không hợp lệ';
		if (!form.department_id) e.department_id = 'Vui lòng chọn khoa/phòng';
		if (!form.role_id) e.role_id = 'Vui lòng chọn vai trò';
		if (form.password) {
			const pwdError = checkPassword(form.password, form.username);
			if (pwdError) e.password = pwdError;
		}
		setErrors(e);
		return Object.keys(e).length === 0;
	};

	const handleSubmit = async () => {
		if (!validate()) return;
		setSaveError(null);
		await run(async () => {
			await onSave(form);
		}, 'Có lỗi xảy ra', setSaveError);
	};

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			icon={mode === 'create' ? <KeySvg /> : <EditSvg />}
			iconStyle={
				mode === 'create'
					? { background: 'var(--tone-amber-bg)', color: 'var(--tone-amber-fg)' }
					: { background: 'var(--tone-blue-bg)', color: 'var(--tone-blue-fg)' }
			}
			title={mode === 'create' ? 'Cấp tài khoản mới' : 'Chỉnh sửa tài khoản'}
			subtitle={mode === 'create' ? undefined : (user?.full_name ?? user?.username)}
			className={styles.modal}
			bodyClassName={styles.modalBody}
			footer={
				<>
					{saveError && (
						<span
							className={styles.fieldError}
							style={{ flex: 1 }}
						>
							{saveError}
						</span>
					)}
					<button
						type='button'
						className={styles.btnCancel}
						onClick={onClose}
					>
						Hủy
					</button>
					<button
						type='button'
						className={
							mode === 'create' ? styles.btnConfirmAmber : styles.btnConfirmBlue
						}
						onClick={() => void handleSubmit()}
						disabled={loading}
					>
						{loading ? (
							<>
								<span
									className={`${styles.spinner} ${mode === 'create' ? styles.spinnerDark : ''}`}
								/>{' '}
								Đang lưu...
							</>
						) : mode === 'create' ? (
							'Cấp tài khoản'
						) : (
							'Lưu thay đổi'
						)}
					</button>
				</>
			}
		>
			<div className={styles.formSection}>Thông tin cá nhân</div>
			<div className={styles.formRow}>
				<FormField
					htmlFor='full_name'
					label='Họ và tên'
					required
					error={errors.full_name}
				>
					<input
						id='full_name'
						className={`${styles.formInput} ${errors.full_name ? styles.inputError : ''}`}
						placeholder='Nguyễn Văn A'
						value={form.full_name}
						onChange={(e) => set('full_name', e.target.value)}
					/>
				</FormField>
				<FormField
					htmlFor='staff_number'
					label='Mã nhân viên'
					required={mode === 'create'}
					error={errors.staff_number}
				>
					<input
						id='staff_number'
						className={`${styles.formInput} ${errors.staff_number ? styles.inputError : ''}`}
						placeholder='vd: 1234'
						value={form.staff_number}
						onChange={(e) => set('staff_number', e.target.value.trim())}
					/>
				</FormField>
			</div>
			<div className={styles.formRow}>
				<div className={styles.formRowFull}>
					<FormField
						htmlFor='email'
						label='Email'
						error={errors.email}
					>
						<input
							id='email'
							type='email'
							className={`${styles.formInput} ${errors.email ? styles.inputError : ''}`}
							placeholder='email@bvhndk.vn'
							value={form.email}
							onChange={(e) => set('email', e.target.value)}
						/>
					</FormField>
				</div>
			</div>

			<div className={styles.formSection}>Thông tin tài khoản</div>
			<div className={styles.formRow}>
				<FormField
					htmlFor='username'
					label='Tên đăng nhập'
					required
					error={errors.username}
				>
					<input
						id='username'
						className={`${styles.formInput} ${errors.username ? styles.inputError : ''}`}
						placeholder='vd: bsnguyen_a'
						value={form.username}
						onFocus={(e) => {
							if (usernameIsSuggestion) e.currentTarget.select();
						}}
						onMouseDown={(e) => {
							// Bấm chuột đặt con trỏ sau khi focus ⇒ mất phần chọn: tự focus (→ onFocus chọn hết)
							if (usernameIsSuggestion && document.activeElement !== e.currentTarget) {
								e.preventDefault();
								e.currentTarget.focus();
							}
						}}
						onChange={(e) =>
							set(
								'username',
								e.target.value.toLowerCase().replace(/\s/g, ''),
							)
						}
						disabled={mode === 'edit'}
						style={mode === 'edit' ? { opacity: 0.6 } : {}}
					/>
				</FormField>
				{mode === 'create' && (
					<FormField
						htmlFor='password'
						label='Mật khẩu tạm'
						error={errors.password}
						// Ô hẹp (cạnh nút "Tạo ngẫu nhiên") nên placeholder bị cắt — ghi rõ quy tắc ở dòng gợi ý
						hint='Để trống thì mật khẩu = tên đăng nhập; người dùng phải đổi ở lần đăng nhập đầu.'
					>
						<PasswordInput
							id='password'
							value={form.password}
							onChange={(v) => set('password', v)}
							placeholder='Mặc định: tên đăng nhập'
							generate
							invalid={!!errors.password}
							className={styles.formInput}
						/>
					</FormField>
				)}
				{mode === 'edit' && (
					<FormField
						htmlFor='password'
						label='Mật khẩu mới'
						error={errors.password}
					>
						<PasswordInput
							id='password'
							value={form.password}
							onChange={(v) => set('password', v)}
							placeholder='(để trống = giữ nguyên)'
							invalid={!!errors.password}
							className={styles.formInput}
						/>
					</FormField>
				)}
			</div>

			<div className={styles.formSection}>Phân công &amp; vai trò</div>
			<div className={styles.formRow}>
				<FormField
					htmlFor='department_id'
					label='Khoa/phòng'
					required
					error={errors.department_id}
				>
					<SearchableSelect
						id='department_id'
						options={[{ id: '', name: '— Chọn khoa/phòng —' }, ...departments]}
						value={form.department_id}
						onChange={(id) => set('department_id', id)}
						placeholder='— Chọn khoa/phòng —'
						searchPlaceholder='Tìm khoa/phòng...'
						hasError={!!errors.department_id}
					/>
				</FormField>
				<FormField
					htmlFor='role_id'
					label='Vai trò'
					required
					error={errors.role_id}
				>
					<div className={styles.selectWrapper}>
						<select
							id='role_id'
							className={styles.formSelect}
							value={form.role_id}
							onChange={(e) => set('role_id', e.target.value)}
						>
							<option value=''>— Chọn vai trò —</option>
							{roles.map((r) => (
								<option
									key={r.id}
									value={r.id}
								>
									{r.name}
								</option>
							))}
						</select>
						<ChevDSvg />
					</div>
				</FormField>
			</div>

			<ToggleField
				label='Tài khoản đang hoạt động'
				help='Tắt để tạm khóa tài khoản.'
				checked={form.is_active}
				onChange={(next) => set('is_active', next)}
			/>
		</Modal>
	);
}

export { Avatar, Toggle };
