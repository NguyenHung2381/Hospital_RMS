import { Modal, ModalActions } from '@/shared/components';
import React, { useId, useState } from 'react';
import { UserCheckSvg } from '@/assets/icons';
import { formatDateOr } from '@/shared/utils';
import { EMPTY_FORM, type Lecturer, type LecturerFormData } from '../types/lecturer.type';
import styles from '../pages/Lecturers.module.css';
import m from '@/shared/components/Modal/Modal.module.css';
import { CfgField, CustomFields, useFormConfig, type CustomValues } from '@/shared/formConfig';
import { useFormDirty } from '@/shared/hooks/useFormDirty';

export function LecturerFormModal({
	mode,
	lecturer,
	onClose,
	onSave,
	loading,
}: {
	mode: 'add' | 'edit';
	lecturer?: Lecturer;
	onClose: () => void;
	onSave: (d: LecturerFormData) => void;
	loading: boolean;
}) {
	const [form, setForm] = useState<LecturerFormData>(
		lecturer
			? {
					full_name: lecturer.full_name,
					specialty: lecturer.specialty ?? '',
					is_external: lecturer.is_external,
					phone: lecturer.phone ?? '',
					email: lecturer.email ?? '',
				}
			: EMPTY_FORM,
	);
	// Nhãn / bắt buộc / giới hạn / trường tùy chỉnh theo Cấu hình form
	const cfg = useFormConfig('lecturer', 'admin');
	const [custom, setCustom] = useState<CustomValues>(lecturer?.custom ?? {});
	// Esc / bấm nền / X / Hủy hỏi lại khi form đã sửa (Modal `dirty`)
	const dirty = useFormDirty(form, custom);
	const [errors, setErrors] = useState<Record<string, string>>({});
	// CfgField nối nhãn theo htmlFor nên mỗi ô cần id tương ứng
	const uid = useId();
	const fid = (name: string) => `${uid}-${name}`;

	const set =
		(k: keyof LecturerFormData) => (e: React.ChangeEvent<HTMLInputElement>) => {
			setForm((f) => ({ ...f, [k]: e.target.value }));
			setErrors((er) => ({ ...er, [k]: '' }));
		};

	const validate = () => {
		const err: Record<string, string> = cfg.validate({ ...form }, custom, { mode: mode === 'add' ? 'create' : 'edit' });
		if (!form.full_name.trim()) err.full_name ||= 'Vui lòng nhập họ tên';
		if (form.email && !/^\S+@\S+\.\S+$/.test(form.email)) err.email = 'Email không hợp lệ';
		setErrors(err);
		return !Object.values(err).some(Boolean);
	};

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			icon={<UserCheckSvg />}
			title={mode === 'add' ? 'Thêm giảng viên' : 'Chỉnh sửa giảng viên'}
			subtitle={mode === 'add' ? 'Thêm giảng viên mới vào hệ thống' : `Cập nhật — ${lecturer?.full_name}`}
			className={styles.modal}
			bodyClassName={styles.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() => validate() && onSave({ ...form, custom })}
					loading={loading}
					confirmLabel={mode === 'add' ? 'Thêm giảng viên' : 'Lưu thay đổi'}
				/>
			}
		>
			<div className={styles.formGrid2}>
				<CfgField
					cfg={cfg}
					name='full_name'
					htmlFor={fid('full_name')}
					label='Họ và tên'
					required
					error={errors.full_name}
					style={{ gridColumn: '1 / -1' }}
				>
					<input
						id={fid('full_name')}
						className={`${styles.formInput} ${errors.full_name ? styles.inputError : ''}`}
						aria-invalid={errors.full_name ? true : undefined}
						value={form.full_name}
						onChange={set('full_name')}
						placeholder='VD: BS. Nguyễn Văn A'
					/>
				</CfgField>
				<CfgField cfg={cfg} name='specialty'
					htmlFor={fid('specialty')} error={errors.specialty} label='Chuyên môn'>
					<input
						id={fid('specialty')}
						className={styles.formInput}
						value={form.specialty}
						onChange={set('specialty')}
						placeholder='VD: Hồi sức cấp cứu'
					/>
				</CfgField>
				<CfgField cfg={cfg} name='phone'
					htmlFor={fid('phone')} error={errors.phone} label='Điện thoại'>
					<input
						id={fid('phone')}
						className={styles.formInput}
						value={form.phone}
						onChange={set('phone')}
						placeholder='VD: 0912345678'
					/>
				</CfgField>
				<CfgField
					cfg={cfg}
					name='email'
					htmlFor={fid('email')}
					label='Email'
					error={errors.email}
				>
					<input
						id={fid('email')}
						className={`${styles.formInput} ${errors.email ? styles.inputError : ''}`}
						aria-invalid={errors.email ? true : undefined}
						value={form.email}
						onChange={set('email')}
						placeholder='email@benhvien.vn'
					/>
				</CfgField>
				<div
					className={styles.formGroup}
					style={{ gridColumn: '1 / -1' }}
				>
					<label className={styles.checkboxRow}>
						<input
							type='checkbox'
							checked={form.is_external}
							onChange={(e) =>
								setForm((f) => ({ ...f, is_external: e.target.checked }))
							}
						/>
						Giảng viên mời ngoài (không phải nhân viên bệnh viện)
					</label>
				</div>
				<CustomFields
					cfg={cfg}
					value={custom}
					onChange={setCustom}
					errors={errors}
					sectionClassName={m.formSectionTitle}
					inputClassName={styles.formInput}
				/>
				{lecturer?.user_id && (
					<div
						className={styles.licenseBox}
						style={{ gridColumn: '1 / -1' }}
					>
						<div className={styles.licenseTitle}>
							Chứng chỉ hành nghề{lecturer.staff_number ? ` — MNV ${lecturer.staff_number}` : ''}
						</div>
						{lecturer.license_no ? (
							<dl className={styles.licenseGrid}>
								<dt>Số CCHN</dt>
								<dd>{lecturer.license_no}</dd>
								<dt>Ngày cấp</dt>
								<dd>
									{formatDateOr(lecturer.license_issued_date)}
									{lecturer.license_issuing_authority ? ` — ${lecturer.license_issuing_authority}` : ''}
								</dd>
								<dt>Phạm vi</dt>
								<dd>{lecturer.license_practice_scope ?? '—'}</dd>
							</dl>
						) : (
							<div className={styles.descText}>Tài khoản liên kết chưa có hồ sơ CCHN.</div>
						)}
						<div className={styles.descText}>
							Chỉ đọc — sửa ở màn Hồ sơ hành nghề cán bộ hoặc nhập lại file "Danh sách người hành nghề".
						</div>
					</div>
				)}
			</div>
		</Modal>
	);
}
