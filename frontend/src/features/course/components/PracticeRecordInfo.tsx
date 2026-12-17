import { useId, useEffect, useState } from 'react';
import { confirmDialog, DatePicker } from '@/shared/components';
import { FormField } from '@/shared/components/Input/FormField';
import { usePracticeCatalogs } from '../../catalog/hooks/usePracticeCatalogs';
import { updateEnrollment } from '../api/courseApi';
import {
	PROGRESS_LABEL,
	type CourseProgramLink,
	type Enrollment,
	type EnrollmentFields,
	type EnrollmentUpdate,
} from '../types/course.type';
import styles from '../pages/Courses.module.css';
import local from '../pages/PracticeRecords.module.css';
import { CfgField, CustomFields, useFormConfig, type CustomValues } from '@/shared/formConfig';
import { allowedOptions } from '@/shared/formConfig/allowedOptions';
import { programLabel } from '@/shared/utils/helper';
import { CheckCircleSvg, CheckSvg, LockSvg, RefreshSvg, WarnSvg } from '@/assets/icons';

type Field = keyof Required<EnrollmentFields>;
/** Trạng thái lưu của 1 ô (hoặc cả nhóm trường tùy chỉnh). `retry` = lỗi máy chủ / mạng, thử lại được;
 *  lỗi kiểm tra dữ liệu thì phải sửa giá trị. */
type SaveState = { kind: 'saving' } | { kind: 'saved'; at: string } | { kind: 'error'; message: string; retry: boolean };

const day = (v: string | null) => (v ? v.slice(0, 10) : '');
const current = (e: Enrollment, k: Field): string => {
	const v = e[k];
	if (k === 'start_date' || k === 'end_date' || k === 'progress_date') return day(v as string | null);
	if (k === 'progress_status') return (v as string | null) || 'in_progress';
	return (v as string | null) ?? '';
};
const nowLabel = () => new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });

/**
 * Tab "Thông tin hồ sơ" của trang hồ sơ thực hành GPHN — TỰ LƯU từng trường:
 * ô chọn / ngày lưu khi đổi, ô chữ lưu khi rời ô (hoặc Enter), trường tùy chỉnh lưu sau khi ngừng gõ.
 * Mỗi ô tự báo "Đang lưu… / Đã lưu HH:MM / lỗi + Thử lại" ngay dưới ô — sửa liên tiếp nhiều ô vẫn
 * biết ô nào đã được ghi nhận, ô nào lỗi.
 */
export function PracticeRecordInfo({
	enrollment,
	programLinks,
	canEdit,
	onSaved,
}: {
	enrollment: Enrollment;
	programLinks: CourseProgramLink[];
	canEdit: boolean;
	/** Trường vừa lưu — trang cập nhật hồ sơ ngay rồi tải lại. */
	onSaved: (patch: EnrollmentUpdate) => void;
}) {
	// id duy nhất cho từng ô — CfgField nối nhãn qua htmlFor
	const fieldUid = useId();
	const fid = (name: string) => `${fieldUid}-${name}`;

	const [draft, setDraft] = useState<Partial<Record<Field, string>>>({});
	const [fieldState, setFieldState] = useState<Partial<Record<Field, SaveState>>>({});
	const setState = (k: Field, s: SaveState | null) =>
		setFieldState((m) => {
			const next = { ...m };
			if (s) next[k] = s;
			else delete next[k];
			return next;
		});
	// Trạng thái lưu chung của nhóm trường tùy chỉnh (lưu cả bộ một lần) + nút thử lại
	const [customState, setCustomState] = useState<SaveState | null>(null);
	const [customRetry, setCustomRetry] = useState(0);
	const catalogs = usePracticeCatalogs();
	// Nhãn / bắt buộc / giới hạn / trường tùy chỉnh theo Cấu hình form (hồ sơ thực hành GPHN)
	const cfg = useFormConfig('enrollment', 'practice');
	const [custom, setCustom] = useState<CustomValues>(enrollment.custom ?? {});
	const [customErrors, setCustomErrors] = useState<Record<string, string>>({});

	const value = (k: Field) => draft[k] ?? current(enrollment, k);
	const program = programLinks.find((p) => p.program_id === value('program_id'));

	const commit = async (k: Field, next = draft[k]) => {
		if (next === undefined) return;
		const clear = () =>
			setDraft((d) => {
				const rest = { ...d };
				delete rest[k];
				return rest;
			});
		if (next === current(enrollment, k)) {
			// Trả về đúng giá trị đã lưu ⇒ lỗi cũ của ô không còn ý nghĩa
			if (fieldState[k]?.kind === 'error') setState(k, null);
			return clear();
		}
		if (
			k === 'program_id' &&
			enrollment.rotation_total > 0 &&
			!(await confirmDialog({
				title: 'Đổi chương trình?',
				message:
					'Hồ sơ đã có vòng thực hành theo chương trình cũ. Đổi chương trình không tự đổi các vòng — sau đó vào tab "Vòng thực hành" bấm "Tự động xếp lại" nếu cần. Tiếp tục?',
				confirmLabel: 'Đổi chương trình',
			}))
		)
			return clear();
		setDraft((d) => ({ ...d, [k]: next }));
		const invalid = cfg.validate({ [k]: next }, undefined, { mode: 'edit' })[k];
		if (invalid) return setState(k, { kind: 'error', message: invalid, retry: false });
		setState(k, { kind: 'saving' });
		const patch = { [k]: next === '' ? null : next } as EnrollmentUpdate;
		try {
			await updateEnrollment(enrollment.id, { ...patch, form_variant: 'practice' });
			onSaved(patch);
			clear();
			setState(k, { kind: 'saved', at: nowLabel() });
		} catch (err) {
			// Giữ bản nháp trong ô để "Thử lại" gửi lại đúng giá trị vừa nhập
			setState(k, { kind: 'error', message: err instanceof Error ? err.message : 'Lưu thất bại', retry: true });
		}
	};

	/** Dòng trạng thái + lỗi riêng của 1 ô — rải vào CfgField / FormField. */
	const saveLine = (s: SaveState | null | undefined, retry: () => void) => ({
		// Người chỉ xem: không có vùng trạng thái
		status: !canEdit ? undefined : s?.kind === 'saving' ? (
			<span className={local.muted}>Đang lưu…</span>
		) : s?.kind === 'saved' ? (
			<span className={`${local.ok} icon-label`}>
				<CheckSvg aria-hidden='true' />
				Đã lưu {s.at}
			</span>
		) : null,
		error:
			s?.kind === 'error' ? (
				<span className={local.fieldError}>
					{s.message}
					{s.retry && (
						<button
							type='button'
							className={local.retryBtn}
							onClick={retry}
						>
							<span className='icon-label'>
								<RefreshSvg aria-hidden='true' />
								Thử lại
							</span>
						</button>
					)}
				</span>
			) : undefined,
	});
	const save = (k: Field) => saveLine(fieldState[k], () => void commit(k));

	// Ô chữ: gõ vào bản nháp, rời ô / Enter thì lưu
	const text = (k: Field, placeholder?: string) => (
		<input
			id={fid(k)}
			className={`${styles.formInput} ${local.input}`}
			value={value(k)}
			placeholder={placeholder}
			disabled={!canEdit}
			onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
			onBlur={() => void commit(k)}
			onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
		/>
	);
	// Ô chữ dài (địa điểm): nhiều dòng để đọc hết, nhưng Enter vẫn là lưu (không xuống dòng — chữ in lên giấy tờ)
	const area = (k: Field, placeholder?: string) => (
		<textarea
			id={fid(k)}
			className={`${styles.formInput} ${local.input} ${local.area}`}
			rows={2}
			value={value(k)}
			placeholder={placeholder}
			disabled={!canEdit}
			onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
			onBlur={() => void commit(k)}
			onKeyDown={(e) => {
				if (e.key !== 'Enter') return;
				e.preventDefault();
				e.currentTarget.blur();
			}}
		/>
	);
	// Ô chọn từ danh mục (lưu chữ vào hồ sơ); giá trị cũ không có trong danh mục vẫn hiện để giữ nguyên
	const pick = (k: Field, items: { id: string; name: string }[], empty: string) => {
		const v = value(k);
		return (
			<select
				id={fid(k)}
				className={styles.formInput}
				value={v}
				disabled={!canEdit}
				onChange={(e) => void commit(k, e.target.value)}
			>
				<option value=''>{empty}</option>
				{v && !items.some((x) => x.name === v) && <option value={v}>{v} (ngoài danh mục)</option>}
				{items.map((x) => (
					<option
						key={x.id}
						value={x.name}
					>
						{x.name}
					</option>
				))}
			</select>
		);
	};
	const date = (k: Field, bounds: { min?: string; max?: string } = {}) => (
		<DatePicker
			id={fid(k)}
			value={value(k)}
			onChange={(v) => void commit(k, v ?? '')}
			min={bounds.min || undefined}
			max={bounds.max || undefined}
			disabled={!canEdit}
		/>
	);
	// Trường tùy chỉnh: tự lưu cả bộ giá trị sau khi ngừng nhập 0,8 giây (server kiểm bắt buộc / ràng buộc).
	// Lỗi kiểm tra hiện dưới đúng ô (customErrors); lỗi máy chủ hiện ở tiêu đề nhóm kèm "Thử lại"
	// (customRetry đổi ⇒ chạy lại effect, gửi lại cả bộ)
	const savedCustom = JSON.stringify(enrollment.custom ?? {});
	useEffect(() => {
		if (!canEdit || JSON.stringify(custom) === savedCustom) return;
		const t = setTimeout(async () => {
			const errs = cfg.validate({}, custom, { mode: 'edit' });
			setCustomErrors(errs);
			if (Object.values(errs).some(Boolean)) return setCustomState(null);
			setCustomState({ kind: 'saving' });
			try {
				await updateEnrollment(enrollment.id, { custom, form_variant: 'practice' });
				onSaved({ custom });
				setCustomState({ kind: 'saved', at: nowLabel() });
			} catch (err) {
				setCustomState({ kind: 'error', message: err instanceof Error ? err.message : 'Lưu thất bại', retry: true });
			}
		}, 800);
		return () => clearTimeout(t);
	}, [custom, savedCustom, canEdit, cfg, enrollment.id, onSaved, customRetry]);
	const customLine = saveLine(customState, () => setCustomRetry((n) => n + 1));
	// Số ô đang lỗi — nhắc ở dòng đầu để người vừa sửa nhiều ô biết còn chỗ chưa lưu
	const failedCount =
		Object.values(fieldState).filter((s) => s?.kind === 'error').length +
		(customState?.kind === 'error' ? 1 : 0) +
		Object.values(customErrors).filter(Boolean).length;

	const progress = value('progress_status');

	return (
		<div className={local.infoCard}>
			<div
				className={`${local.saveBar} ${canEdit && failedCount > 0 ? local.saveBarError : ''}`}
				aria-live='polite'
			>
				{!canEdit ? (
					<>
						<LockSvg aria-hidden='true' />
						Bạn chỉ có quyền xem hồ sơ
					</>
				) : failedCount > 0 ? (
					<>
						<WarnSvg aria-hidden='true' />
						{failedCount} ô chưa lưu được — xem dòng báo đỏ dưới ô đó để sửa hoặc thử lại.
					</>
				) : (
					<>
						<CheckCircleSvg aria-hidden='true' />
						Tự lưu từng ô — ô chọn và ngày lưu ngay khi đổi, ô chữ lưu khi rời ô hoặc nhấn Enter.
					</>
				)}
			</div>

			<section className={local.section}>
				<div className={local.sectionHead}>
					<h3 className={local.sectionTitle}>Chương trình &amp; tiến độ</h3>
					<p className={local.sectionDesc}>Chương trình quyết định các vòng khoa của hồ sơ.</p>
				</div>
				<div className={local.grid6}>
					<CfgField
						cfg={cfg}
						name='program_id' {...save('program_id')} htmlFor={fid('program_id')}
						label='Chương trình thực hành'
						className={local.s6}
					>
						<select id={fid('program_id')}
							className={styles.formInput}
							value={value('program_id')}
							disabled={!canEdit}
							onChange={(e) => void commit('program_id', e.target.value)}
						>
							<option value=''>-- Chưa chọn chương trình --</option>
							{programLinks.map((p) => (
								<option
									key={p.program_id}
									value={p.program_id}
								>
									{programLabel(p)}
								</option>
							))}
						</select>
					</CfgField>
					<CfgField cfg={cfg} name='progress_status' {...save('progress_status')} htmlFor={fid('progress_status')} label='Tiến độ' className={local.s3}>
						<select id={fid('progress_status')}
							className={styles.formInput}
							value={progress}
							disabled={!canEdit}
							onChange={(e) => void commit('progress_status', e.target.value)}
						>
							{allowedOptions(
								cfg,
								'progress_status',
								Object.entries(PROGRESS_LABEL).map(([value, label]) => ({ value, label })),
							).map(({ value: v, label }) => (
								<option
									key={v}
									value={v}
								>
									{label}
								</option>
							))}
						</select>
					</CfgField>
					{progress !== 'in_progress' ? (
						<FormField
							label={progress === 'completed' ? 'Ngày hoàn thành' : 'Ngày nghỉ học'}
							{...save('progress_date')}
							className={local.s3}
						>
							{date('progress_date')}
						</FormField>
					) : null}
					{progress === 'dropped' && (
						<CfgField
							cfg={cfg}
							name='progress_reason' {...save('progress_reason')} htmlFor={fid('progress_reason')}
							label='Lý do nghỉ học'
							className={local.s6}
						>
							{text('progress_reason')}
						</CfgField>
					)}
				</div>
			</section>

			<section className={local.section}>
				<div className={local.sectionHead}>
					<h3 className={local.sectionTitle}>Thời gian &amp; địa điểm thực hành</h3>
					<p className={local.sectionDesc}>Vòng khoa nằm ngoài khoảng thời gian này sẽ bị cảnh báo.</p>
				</div>
				<div className={local.grid6}>
					<CfgField cfg={cfg} name='start_date' {...save('start_date')} htmlFor={fid('start_date')} label='Bắt đầu thực hành' className={local.s2}>{date('start_date', { max: value('end_date') })}</CfgField>
					<CfgField cfg={cfg} name='end_date' {...save('end_date')} htmlFor={fid('end_date')} label='Kết thúc thực hành' className={local.s2}>{date('end_date', { min: value('start_date') })}</CfgField>
					<CfgField cfg={cfg} name='total_duration' {...save('total_duration')} htmlFor={fid('total_duration')} label='Tổng thời gian thực hành' className={local.s2}>
						{text('total_duration', program?.program_duration ?? 'VD: 12 tháng')}
					</CfgField>
					<CfgField cfg={cfg} name='practice_location' {...save('practice_location')} htmlFor={fid('practice_location')} label='Địa điểm thực hành' className={local.s6}>
						{area('practice_location', 'VD: Tại các khoa: Cấp cứu, Nội tim mạch 2…')}
					</CfgField>
				</div>
			</section>

			<section className={local.section}>
				<div className={local.sectionHead}>
					<h3 className={local.sectionTitle}>Thông tin in trên giấy tờ</h3>
					<p className={local.sectionDesc}>Dùng cho đơn đề nghị, hợp đồng và giấy giới thiệu gửi xe.</p>
				</div>
				<div className={local.grid6}>
					<CfgField cfg={cfg} name='practice_code' {...save('practice_code')} htmlFor={fid('practice_code')} label='Mã thực hành' className={local.s2}>{text('practice_code', '226.BS')}</CfgField>
					<CfgField cfg={cfg} name='vehicle_plate' {...save('vehicle_plate')} htmlFor={fid('vehicle_plate')} label='Biển số xe (giấy gửi xe)' className={local.s2}>
						{text('vehicle_plate', 'VD: 37K2-683.50')}
					</CfgField>
					<CfgField cfg={cfg} name='sending_unit' {...save('sending_unit')} htmlFor={fid('sending_unit')} label='Đơn vị cử đi' className={local.s2}>{pick('sending_unit', catalogs.units, '-- Chọn đơn vị cử đi --')}</CfgField>
					<CfgField cfg={cfg} name='professional_field' {...save('professional_field')} htmlFor={fid('professional_field')} label='Lĩnh vực chuyên môn' className={local.s2}>
						{pick('professional_field', catalogs.fields, '-- Chọn lĩnh vực --')}
					</CfgField>
					<CfgField cfg={cfg} name='practice_form' {...save('practice_form')} htmlFor={fid('practice_form')} label='Hình thức hành nghề' className={local.s4}>
						{pick('practice_form', catalogs.forms, '-- Chọn hình thức --')}
					</CfgField>
					<div className={`${styles.hint} ${local.s6}`}>
						Thiếu lựa chọn? Thêm ở Danh mục đào tạo (Lĩnh vực chuyên môn / Hình thức hành nghề / Đơn vị cử đi). Đặt lĩnh
						vực, hình thức mặc định ở chương trình đào tạo thì hồ sơ mới tự điền.
					</div>
					<CfgField
						cfg={cfg}
						name='note' {...save('note')} htmlFor={fid('note')}
						label='Ghi chú'
						className={local.s6}
					>
						{text('note')}
					</CfgField>
				</div>
			</section>

			{cfg.custom.length > 0 && (
				<section className={local.section}>
					<div className={local.sectionHead}>
						<h3 className={local.sectionTitle}>Thông tin bổ sung</h3>
						{/* Nhóm này lưu cả bộ một lần ⇒ báo trạng thái chung ngay dưới tiêu đề nhóm */}
						{canEdit && (
							<div
								className={local.groupStatus}
								aria-live='polite'
							>
								{customLine.error ?? customLine.status ?? (
									<span className={local.muted}>Lưu tự động sau khi ngừng gõ khoảng 1 giây</span>
								)}
							</div>
						)}
					</div>
					<fieldset
						disabled={!canEdit}
						className={styles.formGrid2}
						style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
					>
						<CustomFields
							cfg={cfg}
							value={custom}
							onChange={(next) => {
								setCustom(next);
								setCustomErrors({});
							}}
							errors={customErrors}
							title={null}
							inputClassName={styles.formInput}
						/>
					</fieldset>
				</section>
			)}
		</div>
	);
}
