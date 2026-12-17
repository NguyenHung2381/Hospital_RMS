import { useEffect, useState } from 'react';
import { UserCheckSvg } from '@/assets/icons';
import { FormField, Modal, ModalActions, SearchableSelect } from '@/shared/components';
import { InlineLoading } from '@/shared/components/Loading';
import { useFormDirty } from '@/shared/hooks/useFormDirty';
import { formatDateOr } from '@/shared/utils';
import { showToast } from '@/shared/utils/feedback';
import { searchMentors } from '../../staff-license/api/staffLicenseApi';
import type { StaffMentor } from '../../staff-license/types/staffLicense.type';
import type { DeptOption } from '../hooks/usePracticeMentors';
import type { PracticeMentor, PracticeMentorFormData } from '../types/mentor.type';
import styles from '../pages/Lecturers.module.css';

// Thêm / sửa 1 người hướng dẫn thực hành: chọn nhân sự (chỉ khi thêm), khoa hướng dẫn, số năm kinh nghiệm.
export function MentorFormModal({
	mentor,
	departments,
	onClose,
	onSave,
	loading,
}: {
	mentor: PracticeMentor | null;
	departments: DeptOption[];
	onClose: () => void;
	onSave: (form: PracticeMentorFormData) => Promise<boolean>;
	loading: boolean;
}) {
	const [form, setForm] = useState<PracticeMentorFormData>({
		user_id: mentor?.user_id ?? '',
		department_id: mentor?.mentor_department_id ?? '',
		experience_years: mentor?.experience_years != null ? String(mentor.experience_years) : '',
		note: mentor?.note ?? '',
	});
	const dirty = useFormDirty(form);
	const [errors, setErrors] = useState<Record<string, string>>({});
	const [picked, setPicked] = useState<StaffMentor | null>(null);
	const [search, setSearch] = useState('');
	const [list, setList] = useState<StaffMentor[]>([]);
	const [searching, setSearching] = useState(false);

	// Tìm nhân sự (khi thêm): gõ MNV / tên / số CCHN; người đã là NHD vẫn hiện nhưng không chọn được
	useEffect(() => {
		if (mentor) return;
		let cancelled = false;
		const t = setTimeout(() => {
			setSearching(true);
			searchMentors({ search: search.trim() || undefined, limit: 30 })
				.then((rows) => !cancelled && setList(rows))
				.catch(() => !cancelled && showToast('error', 'Không tải được danh sách nhân sự'))
				.finally(() => !cancelled && setSearching(false));
		}, 300);
		return () => {
			cancelled = true;
			clearTimeout(t);
		};
	}, [search, mentor]);

	const staffDeptName = mentor ? mentor.staff_department_name : picked?.department_name;
	const deptOptions = [
		{ id: '', name: `Theo khoa nhân sự${staffDeptName ? ` (${staffDeptName})` : ''}` },
		...departments,
	];

	const submit = async () => {
		const err: Record<string, string> = {};
		if (!form.user_id) err.user_id = 'Chọn nhân sự';
		const y = form.experience_years.trim();
		if (y && !(/^\d+$/.test(y) && Number(y) <= 80)) err.experience_years = 'Số nguyên từ 0 đến 80';
		if (form.note.length > 500) err.note = 'Tối đa 500 ký tự';
		setErrors(err);
		if (Object.keys(err).length) return;
		if (await onSave(form)) onClose();
	};

	return (
		<Modal
			open
			onClose={onClose}
			dirty={dirty}
			icon={<UserCheckSvg />}
			title={mentor ? 'Sửa người hướng dẫn' : 'Thêm người hướng dẫn thực hành'}
			subtitle={mentor ? `${mentor.full_name} · MNV ${mentor.staff_number ?? '—'}` : 'Nhân sự nội viện có MNV'}
			size='lg'
			bodyClassName={styles.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={submit}
					loading={loading}
					confirmLabel={mentor ? 'Lưu' : 'Thêm vào danh sách'}
				/>
			}
		>
			{!mentor && (
				<FormField label='Nhân sự' required error={errors.user_id}>
					<input
						className={styles.formInput}
						value={search}
						onChange={(e) => setSearch(e.target.value)}
						placeholder='Gõ MNV, họ tên hoặc số CCHN…'
						autoFocus
					/>
				</FormField>
			)}
			{!mentor && (
				<div className={styles.staffPicker} role='radiogroup' aria-label='Chọn nhân sự'>
					{searching ? (
						<InlineLoading label='Đang tìm…' />
					) : list.length === 0 ? (
						<div className={styles.emptyState}>
							<div className={styles.emptyDesc}>Không có nhân sự khớp từ khóa</div>
						</div>
					) : (
						list.map((m) => (
							<label key={m.user_id} className={styles.staffRow}>
								<input
									type='radio'
									name='mentor-user'
									checked={form.user_id === m.user_id}
									disabled={m.mentor_eligible}
									onChange={() => {
										setPicked(m);
										setForm((f) => ({ ...f, user_id: m.user_id }));
										setErrors((e) => ({ ...e, user_id: '' }));
									}}
								/>
								<div>
									<div className={styles.personName}>
										{m.full_name} · MNV {m.staff_number}
										{m.mentor_eligible && <span className={styles.descText}> · đã là người hướng dẫn</span>}
									</div>
									<div className={styles.descText}>
										{m.department_name ?? 'Chưa có khoa'}
										{m.license_no ? ` · CCHN ${m.license_no} (${formatDateOr(m.issued_date)})` : ' · chưa có CCHN'}
									</div>
								</div>
							</label>
						))
					)}
				</div>
			)}
			<FormField
				label='Khoa hướng dẫn'
				help='Khoa nơi người này hướng dẫn học viên theo Phụ lục 1 — có thể khác khoa nhân sự. Gợi ý và tự xếp người hướng dẫn cho vòng thực hành dùng khoa này.'
			>
				<SearchableSelect
					options={deptOptions}
					value={form.department_id}
					onChange={(id) => setForm((f) => ({ ...f, department_id: id }))}
					placeholder='Theo khoa nhân sự'
					searchPlaceholder='Tìm khoa…'
				/>
			</FormField>
			<FormField label='Số năm kinh nghiệm' error={errors.experience_years}>
				<input
					className={styles.formInput}
					inputMode='numeric'
					value={form.experience_years}
					onChange={(e) => {
						setForm((f) => ({ ...f, experience_years: e.target.value }));
						setErrors((er) => ({ ...er, experience_years: '' }));
					}}
				/>
			</FormField>
			<FormField label='Ghi chú' error={errors.note}>
				<textarea
					className={styles.formInput}
					rows={2}
					maxLength={500}
					value={form.note}
					onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
				/>
			</FormField>
		</Modal>
	);
}
