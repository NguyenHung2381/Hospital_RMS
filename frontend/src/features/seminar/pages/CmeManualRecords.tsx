import { RowAction, RowActions, SearchInput } from '@/shared/components/Table/TableToolbar';
import { ToolButton } from '@/shared/components/Table/TableTools';
import { formatDateVN } from '../../../shared/utils/formatDate';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { CheckSvg, ChevLSvg, ChevRSvg, DownloadSvg, EditSvg, InfoSvg, FilePdfSvg, FileTextSvg, PaperclipSvg, PlusSvg, TrashSvg, UploadSvg, XCircleSvg, XSvg } from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { Badge, DatePicker, FileDropzone, Modal, Pagination, SearchableSelect, confirmDialog, promptDialog } from '@/shared/components';
import { notify } from '@/shared/utils/feedback';
import { InlineLoading } from '../../../shared/components/Loading';
import sel from '@/shared/components/Table/RowSelect.module.css';
import { BulkButton, BulkDeleteModal, SelectCheckbox, SelectionBar } from '@/shared/components/Table/RowSelect';
import { useRowSelection } from '@/shared/hooks/useRowSelection';
import { apiClient } from '../../../shared/api/axios';
import {
	addCmeRecordEvidence,
	approveCmeRecord,
	bulkUpdateCmeRecords,
	type CmeRecordBulkPatch,
	rejectCmeRecord,
	createCmeImportStaff,
	createCmeRecord,
	createCmeRecordFromImportRow,
	deleteCmeRecord,
	downloadCmeRecordImportTemplate,
	exportCmeRecordsExcel,
	getCmeCreditCategories,
	getCmeCreditGroups,
	getCmeRecords,
	importCmeRecordsExcel,
	updateCmeRecord,
	printCmeRecordCertificate,
	revokeCmeRecordCertificate,
} from '../api/cmeRecordApi';
import { useSeminarPerms } from '../utils/perms';
import { usePermission } from '@/shared/hooks/usePermission';
import { updateUser } from '@/features/user/api/userApi';
import { saveBlob } from '@/shared/utils/saveBlob';
import { csvCell } from '@/shared/utils/csv';
import {
	CME_SOURCE_LABEL,
	EMPTY_CME_RECORD_FORM,
	type CmeCreditCategory,
	type CmeRecord,
	type CmeRecordFormData,
	type CmeImportCreatedStaff,
	type CmeRecordImportResult,
	type CmeRecordImportRow,
} from '../types/cmeRecord.type';
import styles from './Seminar.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { CustomValuesInline, useFormConfig } from '@/shared/formConfig';
import { DEFAULT_PAGE_SIZE } from '@/shared/utils/constants';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { getDepartmentOptions } from '@/features/department/api/departmentApi';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';

const THIS_YEAR = new Date().getFullYear();
const MIN_YEAR = 2000;
const MAX_YEAR = THIS_YEAR + 1;
const NO_CATEGORY = '__none__';

/** Chọn năm dạng ‹ 2026 › — bấm mũi tên, phím ↑/↓ hoặc gõ thẳng năm, thay cho dropdown dài. */
function YearStepper({ value, onChange, label = 'Năm' }: { value: number; onChange: (y: number) => void; label?: string }) {
	// null = không đang gõ → hiển thị theo value
	const [draft, setDraft] = useState<string | null>(null);

	const go = (y: number) => {
		setDraft(null);
		onChange(Math.min(MAX_YEAR, Math.max(MIN_YEAR, y)));
	};
	const commit = () => {
		const y = Number(draft);
		if (draft?.length === 4 && y >= MIN_YEAR && y <= MAX_YEAR) onChange(y);
		setDraft(null);
	};

	return (
		<div className={styles.yearStepper}>
			<button type='button' title='Năm trước' aria-label={`${label}: giảm một năm`} disabled={value <= MIN_YEAR} onClick={() => go(value - 1)}>
				<ChevLSvg />
			</button>
			<label className={styles.yearStepperValue} title='Gõ năm rồi nhấn Enter'>
				<span>Năm</span>
				<input
					aria-label={label}
					inputMode='numeric'
					maxLength={4}
					value={draft ?? String(value)}
					onChange={(e) => setDraft(e.target.value.replace(/\D/g, ''))}
					onBlur={commit}
					onKeyDown={(e) => {
						if (e.key === 'Enter') commit();
						else if (e.key === 'ArrowUp') { e.preventDefault(); go(value + 1); }
						else if (e.key === 'ArrowDown') { e.preventDefault(); go(value - 1); }
					}}
				/>
			</label>
			<button type='button' title='Năm sau' aria-label={`${label}: tăng một năm`} disabled={value >= MAX_YEAR} onClick={() => go(value + 1)}>
				<ChevRSvg />
			</button>
			{value !== THIS_YEAR && (
				<button type='button' className={styles.yearStepperToday} onClick={() => onChange(THIS_YEAR)}>
					Năm nay
				</button>
			)}
		</div>
	);
}

/** Lọc năm: "Tất cả" (null) hoặc "Theo năm" + YearStepper. Nhớ năm đã chọn gần nhất khi bật lại. */
function YearFilter({ value, onChange }: { value: number | null; onChange: (y: number | null) => void }) {
	const [lastYear, setLastYear] = useState(value ?? THIS_YEAR);
	const pickYear = (y: number) => {
		setLastYear(y);
		onChange(y);
	};

	return (
		<div className={styles.yearFilter}>
			<div className={styles.yearMode} role='group' aria-label='Phạm vi năm'>
				<button type='button' className={value === null ? styles.yearModeActive : ''} onClick={() => onChange(null)}>
					Tất cả năm
				</button>
				<button type='button' className={value !== null ? styles.yearModeActive : ''} onClick={() => onChange(lastYear)}>
					Theo năm
				</button>
			</div>
			{value !== null && <YearStepper value={value} onChange={pickYear} />}
		</div>
	);
}

const MAX_REPORT_YEARS = 20;
const REPORT_PRESETS = [
	{ label: 'Năm nay', years: 1 },
	{ label: '3 năm gần nhất', years: 3 },
	{ label: '5 năm gần nhất', years: 5 },
] as const;

/**
 * Xuất báo cáo CME theo khoảng năm: chọn "Từ năm – Đến năm" (hoặc tất cả các năm).
 * Nhiều năm thì file có thêm cột từng năm ở BC tổng / Theo khoa / Chưa đạt, sheet "Theo năm"
 * và mỗi năm một sheet riêng "Năm <yyyy>".
 */
function ExportReportModal({
	initialYear,
	search,
	department,
	onClose,
}: {
	initialYear: number | null;
	search: string;
	department: string;
	onClose: () => void;
}) {
	const [allYears, setAllYears] = useState(false);
	const [from, setFrom] = useState(initialYear ?? THIS_YEAR);
	const [to, setTo] = useState(initialYear ?? THIS_YEAR);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');

	// Giữ Từ ≤ Đến và không quá MAX_REPORT_YEARS năm: chỉnh đầu kia theo đầu vừa đổi
	const pickFrom = (y: number) => {
		setFrom(y);
		if (y > to) setTo(y);
		else if (to - y + 1 > MAX_REPORT_YEARS) setTo(y + MAX_REPORT_YEARS - 1);
	};
	const pickTo = (y: number) => {
		setTo(y);
		if (y < from) setFrom(y);
		else if (y - from + 1 > MAX_REPORT_YEARS) setFrom(y - MAX_REPORT_YEARS + 1);
	};
	const span = to - from + 1;

	const run = async () => {
		setBusy(true);
		setError('');
		try {
			const blob = await exportCmeRecordsExcel({
				from_year: allYears ? undefined : from,
				to_year: allYears ? undefined : to,
				search: search.trim() || undefined,
				department: department || undefined,
			});
			const suffix = allYears ? '' : from === to ? `-${from}` : `-${from}-${to}`;
			saveBlob(blob, `bao-cao-cme${suffix}.xlsx`);
			onClose();
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Xuất Excel thất bại');
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open
			onClose={() => !busy && onClose()}
			title='Xuất báo cáo tín chỉ CME'
			subtitle='BC tổng + BC chi tiết theo hình thức, gồm cả hội thảo đã cấp CME'
			size='md'
			footer={
				<>
					<button type='button' className={styles.btnCancel} onClick={onClose} disabled={busy}>
						Hủy
					</button>
					<button type='button' className={styles.btnPrimary} onClick={run} disabled={busy}>
						{busy ? <span className={styles.spinner} /> : <DownloadSvg />} Xuất Excel
					</button>
				</>
			}
		>
			{error && <div className={styles.fieldError} role='alert'>{error}</div>}
			<div className={styles.formGroup}>
				<span className={styles.formLabel}>Phạm vi năm</span>
				<div className={styles.yearMode} role='group' aria-label='Phạm vi năm'>
					{REPORT_PRESETS.map((p) => {
						const active = !allYears && to === THIS_YEAR && span === p.years;
						return (
							<button
								key={p.label}
								type='button'
								className={active ? styles.yearModeActive : ''}
								onClick={() => {
									setAllYears(false);
									setTo(THIS_YEAR);
									setFrom(THIS_YEAR - p.years + 1);
								}}
							>
								{p.label}
							</button>
						);
					})}
					<button
						type='button'
						className={allYears ? styles.yearModeActive : ''}
						onClick={() => setAllYears(true)}
					>
						Tất cả năm
					</button>
				</div>
			</div>
			{!allYears && (
				<div className={styles.formGrid} style={{ marginTop: 12 }}>
					<div className={styles.formGroup}>
						<span className={styles.formLabel}>Từ năm</span>
						<YearStepper label='Từ năm' value={from} onChange={pickFrom} />
					</div>
					<div className={styles.formGroup}>
						<span className={styles.formLabel}>Đến năm</span>
						<YearStepper label='Đến năm' value={to} onChange={pickTo} />
					</div>
				</div>
			)}
			<div className={styles.hint} style={{ marginTop: 12 }}>
				{allYears
					? 'Cộng dồn tín chỉ của mọi năm; mỗi năm có dữ liệu là một cột riêng.'
					: span === 1
						? `Báo cáo năm ${from}.`
						: `Giai đoạn ${from} – ${to} (${span} năm): BC tổng, Theo khoa, Chưa đạt có cột số tiết từng năm; thêm sheet "Theo năm" và mỗi năm một sheet riêng "Năm …". Ngưỡng đánh giá = cộng dồn ngưỡng các năm (tối đa ${MAX_REPORT_YEARS} năm).`}
				{(department || search.trim()) && (
					<>
						<br />
						Áp dụng bộ lọc đang chọn:{' '}
						{[department && `khoa/phòng "${department}"`, search.trim() && `từ khóa "${search.trim()}"`]
							.filter(Boolean)
							.join(', ')}
						.
					</>
				)}
			</div>
		</Modal>
	);
}

function formatCredits(n: number): string {
	return Number(n).toLocaleString('vi-VN', { maximumFractionDigits: 2 });
}

interface SimpleUser {
	id: string;
	full_name: string;
	staff_number?: string | number | null;
	/** Tài khoản dùng chung của khoa/phòng — không phải nhân sự, không ghi nhận CME */
	is_dept_account?: boolean;
}

const NO_GROUP = '__none__';

// Tín chỉ = định mức của danh mục × số lượng (định mức 0 = "Khác" → nhập tay)
function calcCredits(category: CmeCreditCategory | undefined, quantity: string): string | null {
	if (!category?.conversion_value) return null;
	return String(+(category.conversion_value * (quantity === '' ? 1 : Number(quantity))).toFixed(2));
}

function RecordFormModal({
	record,
	users,
	categories,
	groups,
	onClose,
	onSaved,
}: {
	record: CmeRecord | null;
	users: SimpleUser[];
	categories: CmeCreditCategory[];
	groups: { id: string; name: string }[];
	onClose: () => void;
	onSaved: () => void;
}) {
	const uid = useId();
	const fid = (n: string) => `${uid}-${n}`;
	const [form, setForm] = useState<CmeRecordFormData>(
		record
			? {
					user_id: record.user_id,
					category_id: record.category_id ?? '',
					title: record.title,
					activity_date: record.activity_date?.slice(0, 10) ?? '',
					end_date: record.end_date?.slice(0, 10) ?? '',
					year: String(record.year),
					role: record.role ?? '',
					quantity: record.quantity == null ? '' : String(record.quantity),
					credits: String(record.credits),
					note: record.note ?? '',
					organizer: record.organizer ?? '',
				}
			: EMPTY_CME_RECORD_FORM,
	);
	const userOptions = useMemo(
		() =>
			users
				// Bỏ tài khoản khoa/phòng (tài khoản dùng chung, không phải nhân sự)
				.filter((u) => !u.is_dept_account)
				.map((u) => ({
					id: u.id,
					name: u.staff_number ? `${u.full_name} (${u.staff_number})` : u.full_name,
				})),
		[users],
	);
	const groupOf = (id: string) => categories.find((c) => c.id === id)?.group_id ?? NO_GROUP;
	const [group, setGroup] = useState(() => (record?.category_id ? groupOf(record.category_id) : ''));
	const groupIds = Array.from(new Set(categories.map((c) => c.group_id ?? NO_GROUP)));
	const inGroup = categories.filter((c) => (c.group_id ?? NO_GROUP) === group);
	const pickCategory = (category_id: string) =>
		setForm((f) => {
			const quantity = category_id && f.quantity === '' ? '1' : f.quantity;
			const cat = categories.find((c) => c.id === category_id);
			return {
				...f,
				category_id,
				quantity,
				credits: calcCredits(cat, quantity) ?? f.credits,
			};
		});
	const pickQuantity = (quantity: string) =>
		setForm((f) => ({
			...f,
			quantity,
			credits: calcCredits(categories.find((c) => c.id === f.category_id), quantity) ?? f.credits,
		}));
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');
	const [evidence, setEvidence] = useState<File | null>(null);
	// Id đã lưu — tạo mới xong mà tải minh chứng lỗi thì lần bấm Lưu sau là cập nhật, không tạo trùng
	const [savedId, setSavedId] = useState(record?.id ?? null);

	const save = async () => {
		if (!form.user_id || !form.title.trim() || !form.year || form.credits === '')
			return setError('Vui lòng chọn nhân viên, nhập nội dung, năm và số tín chỉ');
		const credits = Number(form.credits);
		if (!Number.isFinite(credits) || credits < 0 || credits >= 10000)
			return setError('Số tín chỉ phải từ 0 đến 9999.99');
		if (form.quantity !== '' && !(Number(form.quantity) >= 0)) return setError('Số buổi tham gia không hợp lệ');
		if (form.activity_date && form.end_date && form.end_date < form.activity_date)
			return setError('"Đến ngày" phải sau hoặc bằng "Từ ngày"');
		setBusy(true);
		setError('');
		try {
			const saved = savedId ? await updateCmeRecord(savedId, form) : await createCmeRecord(form);
			setSavedId(saved.id);
			if (evidence) await addCmeRecordEvidence(saved.id, evidence);
			onSaved();
			onClose();
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Lưu thất bại');
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			title={record ? 'Chỉnh sửa ghi nhận CME' : 'Ghi nhận CME độc lập'}
			size='md'
			footer={
				<>
					<button type='button' className={styles.btnCancel} onClick={onClose} disabled={busy}>
						Hủy
					</button>
					<button type='button' className={styles.btnPrimary} onClick={save} disabled={busy}>
						{busy ? <span className={styles.spinner} /> : <CheckSvg />} Lưu
					</button>
				</>
			}
		>
			{error && <div className={styles.fieldError} role='alert'>{error}</div>}
			<div className={styles.formGrid}>
				<div className={`${styles.formGroup} ${styles.full}`}>
					<label className={styles.formLabel} htmlFor={fid('l1')}>Nhân viên *</label>
					<SearchableSelect
						id={fid('l1')}
						options={userOptions}
						value={form.user_id}
						onChange={(id) => setForm((f) => ({ ...f, user_id: id }))}
						placeholder='Gõ tên hoặc MNV để tìm nhân viên'
					/>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l2')}>Nhóm hoạt động</label>
					<select
						id={fid('l2')}
						className={styles.formInput}
						value={group}
						onChange={(e) => {
							setGroup(e.target.value);
							pickCategory('');
						}}
					>
						<option value=''>-- Không thuộc danh mục --</option>
						{groupIds.map((g) => (
							<option key={g} value={g}>
								{g === NO_GROUP ? 'Khác' : (groups.find((x) => x.id === g)?.name ?? g)}
							</option>
						))}
					</select>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l3')}>Hình thức / danh mục</label>
					<select
						id={fid('l3')}
						className={styles.formInput}
						value={form.category_id}
						onChange={(e) => pickCategory(e.target.value)}
						disabled={!group}
					>
						<option value=''>-- Chọn --</option>
						{inGroup.map((c) => (
							<option key={c.id} value={c.id}>
								{c.name}
							</option>
						))}
					</select>
				</div>
				<div className={`${styles.formGroup} ${styles.full}`}>
					<label className={styles.formLabel} htmlFor={fid('l4')}>Tên hoạt động *</label>
					<input
						id={fid('l4')}
						className={styles.formInput}
						value={form.title}
						maxLength={255}
						onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
						placeholder='VD: Tự học chuyên đề X'
					/>
				</div>
				<div className={`${styles.formGroup} ${styles.full}`}>
					<label className={styles.formLabel} htmlFor={fid('org')}>Đơn vị / cá nhân tổ chức</label>
					<input
						id={fid('org')}
						className={styles.formInput}
						value={form.organizer}
						maxLength={255}
						onChange={(e) => setForm((f) => ({ ...f, organizer: e.target.value }))}
						placeholder='VD: American Heart Association (in ở mục 3 giấy chứng nhận)'
					/>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l5')}>Vai trò</label>
					<input
						id={fid('l5')}
						className={styles.formInput}
						value={form.role}
						maxLength={100}
						onChange={(e) => setForm((f) => ({ ...f, role: e.target.value }))}
						placeholder='VD: Đại biểu, Báo cáo viên'
					/>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l6')}>Số buổi tham gia</label>
					<input
						id={fid('l6')}
						type='number'
						step='0.1'
						min='0'
						className={styles.formInput}
						value={form.quantity}
						onChange={(e) => pickQuantity(e.target.value)}
					/>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l7')}>Từ ngày</label>
					<DatePicker
						id={fid('l7')}
						value={form.activity_date}
						onChange={(v) =>
							setForm((f) => ({
								...f,
								activity_date: v,
								year: v.slice(0, 4) || f.year,
							}))
						}
					/>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l8')}>Đến ngày</label>
					<DatePicker id={fid('l8')} value={form.end_date} onChange={(v) => setForm((f) => ({ ...f, end_date: v }))} />
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l9')}>Năm *</label>
					<input
						id={fid('l9')}
						type='number'
						className={styles.formInput}
						value={form.year}
						onChange={(e) => setForm((f) => ({ ...f, year: e.target.value }))}
					/>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l10')}>Số tín chỉ *</label>
					<input
						id={fid('l10')}
						type='number'
						step='0.1'
						min='0'
						className={styles.formInput}
						value={form.credits}
						onChange={(e) => setForm((f) => ({ ...f, credits: e.target.value }))}
					/>
				</div>
				<div className={`${styles.formGroup} ${styles.full}`}>
					<label className={styles.formLabel} htmlFor={fid('l11')}>Ghi chú</label>
					<input
						id={fid('l11')}
						className={styles.formInput}
						value={form.note}
						maxLength={500}
						onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
					/>
				</div>
				<div className={`${styles.formGroup} ${styles.full}`}>
					<span className={styles.formLabel}>Minh chứng đính kèm</span>
					<FileDropzone
						value={evidence}
						onChange={setEvidence}
						hint={record?.evidence_file_url ? 'Chọn file mới để thay minh chứng hiện có' : 'PDF, Word, Excel, ảnh…'}
						disabled={busy}
					/>
					{record?.evidence_file_url && (
						<div className={styles.modalSub}>
							Hiện có: <a href={record.evidence_file_url} target='_blank' rel='noreferrer'>{record.evidence_file_name}</a>
						</div>
					)}
				</div>
			</div>
		</Modal>
	);
}

const EMPTY_BULK = {
	group: '',
	category_id: '',
	title: '',
	role: '',
	quantity: '',
	activity_date: '',
	end_date: '',
	year: '',
	credits: '',
	note: '',
};

/** Sửa đồng loạt các ghi nhận đã chọn — ô để trống giữ nguyên giá trị cũ của từng ghi nhận. */
function BulkEditModal({
	ids,
	categories,
	groups,
	onClose,
	onSaved,
}: {
	ids: string[];
	categories: CmeCreditCategory[];
	groups: { id: string; name: string }[];
	onClose: () => void;
	onSaved: () => void;
}) {
	const uid = useId();
	const fid = (n: string) => `${uid}-${n}`;
	const [f, setF] = useState(EMPTY_BULK);
	const set = (patch: Partial<typeof EMPTY_BULK>) => setF((x) => ({ ...x, ...patch }));
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');
	const groupIds = Array.from(new Set(categories.map((c) => c.group_id ?? NO_GROUP)));
	const inGroup = categories.filter((c) => (c.group_id ?? NO_GROUP) === f.group);

	const patch: CmeRecordBulkPatch = {
		...(f.category_id ? { category_id: f.category_id } : {}),
		...(f.title.trim() ? { title: f.title.trim() } : {}),
		...(f.role.trim() ? { role: f.role.trim() } : {}),
		...(f.quantity !== '' ? { quantity: Number(f.quantity) } : {}),
		...(f.activity_date ? { activity_date: f.activity_date } : {}),
		...(f.end_date ? { end_date: f.end_date } : {}),
		...(f.year !== '' ? { year: Number(f.year) } : {}),
		...(f.credits !== '' ? { credits: Number(f.credits) } : {}),
		...(f.note.trim() ? { note: f.note.trim() } : {}),
	};
	const hasChange = Object.keys(patch).length > 0;
	const recalc = patch.credits === undefined && (patch.category_id !== undefined || patch.quantity !== undefined);

	const save = async () => {
		if (patch.credits !== undefined && !(patch.credits >= 0 && patch.credits < 10000))
			return setError('Số tín chỉ phải từ 0 đến 9999.99');
		if (patch.quantity !== undefined && !(patch.quantity >= 0)) return setError('Số buổi tham gia không hợp lệ');
		if (patch.year !== undefined && !(Number.isInteger(patch.year) && patch.year >= 1900 && patch.year <= 2100))
			return setError('Năm không hợp lệ');
		if (patch.activity_date && patch.end_date && patch.end_date < patch.activity_date)
			return setError('"Đến ngày" phải sau hoặc bằng "Từ ngày"');
		setBusy(true);
		setError('');
		try {
			await bulkUpdateCmeRecords(ids, patch);
			onSaved();
			onClose();
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Cập nhật thất bại');
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open
			onClose={() => !busy && onClose()}
			title='Sửa đồng loạt ghi nhận CME'
			subtitle={`${ids.length} ghi nhận đã chọn`}
			size='md'
			footer={
				<>
					<button type='button' className={styles.btnCancel} onClick={onClose} disabled={busy}>
						Hủy
					</button>
					<button type='button' className={styles.btnPrimary} onClick={save} disabled={busy || !hasChange}>
						{busy ? <span className={styles.spinner} /> : <CheckSvg />} Áp dụng cho {ids.length} ghi nhận
					</button>
				</>
			}
		>
			<div className={styles.noticeBox}>
				<InfoSvg />
				<span>Chỉ ô được nhập mới ghi đè; ô để trống giữ nguyên giá trị cũ của từng ghi nhận.</span>
			</div>
			{error && <div className={styles.fieldError} role='alert'>{error}</div>}
			<div className={styles.formGrid}>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l1')}>Nhóm hoạt động</label>
					<select
						id={fid('l1')}
						className={styles.formInput}
						value={f.group}
						onChange={(e) => set({ group: e.target.value, category_id: '' })}
					>
						<option value=''>-- Giữ nguyên --</option>
						{groupIds.map((g) => (
							<option key={g} value={g}>
								{g === NO_GROUP ? 'Khác' : (groups.find((x) => x.id === g)?.name ?? g)}
							</option>
						))}
					</select>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l2')}>Hình thức / danh mục</label>
					<select
						id={fid('l2')}
						className={styles.formInput}
						value={f.category_id}
						onChange={(e) => set({ category_id: e.target.value })}
						disabled={!f.group}
					>
						<option value=''>-- Giữ nguyên --</option>
						{inGroup.map((c) => (
							<option key={c.id} value={c.id}>
								{c.name}
							</option>
						))}
					</select>
				</div>
				<div className={`${styles.formGroup} ${styles.full}`}>
					<label className={styles.formLabel} htmlFor={fid('l3')}>Tên hoạt động</label>
					<input
						id={fid('l3')}
						className={styles.formInput}
						value={f.title}
						maxLength={255}
						onChange={(e) => set({ title: e.target.value })}
						placeholder='Giữ nguyên'
					/>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l4')}>Vai trò</label>
					<input
						id={fid('l4')}
						className={styles.formInput}
						value={f.role}
						maxLength={100}
						onChange={(e) => set({ role: e.target.value })}
						placeholder='Giữ nguyên'
					/>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l5')}>Số buổi tham gia</label>
					<input
						id={fid('l5')}
						type='number'
						step='0.1'
						min='0'
						className={styles.formInput}
						value={f.quantity}
						onChange={(e) => set({ quantity: e.target.value })}
						placeholder='Giữ nguyên'
					/>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l6')}>Từ ngày</label>
					<DatePicker id={fid('l6')} value={f.activity_date} onChange={(v) => set({ activity_date: v })} />
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l7')}>Đến ngày</label>
					<DatePicker id={fid('l7')} value={f.end_date} onChange={(v) => set({ end_date: v })} />
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l8')}>Năm</label>
					<input
						id={fid('l8')}
						type='number'
						className={styles.formInput}
						value={f.year}
						onChange={(e) => set({ year: e.target.value })}
						placeholder={f.activity_date ? `Theo Từ ngày (${f.activity_date.slice(0, 4)})` : 'Giữ nguyên'}
					/>
				</div>
				<div className={styles.formGroup}>
					<label className={styles.formLabel} htmlFor={fid('l9')}>Số tín chỉ</label>
					<input
						id={fid('l9')}
						type='number'
						step='0.1'
						min='0'
						className={styles.formInput}
						value={f.credits}
						onChange={(e) => set({ credits: e.target.value })}
						placeholder={recalc ? 'Tự tính lại' : 'Giữ nguyên'}
					/>
				</div>
				<div className={`${styles.formGroup} ${styles.full}`}>
					<label className={styles.formLabel} htmlFor={fid('l10')}>Ghi chú</label>
					<input
						id={fid('l10')}
						className={styles.formInput}
						value={f.note}
						maxLength={500}
						onChange={(e) => set({ note: e.target.value })}
						placeholder='Giữ nguyên'
					/>
				</div>
				{recalc && (
					<div className={`${styles.hint} ${styles.full}`}>
						Không nhập Số tín chỉ: tín chỉ từng ghi nhận tự tính lại = định mức danh mục × số buổi (danh mục không có
						định mức thì giữ tín chỉ cũ).
					</div>
				)}
			</div>
		</Modal>
	);
}

/** Nút "Thêm NV" trong hộp thoại nhập: thêm nhân viên cho Mã NV chưa có trong hệ thống. */
function AddStaffModal({
	staffNumber,
	fullName,
	departments,
	onClose,
	onCreated,
}: {
	staffNumber: number;
	fullName: string;
	departments: { id: string; name: string }[];
	onClose: () => void;
	onCreated: (staff: CmeImportCreatedStaff) => Promise<void> | void;
}) {
	const uid = useId();
	const fid = (n: string) => `${uid}-${n}`;
	const [name, setName] = useState(fullName);
	const [deptId, setDeptId] = useState('');
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');

	const save = async () => {
		if (!name.trim() || !deptId) {
			setError('Vui lòng nhập họ tên và chọn khoa/phòng');
			return;
		}
		setBusy(true);
		setError('');
		try {
			const staff = await createCmeImportStaff({ staff_number: staffNumber, full_name: name.trim(), department_id: deptId });
			await onCreated(staff);
			onClose();
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Thêm nhân viên thất bại');
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open
			onClose={() => !busy && onClose()}
			title={`Thêm nhân viên Mã NV ${staffNumber}`}
			size='sm'
			footer={
				<>
					<button type='button' className={styles.btnCancel} onClick={onClose} disabled={busy}>
						Hủy
					</button>
					<button type='button' className={styles.btnPrimary} onClick={save} disabled={busy}>
						{busy ? <span className={styles.spinner} /> : <PlusSvg />} Thêm nhân viên
					</button>
				</>
			}
		>
			{error && <div className={styles.fieldError} role='alert'>{error}</div>}
			<div className={styles.formGroup}>
				<label className={styles.formLabel} htmlFor={fid('l1')}>Mã NV</label>
				<input id={fid('l1')} className={styles.formInput} value={staffNumber} disabled />
			</div>
			<div className={styles.formGroup}>
				<label className={styles.formLabel} htmlFor={fid('l2')}>
					Họ và tên <span className={styles.required}>*</span>
				</label>
				<input id={fid('l2')} className={styles.formInput} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
			</div>
			<div className={styles.formGroup}>
				<label className={styles.formLabel} htmlFor={fid('l3')}>
					Khoa / Phòng <span className={styles.required}>*</span>
				</label>
				<SearchableSelect
					id={fid('l3')}
					options={departments}
					value={deptId}
					onChange={setDeptId}
					placeholder={departments.length ? 'Chọn khoa/phòng' : 'Đang tải danh sách...'}
				/>
			</div>
			<div className={styles.hint}>
				Tạo luôn tài khoản vai trò Thành viên với <b>mật khẩu = tên đăng nhập</b>, bắt
				đổi ở lần đăng nhập đầu.
			</div>
		</Modal>
	);
}

/** Bổ sung họ tên / khoa cho nhân viên vừa tạo khi nhập Excel mà file không có đủ thông tin. */
function CompleteStaffModal({
	staff,
	departments,
	onClose,
	onSaved,
}: {
	staff: CmeImportCreatedStaff[];
	departments: { id: string; name: string }[];
	onClose: () => void;
	onSaved: (updated: CmeImportCreatedStaff[]) => void;
}) {
	// Ô để trống = giữ nguyên (tên tạm "Chưa cập nhật tên…" không đưa vào ô nhập)
	const [form, setForm] = useState<Record<string, { name: string; deptId: string }>>(() =>
		Object.fromEntries(staff.map((u) => [u.id, { name: u.missing_name ? '' : u.full_name, deptId: '' }])),
	);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');
	const set = (id: string, patch: Partial<{ name: string; deptId: string }>) =>
		setForm((f) => ({ ...f, [id]: { ...f[id], ...patch } }));

	const save = async () => {
		const changes = staff
			.map((u) => {
				const f = form[u.id];
				const name = f.name.trim();
				return {
					u,
					payload: {
						...(name && name !== u.full_name ? { full_name: name } : {}),
						...(f.deptId ? { department_id: f.deptId } : {}),
					},
				};
			})
			.filter((c) => Object.keys(c.payload).length > 0);
		if (!changes.length) {
			onClose();
			return;
		}
		setBusy(true);
		setError('');
		const results = await Promise.allSettled(changes.map((c) => updateUser(c.u.id, c.payload)));
		setBusy(false);
		const updated = changes
			.filter((_, i) => results[i].status === 'fulfilled')
			.map(({ u, payload }) => ({
				...u,
				full_name: payload.full_name ?? u.full_name,
				missing_name: u.missing_name && !payload.full_name,
				department_name: payload.department_id
					? (departments.find((d) => d.id === payload.department_id)?.name ?? u.department_name)
					: u.department_name,
				missing_department: u.missing_department && !payload.department_id,
			}));
		if (updated.length) onSaved(updated);
		const failed = results.length - updated.length;
		if (failed) setError(`${failed}/${results.length} nhân viên cập nhật thất bại, vui lòng thử lại`);
		else onClose();
	};

	return (
		<Modal
			open
			onClose={() => !busy && onClose()}
			title='Bổ sung thông tin nhân viên mới'
			size='lg'
			footer={
				<>
					<button type='button' className={styles.btnCancel} onClick={onClose} disabled={busy}>
						Để sau
					</button>
					<button type='button' className={styles.btnPrimary} onClick={save} disabled={busy}>
						{busy ? <span className={styles.spinner} /> : <CheckSvg />} Lưu thông tin
					</button>
				</>
			}
		>
			<div className={styles.noticeBox}>
				<InfoSvg />
				<span>
					File chưa có đủ họ tên / khoa của <b>{staff.length}</b> nhân viên vừa tạo. Nhập luôn tại đây, ô để trống sẽ
					giữ nguyên (có thể bổ sung sau ở <b>Hệ thống → Người dùng</b>).
				</span>
			</div>
			{error && <div className={styles.fieldError} role='alert'>{error}</div>}
			<div className={styles.importPreview}>
				<table className={styles.table}>
					<thead>
						<tr>
							<th>Mã NV</th>
							<th>Họ và tên</th>
							<th>Khoa/Phòng</th>
						</tr>
					</thead>
					<tbody>
						{staff.map((u, i) => (
							<tr key={u.id}>
								<td>{u.staff_number}</td>
								<td>
									<input
										aria-label={`Họ và tên của nhân viên mã ${u.staff_number}`}
										className={styles.formInput}
										value={form[u.id].name}
										onChange={(e) => set(u.id, { name: e.target.value })}
										placeholder={u.missing_name ? 'Nhập họ và tên' : u.full_name}
										autoFocus={i === 0}
										disabled={busy}
									/>
								</td>
								<td style={{ minWidth: 240 }}>
									{u.missing_department ? (
										<SearchableSelect
											aria-label={`Khoa/phòng của nhân viên mã ${u.staff_number}`}
											options={departments}
											value={form[u.id].deptId}
											onChange={(id) => set(u.id, { deptId: id })}
											placeholder={departments.length ? 'Chọn khoa/phòng' : 'Đang tải danh sách...'}
										/>
									) : (
										u.department_name
									)}
								</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
		</Modal>
	);
}

const WARN_LIMIT = 50;

/** Danh sách cảnh báo khi nhập — hiện tối đa WARN_LIMIT dòng, báo số còn lại. */
function WarnList({ warnings }: { warnings: string[] }) {
	return (
		<ul className={styles.warnList}>
			{warnings.slice(0, WARN_LIMIT).map((w, i) => (
				<li key={i}>{w}</li>
			))}
			{warnings.length > WARN_LIMIT && <li>… và {warnings.length - WARN_LIMIT} cảnh báo khác.</li>}
		</ul>
	);
}

function ImportModal({
	categories,
	groups,
	onClose,
	onDone,
}: {
	categories: CmeCreditCategory[];
	groups: { id: string; name: string }[];
	onClose: () => void;
	onDone: () => void;
}) {
	const uid = useId();
	const fid = (n: string) => `${uid}-${n}`;
	const [file, setFile] = useState<File | null>(null);
	const { loading, setLoading, run: runAction } = useAsyncAction();
	const [error, setError] = useState('');
	const [preview, setPreview] = useState<CmeRecordImportResult | null>(null);
	const [result, setResult] = useState<CmeRecordImportResult | null>(null);
	const [downloading, setDownloading] = useState(false);
	// Mặc định áp cho dòng để trống ô tương ứng trong file
	const [year, setYear] = useState(String(THIS_YEAR));
	const [group, setGroup] = useState('');
	const [categoryId, setCategoryId] = useState('');
	const [title, setTitle] = useState('');
	const [quantity, setQuantity] = useState('');
	// Giờ tín chỉ mặc định — loại "Khác" / không chọn loại (không có giờ quy đổi)
	const [creditsDefault, setCreditsDefault] = useState('');
	// Mã NV chưa có trong hệ thống → tạo nhân viên mới (tạo tài khoản ⇒ cần users:create)
	const perm = usePermission();
	const canCreateStaff = perm.has('users:create');
	// Bổ sung tên/khoa cho NV vừa tạo (PUT /users/:id ⇒ cần users:update)
	const canUpdateStaff = perm.has('users:update');
	// Mặc định bật: file thường chỉ có Mã NV, người chưa có trong hệ thống được tạo luôn
	const [createMissing, setCreateMissing] = useState(canCreateStaff);
	// Tài khoản tạo bằng nút "Thêm NV" (gộp với result.created_staff để hiển thị chung)
	const [manualAccounts, setManualAccounts] = useState<CmeImportCreatedStaff[]>([]);
	// Khoa chọn riêng cho nhân viên mới chưa có khoa (bước xem trước): Mã NV → department_id
	const [staffDepts, setStaffDepts] = useState<Record<number, string>>({});
	// Họ tên nhập cho nhân viên mới mà file và hệ thống chưa có (bắt buộc mới tạo tài khoản): Mã NV → họ tên
	const [staffNames, setStaffNames] = useState<Record<number, string>>({});
	const staffNamesFilled = useMemo(
		() => Object.fromEntries(Object.entries(staffNames).filter(([, v]) => v.trim())) as Record<number, string>,
		[staffNames],
	);
	const [departments, setDepartments] = useState<{ id: string; name: string }[]>([]);
	// Nút "Thêm NV": phase 'preview' → đọc lại file; 'result' → nhập tiếp các dòng đã bỏ qua
	const [adding, setAdding] = useState<{
		staffNumber: number;
		fullName: string;
		phase: 'preview' | 'result';
	} | null>(null);
	const [previewKey, setPreviewKey] = useState(0);
	const [addedAfter, setAddedAfter] = useState<
		Record<number, { staff: CmeImportCreatedStaff; imported: number; failed: number }>
	>({});
	// Thông tin đã bổ sung sau khi tạo (ghi đè lên bản ghi trong result/manualAccounts)
	const [patchedStaff, setPatchedStaff] = useState<Record<string, CmeImportCreatedStaff>>({});
	const [completing, setCompleting] = useState(false);
	useEffect(() => {
		if ((!createMissing && !adding && !completing) || departments.length) return;
		getDepartmentOptions<{ id: string; name: string }>().then(setDepartments)
			.catch(() => setError('Không tải được danh sách khoa/phòng'));
	}, [createMissing, adding, completing, departments.length]);
	const inGroup = group ? categories.filter((c) => c.group_id === group) : categories;
	const sameNameCount = (name: string) => categories.filter((c) => c.name === name).length;
	const category = categories.find((c) => c.id === categoryId);
	const yearOk = /^\d{4}$/.test(year);
	const quantityNum = quantity.trim() === '' ? undefined : Number(quantity);
	const quantityOk = quantityNum === undefined || (Number.isFinite(quantityNum) && quantityNum > 0);
	const hasConversion = !!category?.conversion_value;
	const creditsNum = hasConversion || creditsDefault.trim() === '' ? undefined : Number(creditsDefault);
	const creditsOk = creditsNum === undefined || (Number.isFinite(creditsNum) && creditsNum >= 0 && creditsNum < 10000);
	const defaults = useMemo(
		() => ({
			year: Number(year),
			group_id: group,
			category_id: categoryId,
			title: title.trim(),
			quantity: quantityOk ? quantityNum : undefined,
			credits: creditsOk ? creditsNum : undefined,
			create_missing: createMissing,
			staff_departments: createMissing && Object.keys(staffDepts).length ? staffDepts : undefined,
			staff_names: createMissing && Object.keys(staffNamesFilled).length ? staffNamesFilled : undefined,
		}),
		[year, group, categoryId, title, quantityOk, quantityNum, creditsOk, creditsNum, createMissing, staffDepts, staffNamesFilled],
	);

	const downloadTemplate = async () => {
		setDownloading(true);
		try {
			saveBlob(await downloadCmeRecordImportTemplate(), 'mau-nhap-ghi-nhan-cme.xlsx');
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Tải file mẫu thất bại');
		} finally {
			setDownloading(false);
		}
	};

	// Bộ giá trị mặc định đã dùng cho bản xem trước đang hiển thị — khác `defaults` hiện tại
	// (đang chờ đọc lại sau khi đổi) thì chưa cho nhập, tránh nhập khác với cái đang xem.
	const [previewFor, setPreviewFor] = useState<typeof defaults | null>(null);
	// Có dòng trùng → hỏi người nhập trước khi nhập
	const [confirmDup, setConfirmDup] = useState(false);

	// Đọc thử lại mỗi khi đổi file hoặc giá trị mặc định (trễ 400ms khi đang gõ tên hoạt động)
	useEffect(() => {
		if (!file || !yearOk) return;
		let stale = false;
		const t = setTimeout(async () => {
			setLoading(true);
			setError('');
			try {
				const res = await importCmeRecordsExcel(file, true, defaults);
				if (!stale) {
					setPreview(res);
					setPreviewFor(defaults);
				}
			} catch (e) {
				if (!stale) {
					setPreview(null);
					setError(e instanceof Error ? e.message : 'Đọc file thất bại');
				}
			} finally {
				// Lần đọc cũ xong muộn không tắt trạng thái đang đọc của lần mới
				if (!stale) setLoading(false);
			}
		}, 400);
		return () => {
			stale = true;
			clearTimeout(t);
		};
	}, [setLoading, file, yearOk, defaults, previewKey]);

	const duplicates = preview?.summary?.duplicates ?? 0;
	const validCount = preview?.summary?.valid ?? 0;
	const previewReady = !!preview && previewFor === defaults && !loading;

	const requestCommit = () => {
		if (duplicates > 0) setConfirmDup(true);
		else commit(false);
	};

	const commit = async (includeDuplicates: boolean) => {
		if (!file || !yearOk || !quantityOk || !creditsOk) return;
		setConfirmDup(false);
		setError('');
		await runAction(async () => {
			const res = await importCmeRecordsExcel(file, false, { ...defaults, include_duplicates: includeDuplicates });
			setResult(res);
			onDone();
			// File thiếu họ tên / khoa → mở luôn hộp thoại bổ sung
			if (canUpdateStaff && res.created_staff?.some((u) => u.missing_name || u.missing_department)) setCompleting(true);
		}, 'Nhập thất bại', setError);
	};

	// Dòng đã bỏ qua vì chưa có nhân viên, gom theo Mã NV (màn kết quả)
	const missingGroups = useMemo(() => {
		const map = new Map<
			number,
			{
				staffNumber: number;
				fullName: string;
				rows: NonNullable<CmeRecordImportResult['skipped_rows']>;
			}
		>();
		for (const r of result?.skipped_rows ?? []) {
			if (!r.missing_user || r.staff_number == null) continue;
			const g = map.get(r.staff_number) ?? {
				staffNumber: r.staff_number,
				fullName: r.full_name_raw ?? '',
				rows: [],
			};
			if (!g.fullName && r.full_name_raw) g.fullName = r.full_name_raw;
			g.rows.push(r);
			map.set(r.staff_number, g);
		}
		return [...map.values()];
	}, [result]);

	const onStaffCreated = async (staff: CmeImportCreatedStaff) => {
		setManualAccounts((a) => [...a, staff]);
		if (adding?.phase === 'preview') {
			setPreviewKey((k) => k + 1); // đọc lại file → dòng của Mã NV này khớp nhân viên vừa thêm
			return;
		}
		// Màn kết quả: nhập tiếp các dòng của Mã NV này (dòng thiếu năm/tín chỉ vẫn bỏ qua)
		const group = missingGroups.find((g) => g.staffNumber === staff.staff_number);
		let imported = 0;
		let failed = 0;
		for (const r of group?.rows ?? []) {
			// Dòng lỗi dữ liệu (ngày sai, thiếu tín chỉ…) vẫn bỏ qua — chỉ nhập dòng thiếu nhân viên
			if (!r.data_ok || !r.year || r.credits == null) {
				failed++;
				continue;
			}
			try {
				await createCmeRecordFromImportRow(r, staff.id);
				imported++;
			} catch {
				failed++;
			}
		}
		setAddedAfter((m) => ({
			...m,
			[staff.staff_number]: { staff, imported, failed },
		}));
		onDone();
	};

	// Gộp (không thay) bản đã bổ sung để giữ temporary_password của response tạo tài khoản
	const accounts = [...(result?.created_staff ?? []), ...manualAccounts].map((u) => ({ ...u, ...patchedStaff[u.id] }));
	const incomplete = accounts.filter((u) => u.missing_name || u.missing_department);
	// Danh sách tài khoản để phát cho nhân viên — CSV có BOM để Excel đọc đúng tiếng Việt
	const downloadAccounts = () => {
		const lines = [
			['Mã NV', 'Họ và tên', 'Khoa/Phòng', 'Tên đăng nhập', 'Mật khẩu ban đầu', 'Ghi chú'],
			...accounts.map((u) => [
				u.staff_number,
				u.full_name,
				u.department_name ?? '',
				u.username,
				u.temporary_password ?? '',
				[u.missing_name && 'Cần bổ sung tên', u.missing_department && 'Cần bổ sung khoa'].filter(Boolean).join('; '),
			]),
		].map((r) => r.map(csvCell).join(','));
		saveBlob(
			new Blob(['\uFEFF' + lines.join('\r\n')], {
				type: 'text/csv;charset=utf-8',
			}),
			`tai-khoan-nhan-vien-moi-${new Date().toISOString().slice(0, 10)}.csv`,
		);
	};

	const rows = preview?.rows ?? [];
	const pg = useClientPaging(rows);
	// Nhân viên mới chưa tìm được họ tên / khoa — nhập luôn ở đây (họ tên bắt buộc mới tạo tài khoản).
	// Giữ cả người đã nhập ở đây (để sửa lại được), mỗi Mã NV 1 dòng.
	const nameEditable = (st: NonNullable<CmeRecordImportRow['new_staff']>) =>
		st.missing_name || staffNames[st.staff_number] !== undefined;
	const deptEditable = (st: NonNullable<CmeRecordImportRow['new_staff']>) =>
		!st.department_id || !!staffDepts[st.staff_number];
	const staffNeedInfo = useMemo(() => {
		const map = new Map<number, NonNullable<CmeRecordImportRow['new_staff']>>();
		for (const r of rows) {
			const st = r.new_staff;
			if (st && (nameEditable(st) || deptEditable(st)) && !map.has(st.staff_number)) map.set(st.staff_number, st);
		}
		return [...map.values()];
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [rows, staffDepts, staffNames]);
	const missingNames = staffNeedInfo.filter((st) => !staffNames[st.staff_number]?.trim() && st.missing_name).length;

	return (
		<>
			<Modal
				open
				onClose={() => !adding && !completing && onClose()}
				title='Nhập ghi nhận CME từ Excel'
				size='lg'
				footer={
					<>
						<button type='button' className={styles.btnCancel} onClick={onClose} disabled={loading}>
							{result ? 'Đóng' : 'Hủy'}
						</button>
						{!result && (
							<button
								type='button'
								className={styles.btnPrimary}
								onClick={requestCommit}
								disabled={loading || !yearOk || !quantityOk || !creditsOk || !previewReady || validCount === 0}
							>
								{loading ? <span className={styles.spinner} /> : <UploadSvg />} Nhập {validCount || ''} dòng hợp lệ
							</button>
						)}
					</>
				}
			>
				{!result && (
					<>
						<div className={styles.noticeBox}>
							<InfoSvg />
							<span>
								Bắt buộc: <b>Mã NV</b>. Các lựa chọn bên dưới áp cho cả file — ô nào trong file để trống sẽ lấy giá
								trị đã chọn.
							</span>
						</div>
						<div className={styles.importDefaults}>
							<div className={styles.formGroup}>
								<label className={styles.formLabel} htmlFor={fid('l1')}>
									Năm (dòng không có Từ ngày) <span className={styles.required}>*</span>
								</label>
								<input
									id={fid('l1')}
									type='number'
									className={`${styles.formInput} ${yearOk ? '' : styles.inputError}`}
									aria-invalid={yearOk ? undefined : true}
									value={year}
									onChange={(e) => setYear(e.target.value)}
								/>
							</div>
							<div className={styles.formGroup}>
								<label className={styles.formLabel} htmlFor={fid('l2')}>Nhóm hình thức (tùy chọn)</label>
								<select
									id={fid('l2')}
									className={styles.formInput}
									value={group}
									onChange={(e) => {
										setGroup(e.target.value);
										setCategoryId('');
									}}
								>
									<option value=''>-- Không chọn --</option>
									{groups.map((g) => (
										<option key={g.id} value={g.id}>
											{g.name}
										</option>
									))}
								</select>
							</div>
							<div className={styles.formGroup}>
								<label className={styles.formLabel} htmlFor={fid('l3')}>Loại hình thức (tùy chọn)</label>
								<select id={fid('l3')} className={styles.formInput} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
									<option value=''>-- Không chọn --</option>
									{inGroup.map((c) => (
										<option key={c.id} value={c.id}>
											{/* Chưa chọn nhóm: tên trùng giữa các nhóm (vd "Khác") → ghi kèm tên nhóm */}
											{!group && sameNameCount(c.name) > 1
												? `${c.name} — ${groups.find((g) => g.id === c.group_id)?.name ?? 'Khác'}`
												: c.name}
										</option>
									))}
								</select>
							</div>
							<div className={`${styles.hint} ${styles.full}`}>
								{category?.conversion_value
									? `Dòng có Giờ tín chỉ trong file → lấy theo file. Ô trống → Giờ tín chỉ = Số lượng × ${category.conversion_value} giờ/${category.unit_label || 'lần'} (Số lượng trống lấy Số lượng mặc định, không có thì bỏ qua dòng).`
									: 'Không có giờ quy đổi (loại "Khác" hoặc không chọn loại): lấy cột Giờ tín chỉ trong file; ô trống lấy Giờ tín chỉ mặc định.'}
							</div>
							<div className={`${styles.full} ${styles.importDefaultsRow} ${hasConversion ? '' : styles.importDefaultsRow3}`}>
								<div className={styles.formGroup}>
									<label className={styles.formLabel} htmlFor={fid('l4')}>
										Số lượng mặc định
										{category?.unit_label ? ` (${category.unit_label})` : ''}
									</label>
									<input
										id={fid('l4')}
										type='number'
										min='0'
										step='0.5'
										className={`${styles.formInput} ${quantityOk ? '' : styles.inputError}`}
									aria-invalid={quantityOk ? undefined : true}
										value={quantity}
										onChange={(e) => setQuantity(e.target.value)}
										placeholder='VD: 1'
									/>
								</div>
								{!hasConversion && (
									<div className={styles.formGroup}>
										<label className={styles.formLabel} htmlFor={fid('l5')}>Giờ tín chỉ mặc định</label>
										<input
											id={fid('l5')}
											type='number'
											min='0'
											step='0.5'
											className={`${styles.formInput} ${creditsOk ? '' : styles.inputError}`}
									aria-invalid={creditsOk ? undefined : true}
											value={creditsDefault}
											onChange={(e) => setCreditsDefault(e.target.value)}
											placeholder='VD: 2'
											title='Dùng cho dòng để trống cột Giờ tín chỉ'
										/>
									</div>
								)}
								<div className={styles.formGroup}>
									<label className={styles.formLabel} htmlFor={fid('l6')}>Tên hoạt động mặc định</label>
									<input
										id={fid('l6')}
										className={styles.formInput}
										value={title}
										onChange={(e) => setTitle(e.target.value)}
										placeholder="Dùng khi cột 'Tên hoạt động' trong file để trống"
									/>
								</div>
							</div>
							{canCreateStaff && (
								<div className={`${styles.full} ${styles.newStaffBox}`}>
									<label className={styles.checkFilter}>
										<input
											type='checkbox'
											checked={createMissing}
											onChange={(e) => setCreateMissing(e.target.checked)}
										/>
										Tự tạo nhân viên + tài khoản cho Mã NV chưa có trong hệ thống
									</label>
								</div>
							)}
						</div>
						<button
							type='button'
							className={styles.btnGhost}
							onClick={downloadTemplate}
							disabled={downloading}
							style={{ marginBottom: 12 }}
						>
							{downloading ? <span className={styles.spinner} /> : <DownloadSvg />}
							Tải file mẫu
						</button>
						<div className={styles.formGroup}>
							<span className={styles.formLabel}>File Excel (.xlsx)</span>
							<FileDropzone
								value={file}
								onChange={(f) => {
									setFile(f);
									setResult(null);
									setPreview(null);
									setStaffDepts({});
									setStaffNames({});
								}}
								accept='.xlsx'
							/>
						</div>
						{loading && <InlineLoading label='Đang đọc file…' />}
						{error && <div className={styles.fieldError} role='alert'>{error}</div>}
						{preview?.summary && (
							<div className={`${styles.noticeBox} ${styles.noticeOk}`}>
								<CheckSvg />
								<span>
									Đọc được <b>{preview.summary.total}</b> dòng · {preview.summary.matched} khớp nhân viên ·{' '}
									{preview.summary.valid} hợp lệ để nhập
									{duplicates > 0 && (
										<>
											{' '}
											· <b>{duplicates}</b> dòng trùng (sẽ hỏi trước khi nhập)
										</>
									)}
									{preview.summary.new_staff > 0 && (
										<>
											{' '}
											· sẽ tạo <b>{preview.summary.new_staff}</b> nhân viên mới
										</>
									)}
									.
								</span>
							</div>
						)}
						{staffNeedInfo.length > 0 && (
							<>
								<div className={`${styles.noticeBox} ${styles.noticeWarn}`}>
									<InfoSvg />
									<span>
										Nhân viên mới mà file và hệ thống chưa có đủ thông tin — nhập dưới đây. <b>Họ và tên bắt buộc</b>{' '}
										(tên đăng nhập sinh từ họ tên; chưa nhập thì không tạo tài khoản, các dòng của người đó bị bỏ qua).
										Khoa/phòng để trống thì bổ sung sau.
										{missingNames > 0 && (
											<>
												{' '}
												Còn <b>{missingNames}</b> người chưa có họ tên.
											</>
										)}
									</span>
								</div>
								<div className={styles.importPreview}>
									<table className={styles.table}>
										<thead>
											<tr>
												<th>Mã NV</th>
												<th>Họ và tên</th>
												<th>Khoa/Phòng</th>
											</tr>
										</thead>
										<tbody>
											{staffNeedInfo.map((st) => (
												<tr key={st.staff_number}>
													<td>{st.staff_number}</td>
													<td>
														{nameEditable(st) ? (
															<input
																aria-label={`Họ và tên của nhân viên mã ${st.staff_number}`}
																aria-required='true'
																className={`${styles.formInput} ${staffNames[st.staff_number]?.trim() ? '' : styles.inputError}`}
																value={staffNames[st.staff_number] ?? ''}
																onChange={(e) =>
																	setStaffNames((m) => ({
																		...m,
																		[st.staff_number]: e.target.value,
																	}))
																}
																placeholder='Nhập họ và tên *'
															/>
														) : (
															st.full_name
														)}
													</td>
													<td style={{ minWidth: 240 }}>
														{deptEditable(st) ? (
															<SearchableSelect
																aria-label={`Khoa/phòng của nhân viên mã ${st.staff_number}`}
																size='sm'
																options={[{ id: '', name: 'Để trống, bổ sung sau' }, ...departments]}
																value={staffDepts[st.staff_number] ?? ''}
																onChange={(id) =>
																	setStaffDepts((m) => {
																		const next = { ...m };
																		if (id) next[st.staff_number] = id;
																		else delete next[st.staff_number];
																		return next;
																	})
																}
																placeholder={departments.length ? 'Chọn khoa/phòng' : 'Đang tải danh sách...'}
															/>
														) : (
															st.department_name
														)}
													</td>
												</tr>
											))}
										</tbody>
									</table>
								</div>
							</>
						)}
						{preview && preview.warnings.length > 0 && <WarnList warnings={preview.warnings} />}
						{rows.length > 0 && (
							<div className={styles.importPreview}>
								<table className={styles.table}>
									<thead>
										<tr>
											<th className={tbl.thIdx}>STT</th>
											<th>Nhân viên</th>
											<th>Tên hoạt động</th>
											<th>Năm</th>
											<th>Vai trò</th>
											<th>Ngày</th>
											<th>Số lượng</th>
											<th>Tín chỉ</th>
										</tr>
									</thead>
									<tbody>
										{pg.paged.map((r, i) => (
											<tr key={r.row}>
												<td className={styles.tdIdx}>{pg.offset + i + 1}</td>
												<td>
													{r.matched_user_name || r.full_name_raw || '—'}
													{r.new_staff && (
														<div>
															<Badge tone='blue'>NV mới</Badge>{' '}
															<span className={styles.muted}>
																MNV {r.new_staff.staff_number} · {r.new_staff.department_name ?? 'chưa có khoa'}
															</span>
															{r.new_staff.missing_name && (
																<>
																	{' '}
																	<Badge tone='amber'>Chưa có tên</Badge>
																</>
															)}
														</div>
													)}
													{!r.valid && <div className={styles.rowWarn}>Sẽ bị bỏ qua</div>}
													{r.duplicate && (
														<div>
															<Badge tone='amber'>
																{r.duplicate === 'existing' ? 'Trùng dữ liệu đã có' : 'Trùng dòng trong file'}
															</Badge>
														</div>
													)}
													{canCreateStaff && !r.user_id && !r.new_staff && !r.name_conflict && r.staff_number != null && (
														<button
															type='button'
															className={styles.btnGhost}
															style={{
																marginTop: 4,
																padding: '2px 8px',
																fontSize: 12,
															}}
															onClick={() =>
																setAdding({ staffNumber: r.staff_number!, fullName: r.full_name_raw ?? '', phase: 'preview' })
															}
														>
															<PlusSvg /> Thêm NV
														</button>
													)}
												</td>
												<td>{r.title}</td>
												<td>{r.year ?? '—'}</td>
												<td>{r.role || '—'}</td>
												<td className={styles.cmeNowrap}>
													{r.activity_date
														? `${formatDateVN(r.activity_date)}${r.end_date ? ` → ${formatDateVN(r.end_date)}` : ''}`
														: '—'}
												</td>
												<td>{r.quantity ?? '—'}</td>
												<td>{r.credits ?? '—'}</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						)}
						{rows.length > 0 && (
							<Pagination
								{...pg.pagination}
								itemLabel='dòng'
							/>
						)}
					</>
				)}
				{result && (
					<div className={`${styles.noticeBox} ${styles.noticeOk}`}>
						<CheckSvg />
						<span>
							Đã nhập <b>{result.inserted}</b> ghi nhận
							{!!result.created_staff?.length && (
								<>
									{' '}
									và tạo <b>{result.created_staff.length}</b> nhân viên mới
								</>
							)}
							.
						</span>
					</div>
				)}
				{accounts.length > 0 && (
					<>
						<div className={styles.accountsHeader}>
							<span className={styles.formLabel}>
								Tài khoản vừa tạo ({accounts.length}) — mật khẩu tạm chỉ hiện ở đây, hãy tải danh sách trước khi
								đóng; bắt đổi khi đăng nhập lần đầu. Mất mật khẩu thì đặt lại ở màn Người dùng.
							</span>
							<div style={{ display: 'flex', gap: 6 }}>
								{canUpdateStaff && incomplete.length > 0 && (
									<button
										type='button'
										className={styles.btnGhost}
										onClick={() => setCompleting(true)}
									>
										<EditSvg /> Bổ sung thông tin ({incomplete.length})
									</button>
								)}
								<button
									type='button'
									className={styles.btnGhost}
									onClick={downloadAccounts}
								>
									<DownloadSvg /> Tải danh sách (.csv)
								</button>
							</div>
						</div>
						<div className={styles.importPreview}>
							<table className={styles.table}>
								<thead>
									<tr>
										<th>Mã NV</th>
										<th>Họ và tên</th>
										<th>Khoa/Phòng</th>
										<th>Tên đăng nhập</th>
										<th>Mật khẩu ban đầu</th>
									</tr>
								</thead>
								<tbody>
									{accounts.map((u) => (
										<tr key={u.id}>
											<td>{u.staff_number}</td>
											<td>
												{u.full_name}
												{u.missing_name && (
													<>
														{' '}
														<Badge tone='amber'>Cần bổ sung tên</Badge>
													</>
												)}
											</td>
											<td>{u.department_name ?? <Badge tone='amber'>Cần bổ sung khoa</Badge>}</td>
											<td>{u.username}</td>
											<td>{u.temporary_password ?? '—'}</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					</>
				)}
				{result && missingGroups.length > 0 && (
					<>
						<div className={`${styles.noticeBox} ${styles.noticeWarn}`}>
							<InfoSvg />
							<span>
								<b>{missingGroups.length}</b> Mã NV chưa có trong hệ thống nên các dòng của họ chưa được nhập.{' '}
								{canCreateStaff
									? 'Bấm "Thêm NV & nhập" để thêm nhân viên rồi nhập tiếp đúng các dòng đó (không cần nhập lại file).'
									: 'Cần quyền "Thêm người dùng" để thêm nhân viên — liên hệ quản trị hệ thống.'}
							</span>
						</div>
						<div className={styles.importPreview}>
							<table className={styles.table}>
								<thead>
									<tr>
										<th>Mã NV</th>
										<th>Họ tên trong file</th>
										<th>Số dòng</th>
										<th>Tín chỉ</th>
										<th className={styles.thRight}>Thao tác</th>
									</tr>
								</thead>
								<tbody>
									{missingGroups.map((g) => {
										const done = addedAfter[g.staffNumber];
										return (
											<tr key={g.staffNumber}>
												<td>{g.staffNumber}</td>
												<td>{done ? done.staff.full_name : g.fullName || '—'}</td>
												<td>{g.rows.length}</td>
												<td>{formatCredits(g.rows.reduce((t, r) => t + Number(r.credits || 0), 0))}</td>
												<td className={styles.tdRight}>
													{done ? (
														<Badge tone={done.failed ? 'amber' : 'green'}>
															Đã thêm · nhập {done.imported} dòng
															{done.failed ? `, lỗi ${done.failed}` : ''}
														</Badge>
													) : (
														canCreateStaff && (
															<button
																type='button'
																className={styles.btnGhost}
																onClick={() =>
																	setAdding({
																		staffNumber: g.staffNumber,
																		fullName: g.fullName,
																		phase: 'result',
																	})
																}
															>
																<PlusSvg /> Thêm NV & nhập
															</button>
														)
													)}
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						</div>
					</>
				)}
				{result && result.warnings.length > 0 && <WarnList warnings={result.warnings} />}
			</Modal>
			<Modal
				open={confirmDup}
				onClose={() => setConfirmDup(false)}
				title='Có dòng trùng ghi nhận'
				size='md'
				footer={
					<>
						<button type='button' className={styles.btnCancel} onClick={() => setConfirmDup(false)}>
							Hủy
						</button>
						<button type='button' className={styles.btnGhost} onClick={() => commit(true)}>
							Nhập cả dòng trùng ({validCount})
						</button>
						<button type='button' className={styles.btnPrimary} onClick={() => commit(false)} disabled={validCount - duplicates === 0}>
							<CheckSvg /> Bỏ qua dòng trùng ({validCount - duplicates})
						</button>
					</>
				}
			>
				<b>{duplicates}</b> dòng trùng với ghi nhận đã có trong hệ thống hoặc với dòng trước trong file (cùng nhân viên,
				nội dung, ngày và tín chỉ) — nhập cả thì tín chỉ sẽ bị cộng thêm lần nữa. Xem các dòng có nhãn "Trùng" trong bảng
				xem trước.
			</Modal>
			{adding && (
				<AddStaffModal
					staffNumber={adding.staffNumber}
					fullName={adding.fullName}
					departments={departments}
					onClose={() => setAdding(null)}
					onCreated={onStaffCreated}
				/>
			)}
			{completing && incomplete.length > 0 && (
				<CompleteStaffModal
					staff={incomplete}
					departments={departments}
					onClose={() => setCompleting(false)}
					onSaved={(updated) => {
						setPatchedStaff((m) => ({
							...m,
							...Object.fromEntries(updated.map((u) => [u.id, u])),
						}));
						onDone();
					}}
				/>
			)}
		</>
	);
}

type CmeTab = CmeRecord['approval_status'];
// Việc cần xử lý đứng đầu; hồ sơ bị từ chối tách riêng để không lẫn với hồ sơ mới chờ duyệt.
const CME_TABS: { key: CmeTab; label: string; empty: string }[] = [
	{ key: 'pending', label: 'Chờ duyệt', empty: 'Không có hồ sơ nào chờ duyệt' },
	{ key: 'rejected', label: 'Bị từ chối', empty: 'Không có hồ sơ nào bị từ chối' },
	{ key: 'approved', label: 'Đã phê duyệt', empty: 'Chưa có ghi nhận CME nào được phê duyệt' },
];
const isCmeTab = (v: string | null): v is CmeTab => CME_TABS.some((t) => t.key === v);

export default function CmeManualRecords() {
	const uid = useId();
	const fid = (n: string) => `${uid}-${n}`;
	const perms = useSeminarPerms();
	// Trường tùy chỉnh người dùng điền khi tự khai (Cấu hình form 'cme_record')
	const cmeCfg = useFormConfig('cme_record', 'portal');
	// null = tất cả các năm
	const [year, setYear] = useState<number | null>(THIS_YEAR);
	const [records, setRecords] = useState<CmeRecord[]>([]);
	const [users, setUsers] = useState<SimpleUser[]>([]);
	const [categories, setCategories] = useState<CmeCreditCategory[]>([]);
	const [groups, setGroups] = useState<{ id: string; name: string }[]>([]);
	const [search, setSearch] = useState('');
	const [deptFilter, setDeptFilter] = useState('');
	const [categoryFilter, setCategoryFilter] = useState('');
	const [evidenceFilter, setEvidenceFilter] = useState<'' | 'yes' | 'no'>('');
	// Tab = trạng thái duyệt, nằm trên URL (?tab=) để link từ chỗ khác mở thẳng đúng nhóm.
	const [params, setParams] = useSearchParams();
	const tabParam = params.get('tab');
	const setTab = (t: CmeTab) =>
		setParams(
			(p) => {
				p.set('tab', t);
				return p;
			},
			{ replace: true },
		);
	const [rejecting, setRejecting] = useState<CmeRecord | null>(null);
	const [rejectReason, setRejectReason] = useState('');
	// Duyệt 1 bản ghi kèm nhập tín chỉ (người dùng tự khai không nhập tín chỉ)
	const [approving, setApproving] = useState<CmeRecord | null>(null);
	const [approveCredits, setApproveCredits] = useState('');
	const [loading, setLoading] = useState(true);
	const [editing, setEditing] = useState<CmeRecord | null | 'new'>(null);
	const [showImport, setShowImport] = useState(false);
	const [deletingId, setDeletingId] = useState<string | null>(null);
	const [refreshKey, setRefreshKey] = useState(0);
	const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
	useRealtimeUpdate('cme_record', refresh);

	useEffect(() => {
		apiClient.get<{ data: SimpleUser[] }>('/users?limit=0').then((r) => setUsers(r.data)).catch(() => {});
		getCmeCreditCategories().then((r) => setCategories(r.data)).catch(() => {});
		getCmeCreditGroups().then((r) => setGroups(r.data)).catch(() => {});
	}, []);

	useEffect(() => {
		const load = () => {
			setLoading(true);
			getCmeRecords({ year: year ?? undefined })
				.then((r) => setRecords(r.data))
				.finally(() => setLoading(false));
		};
		load();
	}, [year, refreshKey]);

	const departments = useMemo(
		() =>
			Array.from(new Set(records.map((r) => r.department_name).filter((d): d is string => !!d))).sort((a, b) =>
				a.localeCompare(b, 'vi'),
			),
		[records],
	);

	const counts = useMemo(() => {
		const c: Record<CmeTab, number> = { pending: 0, rejected: 0, approved: 0 };
		for (const r of records) c[r.approval_status]++;
		return c;
	}, [records]);
	// Chưa chọn tab: người duyệt được mà còn hồ sơ chờ thì mở Chờ duyệt trước, còn lại xem Đã phê duyệt.
	const tab: CmeTab = isCmeTab(tabParam)
		? tabParam
		: perms.canCme && counts.pending > 0
			? 'pending'
			: 'approved';

	const filtered = useMemo(() => {
		const q = search.trim().toLowerCase();
		return records.filter((r) => {
			if (r.approval_status !== tab) return false;
			if (q && !r.user_name.toLowerCase().includes(q) && !r.title.toLowerCase().includes(q)) return false;
			if (deptFilter && r.department_name !== deptFilter) return false;
			if (categoryFilter === NO_CATEGORY && r.category_id) return false;
			if (categoryFilter && categoryFilter !== NO_CATEGORY && r.category_id !== categoryFilter) return false;
			if (evidenceFilter === 'yes' && !r.evidence_file_url) return false;
			if (evidenceFilter === 'no' && r.evidence_file_url) return false;
			return true;
		});
	}, [records, tab, search, deptFilter, categoryFilter, evidenceFilter]);

	const [page, setPage] = useState(1);
	const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
	// Đổi bộ lọc / năm thì quay về trang đầu (điều chỉnh khi render, không dùng effect)
	const filterKey = `${search}|${deptFilter}|${categoryFilter}|${evidenceFilter}|${year}|${tab}`;
	const [prevFilterKey, setPrevFilterKey] = useState(filterKey);
	if (prevFilterKey !== filterKey) {
		setPrevFilterKey(filterKey);
		setPage(1);
	}
	const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
	const safePage = Math.min(page, totalPages);
	const paged = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

	const totalCredits = filtered.reduce((sum, r) => sum + (r.approval_status === 'approved' ? Number(r.credits || 0) : 0), 0);
	const hasFilter = !!(search || deptFilter || categoryFilter || evidenceFilter);
	const clearFilters = () => {
		setSearch('');
		setDeptFilter('');
		setCategoryFilter('');
		setEvidenceFilter('');
	};

	// Báo cáo tổng hợp theo nhân sự — chọn khoảng năm trong hộp thoại, lọc khoa/từ khóa theo trang
	const [showExport, setShowExport] = useState(false);

	// Duyệt / từ chối đồng loạt: chọn theo id (giữ khi đổi trang), bỏ qua bản ghi
	// đã ở trạng thái đích. Bản ghi lỗi được giữ lại trong lựa chọn để thử lại.
	// Giữ lựa chọn khi đổi trang, bỏ chọn khi đổi bộ lọc / tab / năm (filterKey) — và chỉ lấy dòng
	// thuộc bộ lọc hiện tại, để thao tác hàng loạt không chạm hồ sơ đang bị ẩn.
	const rowSel = useRowSelection(
		useMemo(() => paged.map((r) => r.id), [paged]),
		filterKey,
	);
	const selectedRecs = filtered.filter((r) => rowSel.selectedIds.has(r.id));
	const toApprove = selectedRecs.filter((r) => r.approval_status !== 'approved');
	// Chưa có tín chỉ → phải duyệt từng bản ghi để nhập tín chỉ, không duyệt đồng loạt
	const toApproveReady = toApprove.filter((r) => Number(r.credits) > 0);
	const toReject = selectedRecs.filter((r) => r.approval_status !== 'rejected');
	const [bulkRejecting, setBulkRejecting] = useState(false);
	const [bulkBusy, setBulkBusy] = useState(false);
	const [bulkDeleting, setBulkDeleting] = useState(false);
	const [bulkEditing, setBulkEditing] = useState(false);

	const runBulk = async (recs: CmeRecord[], fn: (id: string) => Promise<unknown>) => {
		setBulkBusy(true);
		const results = await Promise.allSettled(recs.map((r) => fn(r.id)));
		setBulkBusy(false);
		rowSel.clearSelection();
		const failed = recs.filter((_, i) => results[i].status === 'rejected');
		failed.forEach((r) => rowSel.toggleSelect(r.id));
		if (failed.length) notify.error(`${failed.length}/${recs.length} bản ghi xử lý thất bại, đã giữ lại trong danh sách chọn.`);
		refresh();
	};
	const handleBulkApprove = async () => {
		const missing = toApprove.length - toApproveReady.length;
		if (!toApproveReady.length) {
			notify.error('Các ghi nhận đã chọn chưa có số tín chỉ — vui lòng duyệt từng ghi nhận để nhập tín chỉ.');
			return;
		}
		const note = missing
			? ` ${missing} ghi nhận chưa có tín chỉ sẽ được bỏ qua (cần duyệt từng ghi nhận để nhập tín chỉ).`
			: '';
		const ok = await confirmDialog({
			title: 'Duyệt các ghi nhận đã chọn?',
			message: `Duyệt ${toApproveReady.length} ghi nhận đã chọn?${note}`,
			confirmLabel: 'Duyệt',
		});
		if (ok) await runBulk(toApproveReady, (id) => approveCmeRecord(id));
	};
	const handleBulkReject = async () => {
		await runBulk(toReject, (id) => rejectCmeRecord(id, rejectReason));
		setBulkRejecting(false);
		setRejectReason('');
	};
	const handleBulkDelete = async () => {
		await runBulk(selectedRecs, deleteCmeRecord);
		setBulkDeleting(false);
	};

	// Giấy chứng nhận Phụ lục II (TT 32/2023 Điều 8 khoản 2 — vd học ở nước ngoài)
	const printRecordCert = async (r: CmeRecord) => {
		// Chưa có giấy, hoặc giấy cũ đã thu hồi ⇒ cấp số mới
		const issuing = !r.cert_no || !!r.cert_revoked_at;
		if (issuing) {
			const ok = await confirmDialog({
				title: r.cert_revoked_at ? 'Cấp giấy chứng nhận mới?' : 'Cấp giấy chứng nhận?',
				message: `${r.cert_revoked_at ? `Giấy ${r.cert_no} đã thu hồi vẫn giữ trong sổ. ` : ''}Cấp số giấy chứng nhận mới cho "${r.title}" (${r.user_name}). Sau khi cấp, ghi nhận không sửa / xóa được cho đến khi thu hồi giấy.`,
				confirmLabel: 'Cấp và tải giấy',
			});
			if (!ok) return;
		}
		try {
			const blob = await printCmeRecordCertificate(r.id);
			saveBlob(blob, `giay-chung-nhan-cme-${issuing ? r.id : r.cert_no}.pdf`);
			if (issuing) refresh();
		} catch (e) {
			notify.error(e instanceof Error ? e.message : 'Không in được giấy chứng nhận');
		}
	};
	const revokeRecordCert = async (r: CmeRecord) => {
		const reason = await promptDialog({
			title: `Thu hồi giấy chứng nhận ${r.cert_no}`,
			label: 'Lý do thu hồi (lưu hồ sơ)',
			multiline: true,
			confirmLabel: 'Thu hồi',
			tone: 'danger',
		});
		if (!reason?.trim()) return;
		try {
			await revokeCmeRecordCertificate(r.id, reason.trim());
			notify.success('Đã thu hồi giấy chứng nhận');
			refresh();
		} catch (e) {
			notify.error(e instanceof Error ? e.message : 'Không thu hồi được');
		}
	};

	const openApprove = (r: CmeRecord) => {
		setApproving(r);
		const cat = categories.find((c) => c.id === r.category_id);
		const qty = r.quantity == null ? '' : String(r.quantity);
		// Gợi ý: tín chỉ đã có, không thì theo định mức danh mục × số lượng
		setApproveCredits(Number(r.credits) > 0 ? String(r.credits) : (calcCredits(cat, qty) ?? ''));
	};
	const approveCreditsOk =
		approveCredits.trim() !== '' && Number.isFinite(Number(approveCredits)) && Number(approveCredits) > 0;
	const handleApprove = async () => {
		if (!approving || !approveCreditsOk) return;
		try {
			await approveCmeRecord(approving.id, Number(approveCredits));
			setApproving(null);
			refresh();
		} catch (e) {
			notify.error(e instanceof Error ? e.message : 'Duyệt thất bại');
		}
	};
	const handleReject = async () => {
		if (!rejecting) return;
		try {
			await rejectCmeRecord(rejecting.id, rejectReason);
			setRejecting(null);
			setRejectReason('');
			refresh();
		} catch (e) {
			notify.error(e instanceof Error ? e.message : 'Từ chối thất bại');
		}
	};

	const handleDelete = async (id: string) => {
		await deleteCmeRecord(id);
		setDeletingId(null);
		refresh();
	};

	return (
		<AdminLayout
			pageTitle='Ghi nhận độc lập'
			pageSubtitle='Ghi nhận tín chỉ CME không qua sự kiện hội thảo (tự học, học online, minh chứng đính kèm)'
			breadcrumbs={[{ label: 'Hội nghị & tín chỉ CME' }]}
			headerActions={
				perms.canCme ? (
					<div style={{ display: 'flex', gap: 8 }}>
						<ToolButton
							label='Nhập từ Excel'
							hint='Ghi nhận tín chỉ CME hàng loạt từ file Excel'
							icon={<UploadSvg />}
							onClick={() => setShowImport(true)}
						/>
						<ToolButton
							label='Xuất báo cáo'
							hint='Báo cáo tín chỉ CME theo nhân sự, chọn từ năm – đến năm: BC tổng + BC chi tiết theo hình thức (gồm cả hội thảo đã cấp CME)'
							icon={<DownloadSvg />}
							onClick={() => setShowExport(true)}
						/>
						<button type='button' className={styles.btnPrimary} onClick={() => setEditing('new')}>
							<PlusSvg /> Ghi nhận mới
						</button>
					</div>
				) : undefined
			}
		>
				<div className={styles.tabs} role='group' aria-label='Trạng thái phê duyệt'>
					{CME_TABS.map((t) => (
						<button
							key={t.key}
							type='button'
							className={`${styles.tab} ${tab === t.key ? styles.tabActive : ''}`}
							aria-pressed={tab === t.key}
							onClick={() => setTab(t.key)}
						>
							{t.label} ({counts[t.key]})
						</button>
					))}
				</div>

				<div className={styles.tableCard}>
				<div className={styles.tableHeader}>
					<div className={styles.tableHeaderLeft}>
						<span className={styles.tableTitle}>Danh sách ghi nhận CME</span>
						<span className={styles.tableCount}>
							{filtered.length} bản ghi
							{tab === 'approved' && ` · ${formatCredits(totalCredits)} tín chỉ`}
						</span>
					</div>
					<div className={styles.tableControls}>
						<SearchInput
							value={search}
							onChange={setSearch}
							placeholder='Tìm nhân viên, nội dung...'
						/>
						<select
							className={`${styles.filterSelect} ${styles.cmeFilterWide}`}
							aria-label='Lọc theo khoa/phòng'
							value={deptFilter}
							onChange={(e) => setDeptFilter(e.target.value)}
						>
							<option value=''>Khoa/phòng</option>
							{departments.map((d) => (
								<option key={d} value={d}>
									{d}
								</option>
							))}
						</select>
						<select
							className={`${styles.filterSelect} ${styles.cmeFilterWide}`}
							aria-label='Lọc theo danh mục'
							value={categoryFilter}
							onChange={(e) => setCategoryFilter(e.target.value)}
						>
							<option value=''>Danh mục</option>
							<option value={NO_CATEGORY}>Không thuộc danh mục</option>
							{categories.map((c) => (
								<option key={c.id} value={c.id}>
									{c.name}
								</option>
							))}
						</select>
						<select
							className={styles.filterSelect}
							aria-label='Lọc theo minh chứng'
							value={evidenceFilter}
							onChange={(e) => setEvidenceFilter(e.target.value as '' | 'yes' | 'no')}
						>
							<option value=''>Minh chứng</option>
							<option value='yes'>Có minh chứng</option>
							<option value='no'>Chưa có minh chứng</option>
						</select>
						<YearFilter value={year} onChange={setYear} />
						{hasFilter && (
							<button type='button' className={styles.clearSelectionBtn} onClick={clearFilters}>
								<span className='icon-label'><XSvg aria-hidden='true' />Xóa lọc</span></button>
						)}
					</div>
				</div>

				{loading ? (
					<InlineLoading />
				) : filtered.length === 0 ? (
					<div className={styles.emptyState}>
						<div className={styles.emptyTitle}>
							{hasFilter
								? 'Không có ghi nhận nào khớp bộ lọc'
								: `${CME_TABS.find((t) => t.key === tab)?.empty}${year === null ? '' : ` trong năm ${year}`}`}
						</div>
					</div>
				) : (
					<>
					{perms.canCme && (
						<SelectionBar
							count={selectedRecs.length}
							onClear={rowSel.clearSelection}
							itemLabel='ghi nhận'
							actions={
								<>
									<BulkButton disabled={bulkBusy} onClick={() => setBulkEditing(true)}>
										<EditSvg /> Sửa đồng loạt ({selectedRecs.length})
									</BulkButton>
									<BulkButton tone='success' disabled={bulkBusy || toApprove.length === 0} onClick={handleBulkApprove}>
										<CheckSvg /> Duyệt đã chọn ({toApproveReady.length})
									</BulkButton>
									<BulkButton
										danger
										disabled={bulkBusy || toReject.length === 0}
										onClick={() => {
											setRejectReason('');
											setBulkRejecting(true);
										}}
									>
										<XSvg /> Từ chối đã chọn ({toReject.length})
									</BulkButton>
									<BulkButton danger disabled={bulkBusy} onClick={() => setBulkDeleting(true)}>
										<TrashSvg /> Xóa đã chọn ({selectedRecs.length})
									</BulkButton>
								</>
							}
						/>
					)}
					<div className={styles.tableWrap}>
						<table className={styles.table}>
							<thead>
								<tr>
									{perms.canCme && (
										<th className={sel.checkCol}>
											<SelectCheckbox
												title='Chọn tất cả bản ghi đang hiển thị'
												checked={rowSel.allPageSelected}
												indeterminate={rowSel.somePageSelected}
												onChange={rowSel.toggleSelectAll}
											/>
										</th>
									)}
									<th>STT</th>
									<th>Nhân viên</th>
									<th>Tên hoạt động</th>
									<th>Nhóm / Hình thức · Vai trò</th>
									<th>Thời gian</th>
									<th className={styles.thRight}>Tín chỉ</th>
									<th className={styles.thCenter}>Minh chứng</th>
									<th>Duyệt</th>
									<th />
								</tr>
							</thead>
							<tbody>
								{paged.map((r, i) => (
									<tr key={r.id} className={styles.tr}>
										{perms.canCme && (
											<td className={sel.checkCol}>
												<SelectCheckbox
													title={`Chọn ${r.user_name}`}
													checked={rowSel.isSelected(r.id)}
													onChange={() => rowSel.toggleSelect(r.id)}
												/>
											</td>
										)}
										<td className={styles.tdIdx}>{(safePage - 1) * pageSize + i + 1}</td>
										<td>
											<div className={styles.cmeCellMain}>{r.user_name}</div>
											<div className={styles.cmeCellSub}>{[r.staff_number, r.department_name].filter(Boolean).join(' · ') || '—'}</div>
										</td>
										<td>
											<div className={styles.cmeCellMain}>{r.title}</div>
											{r.source_type && <Badge tone='purple'>{CME_SOURCE_LABEL[r.source_type]}</Badge>}
											{r.note && <div className={styles.cmeCellSub}>{r.note}</div>}
											<CustomValuesInline cfg={cmeCfg} data={r.custom} className={styles.cmeCellSub} />
										</td>
										<td>
											{r.group_name && <div className={styles.cmeCellSub}>{r.group_name}</div>}
											{r.category_name ? (
												<Badge tone='blue' className={styles.cmeCategory} title={r.category_name}>
													{r.category_name}
												</Badge>
											) : (
												<span className={styles.muted}>—</span>
											)}
												{(r.role || r.quantity != null) && (
													<div className={styles.cmeCellSub}>
														{[r.role, r.quantity != null && `SL: ${r.quantity}`].filter(Boolean).join(' · ')}
													</div>
												)}
											</td>
										<td className={styles.cmeNowrap}>
											{r.activity_date ? (
												<>
													{formatDateVN(r.activity_date)}
													{r.end_date && ` → ${formatDateVN(r.end_date)}`}
												</>
											) : (
												`Năm ${r.year}`
											)}
										</td>
										<td className={styles.tdRight}>
											{r.approval_status !== 'approved' && !Number(r.credits) ? (
												<span className={styles.muted}>Chưa nhập</span>
											) : (
												<span className={styles.cmeCredits}>{formatCredits(r.credits)}</span>
											)}
										</td>
										<td className={styles.tdCenter}>
											{r.evidence_file_url ? (
												<a
													className={styles.cmeEvidence}
													href={r.evidence_file_url}
													target='_blank'
													rel='noreferrer'
													title={r.evidence_file_name ?? 'Xem minh chứng'}
												>
													<PaperclipSvg />
												</a>
											) : (
												!r.result_files?.length && <span className={styles.muted}>—</span>
											)}
											{r.result_files?.map((f) => (
												<a
													key={f.id}
													className={styles.cmeEvidence}
													href={f.file_url}
													target='_blank'
													rel='noreferrer'
													title={`File kết quả bổ sung: ${f.file_name}`}
												>
													<FileTextSvg />
												</a>
											))}
										</td>
										<td>
		<Badge tone={r.approval_status === 'approved' ? 'green' : r.approval_status === 'rejected' ? 'red' : 'amber'}>
			{r.approval_status === 'approved' ? 'Đã duyệt' : r.approval_status === 'rejected' ? 'Từ chối' : 'Chờ duyệt'}
		</Badge>
		{r.approval_status === 'rejected' && r.reject_reason && <div className={styles.cmeCellSub}>{r.reject_reason}</div>}
		{r.cert_no && (
			<div className={styles.cmeCellSub} title={r.cert_revoked_at ? `Thu hồi: ${r.cert_revoke_reason ?? ''}` : `Cấp ngày ${formatDateVN(r.cert_issued_date)}`}>
				GCN {r.cert_no}{r.cert_revoked_at ? ' · đã thu hồi' : ''}
			</div>
		)}
</td>
										<td className={styles.tdActions}>
											{perms.canCme && (
												<RowActions>
		{r.approval_status !== 'approved' && (
			<RowAction
				title='Duyệt'
				tone='success'
				aria-label={`Duyệt và nhập tín chỉ: ${r.title} (${r.user_name})`}
				onClick={() => openApprove(r)}
			>
				<CheckSvg />
			</RowAction>
		)}
		{r.approval_status !== 'rejected' && (
			<RowAction
				title='Từ chối'
				aria-label={`Từ chối: ${r.title} (${r.user_name})`}
				danger
				onClick={() => {
					setRejecting(r);
					setRejectReason('');
				}}
			>
				<XSvg />
			</RowAction>
		)}
		{r.approval_status === 'approved' && !r.source_type && (
			<RowAction
				title={
					r.cert_no && !r.cert_revoked_at
						? `In lại giấy chứng nhận ${r.cert_no}`
						: r.cert_revoked_at
							? 'Cấp giấy chứng nhận mới (số mới — giấy cũ đã thu hồi)'
							: 'Cấp giấy chứng nhận (Phụ lục II)'
				}
				aria-label={`In giấy chứng nhận: ${r.title} (${r.user_name})`}
				onClick={() => void printRecordCert(r)}
			>
				<FilePdfSvg />
			</RowAction>
		)}
		{r.cert_no && !r.cert_revoked_at && (
			<RowAction
				title={`Thu hồi giấy chứng nhận ${r.cert_no}`}
				aria-label={`Thu hồi giấy chứng nhận ${r.cert_no}`}
				danger
				onClick={() => void revokeRecordCert(r)}
			>
				<XCircleSvg />
			</RowAction>
		)}
													<RowAction
														title='Sửa'
														aria-label={`Sửa ghi nhận: ${r.title} (${r.user_name})`}
														onClick={() => setEditing(r)}
													>
														<EditSvg />
													</RowAction>
													<RowAction
														title='Xóa'
														aria-label={`Xóa ghi nhận: ${r.title} (${r.user_name})`}
														danger
														onClick={() => setDeletingId(r.id)}
													>
														<TrashSvg />
													</RowAction>
												</RowActions>
											)}
										</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					</>
				)}

				{!loading && (
					<Pagination
						page={safePage}
						totalPages={totalPages}
						total={filtered.length}
						rowsPerPage={pageSize}
						onPageChange={setPage}
						onRowsPerPageChange={(n) => {
							setPageSize(n);
							setPage(1);
						}}
						itemLabel='bản ghi'
					/>
				)}
			</div>

			{editing && (
				<RecordFormModal
					record={editing === 'new' ? null : editing}
					users={users}
					categories={categories}
					groups={groups}
					onClose={() => setEditing(null)}
					onSaved={refresh}
				/>
			)}
			{bulkEditing && (
				<BulkEditModal
					ids={selectedRecs.map((r) => r.id)}
					categories={categories}
					groups={groups}
					onClose={() => setBulkEditing(false)}
					onSaved={() => {
						rowSel.clearSelection();
						refresh();
					}}
				/>
			)}
			{showExport && (
				<ExportReportModal
					initialYear={year}
					search={search}
					department={deptFilter}
					onClose={() => setShowExport(false)}
				/>
			)}
			{showImport && <ImportModal categories={categories} groups={groups} onClose={() => setShowImport(false)} onDone={refresh} />}

			<Modal
	open={!!rejecting || bulkRejecting}
	onClose={() => {
		setRejecting(null);
		setBulkRejecting(false);
	}}
	title={bulkRejecting ? `Từ chối ${toReject.length} ghi nhận CME` : 'Từ chối ghi nhận CME'}
	footer={
		<>
			<button
				type='button'
				className={styles.btnCancel}
				onClick={() => {
					setRejecting(null);
					setBulkRejecting(false);
				}}
			>
				Hủy
			</button>
			<button
				type='button'
				className={styles.btnDanger}
				onClick={bulkRejecting ? handleBulkReject : handleReject}
				disabled={!rejectReason.trim() || bulkBusy}
			>
				Từ chối
			</button>
		</>
	}
>
	<label className={styles.formLabel} htmlFor={fid('l1')}>Lý do từ chối * (người dùng sẽ thấy để sửa và gửi lại)</label>
	<input id={fid('l1')} className={styles.formInput} value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} autoFocus />
</Modal>

			<Modal
				open={!!approving}
				onClose={() => setApproving(null)}
				title='Duyệt ghi nhận CME'
				footer={
					<>
						<button type='button' className={styles.btnCancel} onClick={() => setApproving(null)}>
							Hủy
						</button>
						<button type='button' className={styles.btnPrimary} onClick={handleApprove} disabled={!approveCreditsOk}>
							<CheckSvg /> Duyệt
						</button>
					</>
				}
			>
				{approving && (
					<>
						<div className={styles.cmeCellSub}>
							{approving.user_name} · {approving.title}
							{approving.category_name && ` · ${approving.category_name}`}
							{approving.quantity != null && ` · SL ${approving.quantity}`}
						</div>
						<label className={styles.formLabel} htmlFor={fid('l2')}>Số tín chỉ *</label>
						<input
							id={fid('l2')}
							className={styles.formInput}
							type='number'
							step='0.1'
							min='0.1'
							value={approveCredits}
							onChange={(e) => setApproveCredits(e.target.value)}
							onKeyDown={(e) => e.key === 'Enter' && handleApprove()}
							autoFocus
						/>
						{approveCredits.trim() !== '' && !approveCreditsOk ? (
							<div className={styles.fieldError}>
								Số tín chỉ phải lớn hơn 0 — không đủ điều kiện thì từ chối ghi nhận.
							</div>
						) : (
							<div className={styles.hint}>Chỉ được tính vào tổng CME với số tín chỉ lớn hơn 0.</div>
						)}
					</>
				)}
			</Modal>

			<BulkDeleteModal
				open={bulkDeleting}
				count={selectedRecs.length}
				itemLabel='ghi nhận CME'
				loading={bulkBusy}
				onClose={() => setBulkDeleting(false)}
				onConfirm={handleBulkDelete}
			/>

			<Modal
				open={!!deletingId}
				onClose={() => setDeletingId(null)}
				title='Xóa ghi nhận CME'
				footer={
					<>
						<button type='button' className={styles.btnCancel} onClick={() => setDeletingId(null)}>
							Hủy
						</button>
						<button type='button' className={styles.btnDanger} onClick={() => deletingId && handleDelete(deletingId)}>
							<TrashSvg /> Xóa
						</button>
					</>
				}
			>
				Bạn có chắc muốn xóa ghi nhận CME này? Hành động này không thể hoàn tác.
			</Modal>
		</AdminLayout>
	);
}
