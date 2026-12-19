import { useId, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { FormField } from '@/shared/components/Input/FormField';
import { Badge, confirmDialog, DatePicker, HelpTip, Modal, ModalActions } from '@/shared/components';
import { UserCheckSvg } from '@/assets/icons';
import { showToast } from '@/shared/utils/feedback';
import { useModules } from '@/shared/hooks/useModules';
import { usePermission } from '@/shared/hooks/usePermission';
import { traineeDetailState } from '../../trainee/utils/detailNav';
import {
	getEnrollment,
	getEnrollmentLessons,
	syncEnrollmentLessons,
	updateEnrollment,
} from '../api/courseApi';
import {
	LESSON_STATUS_LABEL,
	PROGRESS_LABEL,
	TRAINING_TYPE,
	type Course,
	type CourseProgramLink,
	type Enrollment,
	type EnrollmentLesson,
	type EnrollmentFields,
	type EnrollmentUpdate,
} from '../types/course.type';
import { PracticeDocumentsBar } from './PracticeDocumentsBar';
import { RotationsPanel } from './RotationsPanel';
import { RegistrationReviewTab } from './RegistrationReviewTab';
import { EnrollmentHistoryTab } from './EnrollmentHistoryTab';
import { TraineeAttendanceTab } from '../../trainee/components/TraineeAttendanceTab';
import { TraineeResultsTab } from '../../trainee/components/TraineeResultsTab';
import styles from '../pages/Courses.module.css';
import crud from '@/shared/components/Table/CrudPage.module.css';
import m from '@/shared/components/Modal/Modal.module.css';
import { CfgField, CustomFields, CustomFieldsView, useFormConfig, type CustomValues } from '@/shared/formConfig';
import { allowedOptions } from '@/shared/formConfig/allowedOptions';
import { programLabel } from '@/shared/utils/helper';

// Trạng thái bài tự tính theo điểm danh (lessonProgressService) — chỉ hiển thị
const LESSON_STATUS_TONE = { not_started: 'gray', in_progress: 'blue', done: 'green' } as const;

type Tab = 'info' | 'registration' | 'rotations' | 'documents' | 'lessons' | 'attendance' | 'results' | 'history';

type Form = Required<{ [K in keyof EnrollmentFields]: string }>;

const day = (v: string | null) => (v ? v.slice(0, 10) : '');

const toForm = (e: Enrollment): Form => ({
	program_id: e.program_id ?? '',
	practice_code: e.practice_code ?? '',
	professional_field: e.professional_field ?? '',
	practice_form: e.practice_form ?? '',
	start_date: day(e.start_date),
	end_date: day(e.end_date),
	total_duration: e.total_duration ?? '',
	practice_location: e.practice_location ?? '',
	sending_unit: e.sending_unit ?? '',
	vehicle_plate: e.vehicle_plate ?? '',
	progress_status: e.progress_status ?? 'in_progress',
	progress_date: day(e.progress_date),
	progress_reason: e.progress_reason ?? '',
	note: e.note ?? '',
});


// Hồ sơ 1 lượt ghi danh: chương trình đã chọn, tiến độ, hồ sơ thực hành GPHN
// (các cột đăng ký của sổ thực hành) và bài học tự gắn theo chương trình (ĐTLT).
export function EnrollmentDetailModal({
	enrollment,
	initialTab,
	course,
	programLinks,
	onClose,
	onSaved,
}: {
	enrollment: Enrollment;
	/** Tab mở sẵn (vd "rotations" khi bấm "Xếp lịch" ở danh sách); không hợp lệ thì về "Thông tin hồ sơ". */
	initialTab?: Tab;
	course: Course | null;
	programLinks: CourseProgramLink[];
	onClose: () => void;
	onSaved: () => void;
}) {
	const canViewTrainee = usePermission().has('trainees:read');
	// id duy nhất cho từng ô — CfgField nối nhãn qua htmlFor
	const fieldUid = useId();
	const fid = (name: string) => `${fieldUid}-${name}`;

	const [form, setForm] = useState<Form>(() => toForm(enrollment));
	const [lessons, setLessons] = useState<EnrollmentLesson[]>([]);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState('');
	const [tab, setTab] = useState<Tab>(initialTab ?? 'info');
	const [custom, setCustom] = useState<CustomValues>(enrollment.custom ?? {});
	// Trường tùy chỉnh lúc mở — chỉ gửi khóa người dùng đã sửa so với bản này
	const [initialCustom] = useState<CustomValues>(() => enrollment.custom ?? {});
	const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

	// "Tự động xếp" vòng điền mã, ngày, lĩnh vực, địa điểm… lên hồ sơ ngay khi modal đang mở —
	// ô người dùng chưa sửa thì hiện & lưu theo giá trị mới nhất của hồ sơ (không ghi đè bằng giá trị cũ).
	const [initial] = useState<Form>(() => toForm(enrollment));
	const latest = toForm(enrollment);
	const view = Object.fromEntries(
		(Object.keys(form) as (keyof Form)[]).map((k) => [k, form[k] !== initial[k] ? form[k] : latest[k]]),
	) as Form;
	// Trường tùy chỉnh: như ô thường — ô chưa sửa hiện theo bản mới nhất của hồ sơ
	const latestCustom = enrollment.custom ?? {};
	const viewCustom: CustomValues = { ...latestCustom };
	for (const k of Object.keys(custom))
		if (JSON.stringify(custom[k]) !== JSON.stringify(initialCustom[k])) viewCustom[k] = custom[k];

	const program = programLinks.find((p) => p.program_id === view.program_id);
	const isPractice = !!course?.is_rolling || program?.training_type_id === TRAINING_TYPE.GPHN;
	// Nhãn / bắt buộc / giới hạn / trường tùy chỉnh theo Cấu hình form — GPHN dùng form hồ sơ thực hành
	const variant = isPractice ? 'practice' : 'course';
	const cfg = useFormConfig('enrollment', variant);

	const loadLessons = useCallback(
		() =>
			getEnrollmentLessons(enrollment.id)
				.then(setLessons)
				.catch(() => setLessons([])),
		[enrollment.id],
	);
	useEffect(() => {
		loadLessons();
	}, [loadLessons]);

	// Trường tùy chỉnh người đăng ký điền ở cổng công khai (Cấu hình form 'course_registration') —
	// danh sách ghi danh không kèm, tải riêng khi form có trường tùy chỉnh
	const regCfg = useFormConfig('course_registration', 'public');
	const hasRegCustom = !!regCfg.resolved?.labels.length;
	const [regCustom, setRegCustom] = useState<CustomValues | null>(null);
	useEffect(() => {
		if (!hasRegCustom) return;
		getEnrollment(enrollment.id)
			.then((e) => setRegCustom(e.registration_custom ?? null))
			.catch(() => setRegCustom(null));
	}, [enrollment.id, hasRegCustom]);

	const clearErr = (k: string) => setFieldErrors((er) => (er[k] ? { ...er, [k]: '' } : er));
	const set = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
		setForm((f) => ({ ...f, [k]: e.target.value }));
		clearErr(k);
	};
	const setDate = (k: keyof Form) => (v: string) => {
		setForm((f) => ({ ...f, [k]: v }));
		clearErr(k);
	};

	const save = async () => {
		if (programChanged && enrollment.lesson_total > 0) {
			const ok = await confirmDialog({
				title: 'Đổi chương trình?',
				message: 'Đổi chương trình sẽ thay danh sách bài học của học viên theo chương trình mới. Tiếp tục?',
				confirmLabel: 'Đổi chương trình',
			});
			if (!ok) return;
		}
		const errs = cfg.validate({ ...view }, viewCustom, { mode: 'edit' });
		setFieldErrors(errs);
		const firstErr = Object.values(errs).find(Boolean);
		if (firstErr) {
			setTab('info');
			return setError(firstErr);
		}
		// Chỉ gửi ô người dùng ĐÃ sửa trong form này (máy chủ sửa từng phần). Gửi lại cả form thì
		// giá trị cũ trên màn hình (chương trình, trường tùy chỉnh người khác vừa đổi) đè lên bản
		// mới — vd chỉ sửa ghi chú mà chuyển học viên về chương trình cũ, đặt lại lớp, bài học.
		const patch: Record<string, unknown> = {};
		for (const k of Object.keys(form) as (keyof Form)[]) if (form[k] !== initial[k]) patch[k] = form[k];
		if ('program_id' in patch) patch.program_id = form.program_id || null;
		const customPatch = Object.fromEntries(
			Object.keys(custom)
				.filter((k) => JSON.stringify(custom[k]) !== JSON.stringify(initialCustom[k]))
				.map((k) => [k, custom[k]]),
		);
		if (!Object.keys(patch).length && !Object.keys(customPatch).length) {
			onClose();
			return;
		}
		setSaving(true);
		setError('');
		try {
			await updateEnrollment(enrollment.id, {
				...patch,
				...(Object.keys(customPatch).length ? { custom: customPatch } : {}),
				form_variant: variant,
			} as EnrollmentUpdate);
			showToast('success', 'Đã lưu hồ sơ ghi danh');
			onSaved();
			onClose();
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Lưu thất bại');
		} finally {
			setSaving(false);
		}
	};

	const resync = async () => {
		try {
			const { added } = await syncEnrollmentLessons(enrollment.id);
			await loadLessons();
			onSaved();
			showToast('success', added ? `Đã thêm ${added} bài học mới của chương trình` : 'Danh sách bài học đã khớp chương trình');
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Đồng bộ thất bại');
		}
	};

	// Chỉ khi CHÍNH người dùng đổi ô chương trình (hồ sơ được người khác đổi thì form theo bản mới)
	const programChanged = form.program_id !== initial.program_id && view.program_id !== (enrollment.program_id ?? '');
	const done = lessons.filter((l) => l.status === 'done').length;
	const full = { gridColumn: '1 / -1' };
	const dirty =
		(Object.keys(form) as (keyof Form)[]).some((k) => form[k] !== initial[k]) ||
		JSON.stringify(custom) !== JSON.stringify(initialCustom);
	const close = async () => {
		if (
			dirty &&
			!(await confirmDialog({
				title: 'Bỏ thay đổi chưa lưu?',
				message: 'Có thay đổi chưa lưu ở tab "Thông tin hồ sơ". Đóng và bỏ thay đổi?',
				confirmLabel: 'Đóng và bỏ thay đổi',
				tone: 'danger',
			}))
		)
			return;
		onClose();
	};
	const showLessons = !programChanged && (lessons.length > 0 || (!isPractice && !!enrollment.program_id));
	const historyOn = useModules().enrollment_bulk;
	const tabs: { key: Tab; label: string }[] = [
		{ key: 'info', label: dirty ? 'Thông tin hồ sơ •' : 'Thông tin hồ sơ' },
		// Chỉ lượt ghi danh tạo từ form đăng ký (có bản khai) — xem trước khi duyệt
		...(enrollment.registration ? [{ key: 'registration' as const, label: 'Đơn đăng ký' }] : []),
		...(isPractice
			? ([
					{ key: 'rotations', label: 'Vòng thực hành' },
					{ key: 'documents', label: 'In giấy tờ' },
				] as const)
			: []),
		...(showLessons ? [{ key: 'lessons' as const, label: `Bài học (${done}/${lessons.length})` }] : []),
		// Chỉ lượt đã duyệt mới có buổi học / bảng điểm
		...(enrollment.status === 'approved'
			? ([
					{ key: 'attendance', label: 'Điểm danh' },
					{ key: 'results', label: 'Kết quả' },
				] as const)
			: []),
		// Đợt thực hành GPHN cuộn chiếu theo dõi ở tab "Vòng thực hành". Lịch sử ghi danh theo công
		// tắc Thao tác hàng loạt học viên (Cấu hình hệ thống → Phân hệ chức năng)
		...(!course?.is_rolling && historyOn ? [{ key: 'history' as const, label: 'Lịch sử' }] : []),
	];
	const activeTab = tabs.some((t) => t.key === tab) ? tab : 'info';
	const sub = (text: string) => <div className={m.formSectionTitle}>{text}</div>;

	return (
		<Modal
			open
			onClose={close}
			icon={<UserCheckSvg />}
			title={`Hồ sơ ghi danh — ${enrollment.trainee_name}`}
			subtitle={
				<>
					{[course?.name, enrollment.practice_code && `Mã thực hành ${enrollment.practice_code}`]
						.filter(Boolean)
						.join(' · ')}
					{canViewTrainee && (
						<>
							{' · '}
							<Link
								className={styles.modalSubLink}
								to={`/admin/trainees/${enrollment.trainee_id}`}
								state={traineeDetailState('Về danh sách học viên của khóa')}
							>
								Mở hồ sơ học viên (mọi khóa)
							</Link>
						</>
					)}
				</>
			}
			// Kích thước cố định cho mọi tab (đổi tab không nhảy khung): GPHN có bảng vòng thực hành ⇒ xl
			size={isPractice ? 'xl' : 'lg'}
			className={styles.enrollmentModal}
			bodyClassName={styles.modalBody}
			footer={
				<ModalActions
					onCancel={close}
					onConfirm={save}
					loading={saving}
					disabled={!dirty}
					cancelLabel='Đóng'
					confirmLabel='Lưu hồ sơ'
				/>
			}
		>
			{error && <div className={styles.errorBanner}>{error}</div>}
			{tabs.length > 1 && (
				<div
					className={crud.tabs}
					role='tablist'
				>
					{tabs.map((t) => (
						<button
							key={t.key}
							type='button'
							role='tab'
							aria-selected={activeTab === t.key}
							className={`${crud.tabBtn} ${activeTab === t.key ? crud.tabBtnActive : ''}`}
							onClick={() => setTab(t.key)}
						>
							{t.label}
						</button>
					))}
				</div>
			)}

			{activeTab === 'info' && (
				<div className={styles.formGrid2}>
					<CfgField
						cfg={cfg}
						name='program_id' htmlFor={fid('program_id')}
						error={fieldErrors.program_id}
						label='Chương trình học'
						style={full}
					>
						<select id={fid('program_id')} aria-invalid={!!fieldErrors.program_id || undefined}
							className={styles.formInput}
							value={view.program_id}
							onChange={set('program_id')}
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
					{/* Chương trình mở thêm lớp: học viên đã duyệt thuộc lớp nào (đổi lớp ở danh sách học viên) */}
					{enrollment.class_no != null && !programChanged && (
						<FormField
							label='Lớp'
							help='Đổi lớp: chọn học viên ở danh sách rồi bấm "Chuyển … sang lớp …".'
							style={full}
						>
							<div>
								<Badge tone='blue'>Lớp {enrollment.class_no}</Badge>
							</div>
						</FormField>
					)}
					<CfgField cfg={cfg} name='progress_status' htmlFor={fid('progress_status')} error={fieldErrors.progress_status} label='Tiến độ'>
						<select id={fid('progress_status')} aria-invalid={!!fieldErrors.progress_status || undefined}
							className={styles.formInput}
							value={view.progress_status}
							onChange={set('progress_status')}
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
					{view.progress_status !== 'in_progress' ? (
						<FormField label={view.progress_status === 'completed' ? 'Ngày hoàn thành' : 'Ngày nghỉ học'}>
							<DatePicker
								value={view.progress_date}
								onChange={setDate('progress_date')}
							/>
						</FormField>
					) : (
						<div />
					)}
					{view.progress_status === 'dropped' && (
						<CfgField
							cfg={cfg}
							name='progress_reason' htmlFor={fid('progress_reason')}
							error={fieldErrors.progress_reason}
							label='Lý do nghỉ học'
							style={full}
						>
							<input id={fid('progress_reason')} aria-invalid={!!fieldErrors.progress_reason || undefined}
								className={styles.formInput}
								value={view.progress_reason}
								onChange={set('progress_reason')}
							/>
						</CfgField>
					)}

					{isPractice && (
						<>
							{sub('Thời gian thực hành')}
							<CfgField cfg={cfg} name='start_date' htmlFor={fid('start_date')} error={fieldErrors.start_date} label='Bắt đầu thực hành'>
								<DatePicker id={fid('start_date')} aria-invalid={!!fieldErrors.start_date || undefined}
									value={view.start_date}
									onChange={setDate('start_date')}
									max={view.end_date || undefined}
								/>
							</CfgField>
							<CfgField cfg={cfg} name='end_date' htmlFor={fid('end_date')} error={fieldErrors.end_date} label='Kết thúc thực hành'>
								<DatePicker id={fid('end_date')} aria-invalid={!!fieldErrors.end_date || undefined}
									value={view.end_date}
									onChange={setDate('end_date')}
									min={view.start_date || undefined}
								/>
							</CfgField>
							<CfgField cfg={cfg} name='total_duration' htmlFor={fid('total_duration')} error={fieldErrors.total_duration} label='Tổng thời gian thực hành'>
								<input id={fid('total_duration')} aria-invalid={!!fieldErrors.total_duration || undefined}
									className={styles.formInput}
									value={view.total_duration}
									onChange={set('total_duration')}
									placeholder={program?.program_duration ?? 'VD: 12 tháng'}
								/>
							</CfgField>
							<CfgField cfg={cfg} name='practice_location' htmlFor={fid('practice_location')} error={fieldErrors.practice_location} label='Địa điểm thực hành'>
								<input id={fid('practice_location')} aria-invalid={!!fieldErrors.practice_location || undefined}
									className={styles.formInput}
									value={view.practice_location}
									onChange={set('practice_location')}
									placeholder='VD: Tại các khoa: Cấp cứu, Nội tim mạch 2…'
								/>
							</CfgField>

							{sub('Thông tin in trên giấy tờ (đơn đề nghị, hợp đồng)')}
							<CfgField
								cfg={cfg}
								name='practice_code' htmlFor={fid('practice_code')}
								error={fieldErrors.practice_code}
								label='Mã thực hành'
							>
								<input id={fid('practice_code')} aria-invalid={!!fieldErrors.practice_code || undefined}
									className={styles.formInput}
									value={view.practice_code}
									onChange={set('practice_code')}
									placeholder='226.BS'
								/>
							</CfgField>
							<CfgField cfg={cfg} name='sending_unit' htmlFor={fid('sending_unit')} error={fieldErrors.sending_unit} label='Đơn vị cử đi'>
								<input id={fid('sending_unit')} aria-invalid={!!fieldErrors.sending_unit || undefined}
									className={styles.formInput}
									value={view.sending_unit}
									onChange={set('sending_unit')}
									placeholder='VD: BV YHCT Nghệ An'
								/>
							</CfgField>
							<CfgField cfg={cfg} name='professional_field' htmlFor={fid('professional_field')} error={fieldErrors.professional_field} label='Lĩnh vực chuyên môn'>
								<input id={fid('professional_field')} aria-invalid={!!fieldErrors.professional_field || undefined}
									className={styles.formInput}
									value={view.professional_field}
									onChange={set('professional_field')}
									placeholder='VD: Bác sĩ y khoa'
								/>
							</CfgField>
							<CfgField cfg={cfg} name='practice_form' htmlFor={fid('practice_form')} error={fieldErrors.practice_form} label='Hình thức hành nghề'>
								<input id={fid('practice_form')} aria-invalid={!!fieldErrors.practice_form || undefined}
									className={styles.formInput}
									value={view.practice_form}
									onChange={set('practice_form')}
									placeholder='VD: Khám bệnh, chữa bệnh y khoa'
								/>
							</CfgField>
							<CfgField cfg={cfg} name='vehicle_plate' htmlFor={fid('vehicle_plate')} error={fieldErrors.vehicle_plate} label='Biển số xe (giấy gửi xe)'>
								<input id={fid('vehicle_plate')} aria-invalid={!!fieldErrors.vehicle_plate || undefined}
									className={styles.formInput}
									value={view.vehicle_plate}
									onChange={set('vehicle_plate')}
									placeholder='VD: 37K2-683.50'
								/>
							</CfgField>
						</>
					)}

					<CfgField
						cfg={cfg}
						name='note' htmlFor={fid('note')}
						error={fieldErrors.note}
						label='Ghi chú'
						style={full}
					>
						<input id={fid('note')} aria-invalid={!!fieldErrors.note || undefined}
							className={styles.formInput}
							value={view.note}
							onChange={set('note')}
						/>
					</CfgField>
					<CustomFields
						cfg={cfg}
						value={viewCustom}
						// Chỉ ghi nhận ô vừa đổi so với giá trị đang hiện — không "giữ cứng" giá trị người
						// khác vừa lưu (lần đổi sau của họ vẫn hiện / không bị gửi đè)
						onChange={(next) =>
							setCustom((prev) => {
								const out = { ...prev };
								for (const k of Object.keys(next))
									if (JSON.stringify(next[k]) !== JSON.stringify(viewCustom[k])) out[k] = next[k];
								return out;
							})
						}
						errors={fieldErrors}
						sectionClassName={m.formSectionTitle}
						inputClassName={styles.formInput}
					/>
					<CustomFieldsView
						cfg={regCfg}
						data={regCustom}
						itemClassName={m.formGroup}
						labelClassName={m.formLabel}
					/>
				</div>
			)}

			{activeTab === 'registration' && (
				<RegistrationReviewTab
					enrollmentId={enrollment.id}
					traineeName={enrollment.trainee_name}
				/>
			)}

			{activeTab === 'rotations' && (
				<>
					<div className={`${m.formLabelRow} ${styles.hint}`}>
						Thay đổi ở tab này được lưu ngay.
						<HelpTip>
							Mọi thay đổi ở tab Vòng thực hành (khoa, ngày, người hướng dẫn, kết quả) được lưu ngay — không cần bấm
							"Lưu hồ sơ".
						</HelpTip>
					</div>
					<RotationsPanel
						enrollmentId={enrollment.id}
						who={enrollment.practice_code || enrollment.trainee_name}
						hasProgram={!!enrollment.program_id && !programChanged}
						approved={enrollment.status === 'approved'}
						enrollmentStart={view.start_date || null}
						onChanged={onSaved}
					/>
				</>
			)}

			{activeTab === 'documents' && (
				<>
					{dirty && (
						<div className={styles.errorBanner}>
							Tab "Thông tin hồ sơ" còn thay đổi chưa lưu — giấy tờ in theo dữ liệu đã lưu, bấm "Lưu hồ sơ" trước khi in.
						</div>
					)}
					<PracticeDocumentsBar
						enrollmentId={enrollment.id}
						who={enrollment.practice_code || enrollment.trainee_name}
						refreshKey={enrollment}
					/>
				</>
			)}

			{activeTab === 'attendance' && (
				<TraineeAttendanceTab
					traineeId={enrollment.trainee_id}
					enrollmentId={enrollment.id}
				/>
			)}

			{activeTab === 'results' && (
				<TraineeResultsTab
					traineeId={enrollment.trainee_id}
					enrollmentId={enrollment.id}
				/>
			)}

			{activeTab === 'history' && <EnrollmentHistoryTab enrollmentId={enrollment.id} />}

			{activeTab === 'lessons' && (
				<div>
					<div
						style={{
							display: 'flex',
							alignItems: 'center',
							justifyContent: 'space-between',
							marginBottom: 'var(--space-2)',
						}}
					>
						<span className={`${m.formLabelRow} ${styles.hint}`}>
							{done}/{lessons.length} bài đã học
							<HelpTip>Tự tính theo điểm danh: bài tính là đã học khi có mặt mọi buổi của bài.</HelpTip>
						</span>
						<button
							type='button'
							className={styles.btnGhost}
							onClick={resync}
							title='Thêm bài học mới của chương trình, bỏ bài không còn trong chương trình (giữ tiến độ bài còn lại)'
						>
							Đồng bộ lại theo chương trình
						</button>
					</div>
					{lessons.length === 0 ? (
						<div className={styles.subEmpty}>Chương trình chưa có bài học nào.</div>
					) : (
						<div className={styles.subList}>
							{lessons.map((l) => (
								<div
									key={l.lesson_id}
									className={styles.subRow}
								>
									<div className={styles.subRowMain}>
										<div className={styles.subRowName}>
											{l.code ? `${l.code} · ` : ''}
											{l.title}
										</div>
										<div className={styles.subRowMeta}>
											{l.total_hours} tiết · {l.credits} tín chỉ
											{l.completed_at ? ` · xong ${day(l.completed_at).split('-').reverse().join('/')}` : ''}
										</div>
									</div>
									<Badge tone={LESSON_STATUS_TONE[l.status]}>{LESSON_STATUS_LABEL[l.status]}</Badge>
								</div>
							))}
						</div>
					)}
				</div>
			)}
		</Modal>
	);
}
