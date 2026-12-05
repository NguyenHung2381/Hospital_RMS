import { useEffect, useMemo, useState } from 'react';
import { BadgeSvg } from '@/assets/icons';
import { DatePicker, Modal, ModalActions, MultiSelect, SearchableSelect, Toggle } from '@/shared/components';
import { catalogApi } from '@/features/catalog/api/catalogApi';
import { PRACTITIONER_TITLES } from '@/features/seminar/api/cmeRequirementApi';
import { FormField } from '@/shared/components/Input/FormField';
import { apiClient } from '@/shared/api/axios';
import { toIsoDate } from '@/shared/utils/formatDate';
import {
	FIELD_LABELS,
	LICENSE_FIELDS,
	type LicenseField,
	type StaffLicense,
	type StaffLicenseFormData,
} from '../types/staffLicense.type';
import styles from '../pages/StaffLicenses.module.css';
import { useFormDirty } from '@/shared/hooks/useFormDirty';

type SimpleUser = { id: string; full_name: string; staff_number: number | null; is_dept_account?: boolean };

const DATE_FIELDS = new Set<LicenseField>(['issued_date', 'scope_adjusted_date']);
// Trường dài chiếm cả dòng; thứ tự hiển thị xếp các ô nửa dòng thành cặp
const WIDE_FIELDS = new Set<LicenseField>(['practice_scope', 'cme_specialty', 'adjusted_scope', 'notes']);
const FORM_ORDER: LicenseField[] = [
	'license_no',
	'issued_date',
	'issuing_authority',
	'title',
	'qualification',
	'primary_specialty',
	'scope_code',
	'practice_scope',
	'cme_specialty',
	'scope_decision_no',
	'scope_adjusted_date',
	'adjusted_scope',
	'experience_years',
	'notes',
];

const toForm = (l?: StaffLicense): StaffLicenseFormData => ({
	user_id: l?.user_id ?? '',
	mentor_eligible: !!l?.mentor_eligible,
	practitioner_title: l?.practitioner_title ?? '',
	field_ids: l?.field_ids ?? [],
	...(Object.fromEntries(
		LICENSE_FIELDS.map((f) => [f, DATE_FIELDS.has(f) ? toIsoDate(l?.[f] as string | null) : String(l?.[f] ?? '')]),
	) as Record<LicenseField, string>),
});

export function StaffLicenseFormModal({
	license,
	onClose,
	onSave,
	loading,
}: {
	license: StaffLicense | null;
	onClose: () => void;
	onSave: (d: StaffLicenseFormData) => void;
	loading: boolean;
}) {
	const [form, setForm] = useState<StaffLicenseFormData>(() => toForm(license ?? undefined));
	// Esc / bấm nền / X / Hủy hỏi lại khi form đã sửa (Modal `dirty`)
	const dirty = useFormDirty(form);
	const [error, setError] = useState('');
	const [users, setUsers] = useState<SimpleUser[]>([]);
	const [fields, setFields] = useState<{ id: string; label: string }[]>([]);
	useEffect(() => {
		catalogApi
			.list('professional-fields')
			.then((r) => setFields(r.data.map((f) => ({ id: f.id, label: f.name }))))
			.catch(() => {});
	}, []);

	useEffect(() => {
		if (license) return;
		apiClient
			.get<{ data: SimpleUser[] }>('/users?limit=0')
			.then((r) => setUsers(r.data))
			.catch(() => {});
	}, [license]);

	const userOptions = useMemo(
		() =>
			users
				.filter((u) => !u.is_dept_account)
				.map((u) => ({ id: u.id, name: u.staff_number ? `${u.full_name} (${u.staff_number})` : u.full_name })),
		[users],
	);

	const set = (f: LicenseField, v: string) => setForm((x) => ({ ...x, [f]: v }));

	const submit = () => {
		if (!form.user_id) return setError('Vui lòng chọn nhân sự');
		onSave(form);
	};

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			icon={<BadgeSvg />}
			title={license ? 'Sửa chứng chỉ hành nghề' : 'Thêm chứng chỉ hành nghề'}
			subtitle={license ? `${license.user_full_name}${license.staff_number ? ` — MNV ${license.staff_number}` : ''}` : undefined}
			className={styles.modal}
			bodyClassName={styles.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={submit}
					loading={loading}
					confirmLabel={license ? 'Lưu thay đổi' : 'Thêm CCHN'}
				/>
			}
		>
			<div className={styles.formGrid2}>
				{!license && (
					<FormField label='Nhân sự' required error={error} style={{ gridColumn: '1 / -1' }}>
						<SearchableSelect
							options={userOptions}
							value={form.user_id}
							onChange={(id) => {
								setForm((x) => ({ ...x, user_id: id }));
								setError('');
							}}
							placeholder={users.length ? 'Gõ tên hoặc MNV để tìm' : 'Đang tải danh sách...'}
							hasError={!!error}
						/>
					</FormField>
				)}
				<FormField
					label='Người hướng dẫn thực hành'
					hint='Bật khi nhân sự có trong danh sách người hướng dẫn đủ điều kiện (Phụ lục 1). Vòng thực hành GPHN chỉ chọn được người đã bật.'
					style={{ gridColumn: '1 / -1' }}
				>
					<Toggle
						on={form.mentor_eligible}
						onChange={() => setForm((x) => ({ ...x, mentor_eligible: !x.mentor_eligible }))}
						label='Có trong danh sách người hướng dẫn đủ điều kiện'
					/>
				</FormField>
				<FormField
					label='Chức danh hành nghề'
					hint='8 chức danh phải cập nhật kiến thức y khoa liên tục (khoản 1 Điều 22 Luật KBCB 2023). Chọn "Không thuộc diện" cho người có giấy phép nhưng không thuộc diện, vd dược sĩ.'
				>
					<select
						className={styles.formInput}
						value={form.practitioner_title}
						onChange={(e) => setForm((x) => ({ ...x, practitioner_title: e.target.value }))}
						aria-label='Chức danh hành nghề'
					>
						<option value=''>— Chưa khai —</option>
						{Object.entries(PRACTITIONER_TITLES).map(([k, v]) => (
							<option key={k} value={k}>
								{v}
							</option>
						))}
					</select>
				</FormField>
				<FormField
					label='Lĩnh vực chuyên môn'
					hint='Dùng để cảnh báo khi hoạt động CME nằm ngoài phạm vi hành nghề'
				>
					<MultiSelect
						options={fields}
						selected={new Set(form.field_ids)}
						onChange={(next) => setForm((x) => ({ ...x, field_ids: [...next] }))}
						placeholder='Chọn lĩnh vực'
						aria-label='Lĩnh vực chuyên môn'
					/>
				</FormField>
				{FORM_ORDER.map((f) =>
					DATE_FIELDS.has(f) ? (
						<FormField key={f} label={FIELD_LABELS[f]} style={WIDE_FIELDS.has(f) ? { gridColumn: '1 / -1' } : undefined}>
							<DatePicker value={form[f]} onChange={(v) => set(f, v)} />
						</FormField>
					) : (
						<FormField key={f} label={FIELD_LABELS[f]} style={WIDE_FIELDS.has(f) ? { gridColumn: '1 / -1' } : undefined}>
							<input
								className={styles.formInput}
								value={form[f]}
								inputMode={f === 'experience_years' ? 'numeric' : undefined}
								onChange={(e) => set(f, e.target.value)}
							/>
						</FormField>
					),
				)}
			</div>
		</Modal>
	);
}
