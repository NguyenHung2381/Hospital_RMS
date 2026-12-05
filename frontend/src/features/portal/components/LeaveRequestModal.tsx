import { useId, useState } from 'react';
import { Button, DatePicker, HelpTip, Modal, TimePicker } from '@/shared/components';
import { formatDateRange, formatDateVN, toIsoDate } from '@/shared/utils/formatDate';
import { createLeaveRequest, type LeaveCourse, type LeavePolicy, type LeaveType, type MyAttendance } from '../api/meApi';
import styles from '../pages/SelfService.module.css';
import own from '../pages/MyAttendance.module.css';
import { SELF_FIELD } from '../utils/selfField';
import { allowedOptions } from '@/shared/formConfig/allowedOptions';
import { CfgField } from '@/shared/formConfig/CfgField';
import { CustomFields } from '@/shared/formConfig/CustomFields';
import type { CustomValues } from '@/shared/formConfig/types';
import { useFormConfig } from '@/shared/formConfig/useFormConfig';
import { useFormDirty } from '@/shared/hooks/useFormDirty';

interface Props {
	/** Lịch ca 7 ngày tới — để chọn ca khi xin phép trong 1 ngày. */
	week: MyAttendance['week'];
	/** Giới hạn ngày theo Cấu hình hệ thống (backend kiểm tra lại khi gửi). */
	policy?: LeavePolicy;
	/** Thời gian khóa học — chỉ xin phép được cho ngày nằm trong các khoảng này (backend kiểm tra lại). */
	courses: LeaveCourse[];
	onClose: () => void;
	onSaved: () => void;
}

const TYPES: { value: LeaveType; label: string; hint: string }[] = [
	{
		value: 'absent',
		label: 'Xin nghỉ',
		hint: 'Không thể tham gia cả ngày hoặc 1 ca',
	},
	{
		value: 'late',
		label: 'Xin đi muộn',
		hint: 'Vẫn tham gia nhưng đến muộn hơn giờ vào ca',
	},
];

// Khớp mặc định backend utils/leavePolicy.js
const DEFAULT_POLICY: LeavePolicy = { enabled: true, backdate_days: 3, ahead_days: 90, max_span_days: 31 };

const addDays = (iso: string, n: number) => {
	const d = new Date(`${iso}T00:00:00`);
	d.setDate(d.getDate() + n);
	return toIsoDate(d);
};
const minIso = (a: string, b: string) => (a < b ? a : b);
const maxIso = (a: string, b: string) => (a > b ? a : b);

interface Span {
	from: string;
	to: string;
}
// Thời gian khóa học cắt theo [minDate, maxDate], gộp các khoảng chồng / liền nhau
// (học hết khóa này sang ngay khóa khác vẫn xin nghỉ liền 1 đơn được)
const courseSpans = (courses: LeaveCourse[], minDate: string, maxDate: string): Span[] => {
	const spans = courses
		.map((c) => ({ from: maxIso(c.start_date ?? minDate, minDate), to: minIso(c.end_date ?? maxDate, maxDate) }))
		.filter((s) => s.from <= s.to)
		.sort((a, b) => a.from.localeCompare(b.from));
	const out: Span[] = [];
	for (const s of spans) {
		const last = out[out.length - 1];
		if (last && s.from <= addDays(last.to, 1)) last.to = maxIso(last.to, s.to);
		else out.push({ ...s });
	}
	return out;
};
const spanOf = (spans: Span[], iso: string) => spans.find((s) => s.from <= iso && iso <= s.to);

/** Học viên gửi đơn xin nghỉ / xin đi muộn khi có việc đột xuất — chờ phòng Đào tạo / khoa duyệt. */
export default function LeaveRequestModal({ week, policy = DEFAULT_POLICY, courses, onClose, onSaved }: Props) {
	const today = toIsoDate(new Date());
	const policyMin = addDays(today, -policy.backdate_days);
	const policyMax = addDays(today, policy.ahead_days);
	const spans = courseSpans(courses, policyMin, policyMax);
	// Ngày chọn được: trong giới hạn cấu hình VÀ trong thời gian khóa học
	const minDate = spans[0]?.from ?? policyMin;
	const maxDate = spans[spans.length - 1]?.to ?? policyMax;
	// Mặc định hôm nay nếu đang học, không thì ngày học gần nhất sắp tới
	const firstDay = spanOf(spans, today) ? today : (spans.find((s) => s.from > today)?.from ?? minDate);
	// Nhãn / ghi chú / giới hạn / trường tùy chỉnh theo Cấu hình form
	const cfg = useFormConfig('leave_request', 'portal');
	const [custom, setCustom] = useState<CustomValues>({});
	const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
	// Admin có thể chỉ cho 1 loại đơn ⇒ loại đang chọn luôn nằm trong danh sách còn lại
	const types = allowedOptions(cfg, 'type', TYPES);
	const [pickedType, setType] = useState<LeaveType>('absent');
	const type = types.some((t) => t.value === pickedType) ? pickedType : (types[0]?.value ?? pickedType);
	const [fromDate, setFromDate] = useState(firstDay);
	const [toDate, setToDate] = useState(firstDay);
	const [shiftId, setShiftId] = useState('');
	const [arriveTime, setArriveTime] = useState('');
	const [reason, setReason] = useState('');
	// Esc / bấm nền / X / Hủy hỏi lại khi form đã sửa (Modal `dirty`)
	const dirty = useFormDirty(custom, pickedType, fromDate, toDate, shiftId, arriveTime, reason);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');
	const typeLabelId = useId();

	const singleDay = type === 'late' || fromDate === toDate;
	// Ca của ngày đã chọn (chỉ biết trong 7 ngày tới); null = không có lịch ca
	const dayShifts = week.find((d) => d.date === fromDate)?.shifts ?? [];
	const pickedShift = dayShifts.find((s) => String(s.shift_id) === shiftId);
	// Khoảng khóa học chứa ngày bắt đầu — "Đến ngày" không vượt quá cuối khoảng này
	const fromSpan = fromDate ? spanOf(spans, fromDate) : undefined;
	const maxToDate = fromDate
		? minIso(fromSpan?.to ?? fromDate, addDays(fromDate, policy.max_span_days - 1))
		: maxDate;

	const changeFrom = (v: string) => {
		setFromDate(v);
		setShiftId('');
		if (!toDate || toDate < v) setToDate(v);
	};

	const save = async () => {
		if (!fromDate) return setError('Chọn ngày xin phép');
		if (fromDate < policyMin)
			return setError(
				policy.backdate_days
					? `Chỉ được nộp bổ sung đơn cho ngày đã qua tối đa ${policy.backdate_days} ngày`
					: 'Không được nộp đơn cho ngày đã qua',
			);
		if (type === 'absent' && toDate < fromDate) return setError('"Đến ngày" phải sau hoặc bằng "Từ ngày"');
		if ((type === 'late' ? fromDate : toDate) > policyMax) return setError(`Chỉ được xin phép trước tối đa ${policy.ahead_days} ngày`);
		if (type === 'absent' && toDate > addDays(fromDate, policy.max_span_days - 1))
			return setError(`Một đơn xin nghỉ tối đa ${policy.max_span_days} ngày`);
		const outside = !fromSpan ? fromDate : type === 'absent' && toDate > fromSpan.to ? addDays(fromSpan.to, 1) : null;
		if (outside)
			return setError(`Ngày ${formatDateVN(outside)} nằm ngoài thời gian khóa học — chỉ xin phép được trong thời gian khóa học`);
		if (type === 'late' && !arriveTime) return setError('Nhập giờ dự kiến có mặt');
		if (reason.trim().length < 5) return setError('Lý do tối thiểu 5 ký tự');
		const values = { type, from_date: fromDate, to_date: type === 'late' ? fromDate : toDate, reason };
		const cfgErrs = cfg.validate(values, custom, { mode: 'create' });
		setFieldErrors(cfgErrs);
		const firstCfgErr = Object.values(cfgErrs)[0];
		if (firstCfgErr) return setError(firstCfgErr);
		setBusy(true);
		setError('');
		try {
			await createLeaveRequest({
				type,
				from_date: fromDate,
				to_date: type === 'late' ? fromDate : toDate,
				shift_id: singleDay && shiftId ? Number(shiftId) : null,
				arrive_time: type === 'late' ? arriveTime : null,
				reason: reason.trim(),
				custom,
			});
			onSaved();
			onClose();
		} catch (e) {
			setError(e instanceof Error ? e.message : 'Gửi đơn thất bại');
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			title='Đơn xin phép'
			size='md'
			footer={
				<>
					<Button variant='secondary' onClick={onClose} disabled={busy}>
						Hủy
					</Button>
					<Button onClick={save} loading={busy}>
						Gửi đơn
					</Button>
				</>
			}
		>
			{error && <div className={styles.formError}>{error}</div>}
			<div className={own.courseWindows}>
				<div className={own.courseWindowsHead}>
					Thời gian khóa học
					<HelpTip>
						Đơn được duyệt sẽ ghi nhận có phép. Chỉ gửi đơn cho ngày nằm trong thời gian khóa học.{' '}
						{policy.backdate_days
							? `Đơn cho ngày đã qua chỉ nộp bổ sung được trong ${policy.backdate_days} ngày.`
							: 'Không nộp đơn cho ngày đã qua.'}{' '}
						Xin phép trước tối đa {policy.ahead_days} ngày, mỗi đơn xin nghỉ tối đa {policy.max_span_days} ngày. Đơn
						chờ duyệt có thể hủy trong danh sách đơn.
					</HelpTip>
				</div>
				<ul>
					{courses.map((c) => (
						<li key={`${c.course_id}|${c.start_date}|${c.end_date}`}>
							<span>{c.course_name ?? c.course_id}</span>
							<span>{formatDateRange(c.start_date, c.end_date) ?? 'Mở liên tục'}</span>
						</li>
					))}
				</ul>
			</div>
			<div className={own.typeHead}>
				<span id={typeLabelId}>Loại đơn</span>
				<HelpTip>
					{types.map((t) => (
						<span
							key={t.value}
							className={own.typeTipLine}
						>
							<b>{t.label}:</b> {t.hint}.
						</span>
					))}
				</HelpTip>
			</div>
			<div
				className={own.typePicker}
				role='radiogroup'
				aria-labelledby={typeLabelId}
			>
				{types.map((t) => (
					<button
						key={t.value}
						type='button'
						role='radio'
						aria-checked={type === t.value}
						className={`${own.typeOption} ${type === t.value ? own.typeOptionActive : ''}`}
						onClick={() => setType(t.value)}
					>
						<b>{t.label}</b>
					</button>
				))}
			</div>
			<div className={styles.formGrid}>
				<CfgField
					cfg={cfg}
					name='from_date'
					label={type === 'late' ? 'Ngày' : 'Từ ngày'}
					required
					error={fieldErrors.from_date}
					classes={SELF_FIELD}
				>
					<DatePicker
						value={fromDate}
						min={minDate}
						max={maxDate}
						rangeStart={fromSpan?.from}
						rangeEnd={fromSpan?.to}
						hasError={!!fieldErrors.from_date}
						onChange={changeFrom}
					/>
				</CfgField>
				{type === 'absent' ? (
					<CfgField cfg={cfg} name='to_date' label='Đến ngày' required error={fieldErrors.to_date} classes={SELF_FIELD}>
						<DatePicker
							value={toDate}
							min={fromDate}
							max={maxToDate}
							rangeStart={fromSpan?.from}
							rangeEnd={fromSpan?.to}
							hasError={!!fieldErrors.to_date}
							onChange={setToDate}
						/>
					</CfgField>
				) : (
					<label>
						Giờ dự kiến có mặt *
						<TimePicker value={arriveTime} onChange={setArriveTime} />
					</label>
				)}
				{singleDay && (
					<label className={styles.formFull}>
						Ca
						<select value={shiftId} onChange={(e) => setShiftId(e.target.value)}>
							<option value=''>{type === 'late' ? 'Ca đầu tiên trong ngày / không theo ca' : 'Cả ngày'}</option>
							{dayShifts.map((s) => (
								<option key={s.shift_id} value={s.shift_id ?? ''}>
									{s.name} ({s.start_time}–{s.end_time})
								</option>
							))}
						</select>
						{pickedShift && type === 'late' && <span className={own.fieldHint}>Giờ vào ca: {pickedShift.start_time}</span>}
					</label>
				)}
				<CfgField
					cfg={cfg}
					name='reason'
					label='Lý do'
					required
					error={fieldErrors.reason}
					className={styles.formFull}
					classes={SELF_FIELD}
				>
					<textarea
						className={own.reason}
						rows={4}
						maxLength={1000}
						value={reason}
						onChange={(e) => setReason(e.target.value)}
						placeholder='VD: Bị sốt cao, đã khám tại phòng khám X…'
					/>
				</CfgField>
				<CustomFields
					cfg={cfg}
					value={custom}
					onChange={setCustom}
					errors={fieldErrors}
					title={null}
					inputClassName={styles.cfgInput}
					classes={SELF_FIELD}
				/>
			</div>
		</Modal>
	);
}
