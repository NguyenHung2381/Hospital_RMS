import { useId, useEffect, useMemo, useState } from 'react';
import { UserPlusSvg } from '@/assets/icons';
import { DatePicker, HelpTip, Modal, ModalActions, SearchableSelect, Toggle } from '@/shared/components';
import { FormField } from '@/shared/components/Input/FormField';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN, toIsoDate } from '@/shared/utils/formatDate';
import type { PracticeProgram } from '@/features/practice/types/practice.type';
import { planPreview } from '@/features/practice/utils/programText';
import { autoArrangeRotations, getProgramLinks } from '../api/courseApi';
import { fetchEnrollCandidates, registerCandidate, type SimpleItem } from '../hooks/useCourseDetail';
import type { Course, CourseProgramLink } from '../types/course.type';
import styles from '../pages/Courses.module.css';
import m from '@/shared/components/Modal/Modal.module.css';
import { CfgField, CustomFields, useFormConfig, type CustomValues } from '@/shared/formConfig';
import { programLabel } from '@/shared/utils/helper';

// Vòng nhiều khoa được chọn (Nội khoa: 12 khoa) ⇒ chỉ ghi số khoa, rê chuột xem đủ
const deptSummary = (names: string) => {
	const list = names.split(', ').filter(Boolean);
	return list.length <= 3 ? list.join(', ') : `chọn 1 trong ${list.length} khoa`;
};


/**
 * Thêm 1 hồ sơ thực hành GPHN: chọn sổ (khóa GPHN), chương trình, học viên, ngày bắt đầu.
 * Ghi danh hộ được duyệt luôn; có ngày bắt đầu + bật "Tự xếp" thì xếp luôn khoa · ngày · người
 * hướng dẫn (như nút "Tự động xếp" ở hồ sơ). Có danh mục chương trình (`programs`) thì xem trước
 * lịch dự kiến theo mẫu vòng.
 */
export function AddPracticeRecordModal({
	courses,
	defaultCourseId,
	defaultProgramId,
	programs,
	onClose,
	onAdded,
}: {
	courses: Course[];
	defaultCourseId?: string;
	/** Chọn sẵn chương trình (đang xem ở màn Thực hành GPHN) nếu sổ có chương trình đó. */
	defaultProgramId?: string;
	/** Chương trình GPHN kèm mẫu vòng — để xem trước lịch. */
	programs?: PracticeProgram[];
	onClose: () => void;
	/** id hồ sơ vừa tạo. */
	onAdded: (enrollmentId: string) => void;
}) {
	// id duy nhất cho từng ô — CfgField nối nhãn qua htmlFor
	const fieldUid = useId();
	const fid = (name: string) => `${fieldUid}-${name}`;

	const [courseId, setCourseId] = useState(defaultCourseId || courses[0]?.id || '');
	const [links, setLinks] = useState<CourseProgramLink[]>([]);
	const [programId, setProgramId] = useState('');
	const [candidates, setCandidates] = useState<SimpleItem[]>([]);
	const [candidateId, setCandidateId] = useState('');
	const [startDate, setStartDate] = useState(() => toIsoDate(new Date()));
	const [arrangeNow, setArrangeNow] = useState(true);
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState('');
	// Nhãn / bắt buộc / trường tùy chỉnh theo Cấu hình form (hồ sơ thực hành GPHN)
	const cfg = useFormConfig('enrollment', 'practice');
	const [custom, setCustom] = useState<CustomValues>({});
	const [errors, setErrors] = useState<Record<string, string>>({});

	useEffect(() => {
		fetchEnrollCandidates()
			.then(setCandidates)
			.catch(() => setCandidates([]));
	}, []);

	useEffect(() => {
		if (!courseId) return;
		let cancelled = false;
		getProgramLinks(courseId)
			.then((r) => {
				if (cancelled) return;
				setLinks(r);
				setProgramId(
					defaultProgramId && r.some((l) => l.program_id === defaultProgramId)
						? defaultProgramId
						: r.length === 1
							? r[0].program_id
							: '',
				);
			})
			.catch(() => !cancelled && setLinks([]));
		return () => {
			cancelled = true;
		};
	}, [courseId, defaultProgramId]);

	const courseOptions = useMemo(() => courses.map((c) => ({ id: c.id, name: c.name })), [courses]);
	const needProgram = links.length > 0 && !programId;
	const preview = useMemo(() => {
		const rounds = programs?.find((p) => p.id === programId)?.rounds ?? [];
		return startDate && rounds.length ? planPreview(rounds, startDate) : [];
	}, [programs, programId, startDate]);

	const save = async () => {
		const errs = cfg.validate({ program_id: programId }, custom, { mode: 'edit' });
		setErrors(errs);
		if (Object.values(errs).some(Boolean)) return;
		setSaving(true);
		setError('');
		try {
			const out = await registerCandidate(courseId, candidateId, programId || undefined, {
				custom,
				form_variant: 'practice',
			});
			if (arrangeNow && startDate && programId) {
				try {
					await autoArrangeRotations(out.id, startDate);
					showToast('success', 'Đã thêm hồ sơ và xếp lịch các vòng khoa');
				} catch (err) {
					showToast(
						'info',
						`Đã thêm hồ sơ, chưa tự xếp lịch được: ${err instanceof Error ? err.message : 'lỗi'} — xếp ở trang hồ sơ`,
					);
				}
			} else showToast('success', 'Đã thêm hồ sơ — bước tiếp: xếp lịch thực hành');
			onAdded(out.id);
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Thêm hồ sơ thất bại');
		} finally {
			setSaving(false);
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			icon={<UserPlusSvg />}
			title='Thêm học viên thực hành GPHN'
			bodyClassName={m.stack}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={save}
					loading={saving}
					disabled={!courseId || !candidateId || needProgram}
					confirmLabel='Thêm học viên'
				/>
			}
		>
			{error && <div className={styles.errorBanner}>{error}</div>}
			<div className={styles.formGrid2}>
				<FormField
					label='Sổ thực hành'
					style={{ gridColumn: '1 / -1' }}
				>
					<SearchableSelect
						options={courseOptions}
						value={courseId}
						onChange={setCourseId}
						placeholder='Chọn sổ (khóa GPHN)'
					/>
				</FormField>
				<CfgField
					cfg={cfg}
					name='program_id' htmlFor={fid('program_id')}
					error={errors.program_id}
					label='Chương trình thực hành'
					style={{ gridColumn: '1 / -1' }}
				>
					<select id={fid('program_id')} aria-invalid={!!errors.program_id || undefined}
						className={styles.formInput}
						value={programId}
						onChange={(e) => {
							setProgramId(e.target.value);
							setErrors((er) => ({ ...er, program_id: '' }));
						}}
						disabled={!links.length}
					>
						<option value=''>{links.length ? '-- Chọn chương trình --' : 'Đợt chưa gắn chương trình'}</option>
						{links.map((p) => (
							<option
								key={p.program_id}
								value={p.program_id}
							>
								{programLabel(p)}
							</option>
						))}
					</select>
				</CfgField>
				<FormField
					label='Học viên'
					help='Hồ sơ được duyệt luôn. Chưa có trong danh sách? Thêm ở mục Học viên trước, hoặc nhập cả sổ thực hành bằng "Nhập sổ Excel".'
					style={{ gridColumn: '1 / -1' }}
				>
					<SearchableSelect
						options={candidates}
						value={candidateId}
						onChange={setCandidateId}
						placeholder='Gõ tên để tìm học viên / nhân viên nội viện'
					/>
				</FormField>
				<FormField label='Ngày bắt đầu thực hành'>
					<DatePicker
						value={startDate}
						onChange={setStartDate}
					/>
				</FormField>
				<FormField
					label='Tự xếp khoa · ngày · NHD ngay'
					help='Xếp luôn khoa · ngày · người hướng dẫn như nút "Tự động xếp" ở hồ sơ (cần ngày bắt đầu và chương trình).'
				>
					<Toggle
						on={arrangeNow}
						onChange={() => setArrangeNow((v) => !v)}
					/>
				</FormField>
				{preview.length > 0 && (
					<div style={{ gridColumn: '1 / -1' }}>
						<div className={`${m.formSectionTitle} ${m.formLabelRow}`}>
							Lịch dự kiến theo mẫu vòng
							<HelpTip>
								Khi xếp, hệ thống có thể đảo thứ tự vòng và chọn khoa / người hướng dẫn còn chỗ (tối đa học viên
								mỗi NHD).
							</HelpTip>
						</div>
						<ol style={{ margin: 0, paddingLeft: 'var(--space-5)', fontSize: 'var(--font-size-sm)', lineHeight: 1.7 }}>
							{preview.map((p) => (
								<li key={p.round.id}>
									<b>{p.round.title}</b> · {formatDateVN(p.start)} – {formatDateVN(p.end)}
									{p.round.departments && (
										<span
											className={styles.descText}
											title={p.round.departments}
										>
											{' '}
											({deptSummary(p.round.departments)})
										</span>
									)}
								</li>
							))}
						</ol>
						<div className={styles.hint}>Kết thúc dự kiến {formatDateVN(preview[preview.length - 1].end)}.</div>
					</div>
				)}
				<CustomFields
					cfg={cfg}
					value={custom}
					onChange={setCustom}
					errors={errors}
					sectionClassName={m.formSectionTitle}
					inputClassName={styles.formInput}
				/>
			</div>
		</Modal>
	);
}
