import { useCallback, useEffect, useMemo, useState } from 'react';
import { LayersSvg } from '@/assets/icons';
import {
	Badge,
	ErrorState,
	FormField,
	InlineLoading,
	Modal,
	ModalActions,
	SearchableSelect,
	type BadgeTone,
} from '@/shared/components';
import { formatDateRange } from '@/shared/utils';
import { showToast } from '@/shared/utils/feedback';
import { usePermission } from '@/shared/hooks/usePermission';
import {
	addClass,
	getTransferTargets,
	transferEnrollment,
	type TransferClass,
	type TransferTarget,
	type TransferTargets,
} from '../api/courseApi';
import type { Enrollment } from '../types/course.type';
import styles from './TransferEnrollmentModal.module.css';

const stateOf = (k: TransferClass): { label: string; tone: BadgeTone } =>
	k.opened
		? { label: 'Đã mở lớp', tone: 'green' }
		: k.class_approved >= k.class_min
			? { label: 'Đủ sĩ số, chờ mở', tone: 'amber' }
			: { label: 'Chưa mở lớp', tone: 'gray' };

const courseLabel = (t: TransferTarget) => {
	if (t.is_current) return `${t.course_name} (khóa hiện tại — đổi lớp)`;
	const dates = t.is_rolling ? 'Mở liên tục' : formatDateRange(t.start_date, t.end_date);
	return `${t.course_name}${dates ? ` · ${dates}` : ''}${t.duplicate ? ' · đã có hồ sơ' : ''}`;
};

/** Lớp hiện tại của hồ sơ trong khóa đang ở: class_id NULL = lớp 1. */
const isCurrentClass = (t: TransferTarget, k: TransferClass, classId: string | null) =>
	t.is_current && (classId ? k.class_id === classId : k.class_no === 1);

/** Hồ sơ chờ duyệt không xếp lớp; khóa không xét sĩ số không có lớp để chọn. */
const choosesClassIn = (d: TransferTargets, t: TransferTarget) => t.class_rule && d.enrollment.status !== 'pending';
/** Lớp chọn được: không phải lớp đang ở, còn chỗ. */
const canPickClass = (d: TransferTargets, t: TransferTarget, k: TransferClass) =>
	choosesClassIn(d, t) && !isCurrentClass(t, k, d.enrollment.class_id) && k.room !== 0;
/** Lựa chọn "Mở lớp mới" ở khóa hiện tại: mở thêm lớp cho chương trình rồi chuyển sang. */
const NEW_CLASS = '__new__';
/** Lớp chọn sẵn: lớp còn chỗ đầu tiên; khóa hiện tại hết lớp khác thì "Mở lớp mới" (nếu được). */
const defaultClass = (d: TransferTargets, t: TransferTarget | null, canAdd: boolean) =>
	!t ? null : (t.classes.find((k) => canPickClass(d, t, k))?.class_id ?? (t.is_current && canAdd ? NEW_CLASS : null));

/**
 * Chuyển 1 học viên sang lớp khác cùng khóa, hoặc sang khóa (đợt) khác cùng chương trình.
 * Hồ sơ đăng ký, học phí và các lần nộp tiền đi theo học viên; máy chủ chặn khi học viên đã
 * có điểm danh / điểm / bài thi ở khóa hiện tại hoặc lớp đích hết chỗ.
 */
export function TransferEnrollmentModal({
	enrollment,
	onClose,
	onSaved,
}: {
	enrollment: Enrollment;
	onClose: () => void;
	onSaved: () => void;
}) {
	const [data, setData] = useState<TransferTargets | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [courseId, setCourseId] = useState('');
	const [classId, setClassId] = useState<string | null>(null);
	const [saving, setSaving] = useState(false);
	// Mở lớp mới cần quyền sửa khóa (POST /courses/:id/classes)
	const canAdd = usePermission().has('courses:update');

	/** Chọn khóa ⇒ chọn sẵn lớp còn chỗ đầu tiên. */
	const chooseCourse = (d: TransferTargets, id: string) => {
		setCourseId(id);
		setClassId(defaultClass(d, d.targets.find((x) => x.course_id === id) ?? null, canAdd));
	};

	const load = useCallback(
		() =>
			getTransferTargets(enrollment.id)
				.then((d) => {
					setData(d);
					setError(null);
					// Mặc định: khóa hiện tại — đổi lớp (hồ sơ đã duyệt); không có thì khóa khác đầu tiên chưa có hồ sơ
					const t = d.targets.find((x) => x.is_current) ?? d.targets.find((x) => !x.duplicate) ?? null;
					setCourseId(t?.course_id ?? '');
					setClassId(defaultClass(d, t, canAdd));
				})
				.catch((err: unknown) => setError(err instanceof Error ? err.message : 'Không tải được danh sách khóa')),
		[enrollment.id, canAdd],
	);
	useEffect(() => {
		void load();
	}, [load]);

	const target = data?.targets.find((t) => t.course_id === courseId) ?? null;
	const status = data?.enrollment.status ?? enrollment.status;
	const currentClassId = data?.enrollment.class_id ?? null;
	const choosesClass = !!data && !!target && choosesClassIn(data, target);

	const options = useMemo(
		() =>
			(data?.targets ?? []).map((t) => ({
				id: t.course_id,
				name: courseLabel(t),
				group: t.is_current ? 'Khóa hiện tại' : 'Khóa khác cùng chương trình',
			})),
		[data],
	);

	const allFull = choosesClass && !classId;
	// Người chờ sang khóa hết chỗ thì vẫn chờ ở khóa đích; đã duyệt thì phải có lớp còn chỗ
	const blocked = !target || target.duplicate || (target.is_current && !classId) || (allFull && status === 'approved');

	const newClassNo = target ? Math.max(0, ...target.classes.map((k) => k.class_no)) + 1 : 1;

	const save = async () => {
		if (!target || blocked || !data) return;
		setSaving(true);
		let opened: number | null = null;
		try {
			let toClass = classId;
			if (classId === NEW_CLASS) {
				const k = await addClass(target.course_id, data.enrollment.program_id);
				opened = k.class_no;
				toClass = k.class_id;
			}
			const r = await transferEnrollment(enrollment.id, target.course_id, toClass);
			const where = r.class_no && (target.is_current || target.classes.length > 1) ? `lớp ${r.class_no} — ` : '';
			const tail = r.status === 'waitlisted' ? ' (danh sách chờ)' : r.status === 'pending' ? ' (chờ duyệt)' : '';
			showToast('success', `Đã chuyển ${enrollment.trainee_name} sang ${where}${r.course_name}${tail}`);
			onSaved();
			onClose();
		} catch (err) {
			const msg = err instanceof Error ? err.message : 'Chuyển thất bại';
			// Lớp đã mở mà chuyển hỏng: báo rõ để cán bộ chuyển lại / xóa lớp trống
			showToast('error', opened ? `Đã mở lớp ${opened} nhưng chưa chuyển được học viên: ${msg}` : msg);
			if (opened) {
				onSaved();
				void load();
			}
		} finally {
			setSaving(false);
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			icon={<LayersSvg />}
			title={`Chuyển lớp / khóa — ${enrollment.trainee_name}`}
			subtitle={[enrollment.program_code ?? enrollment.program_name, data?.enrollment.course_name ?? null]
				.filter(Boolean)
				.join(' · ')}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={save}
					loading={saving}
					disabled={!data || blocked}
					confirmLabel='Chuyển'
				/>
			}
		>
			{error ? (
				<ErrorState
					desc={error}
					onRetry={() => void load()}
				/>
			) : !data ? (
				<InlineLoading />
			) : !data.targets.length ? (
				<p className={styles.note}>
					Chưa có khóa nào khác đang mở có chương trình này
					{status === 'pending' ? ' — hồ sơ chưa duyệt nên chưa đổi lớp được' : ''}. Tạo khóa (đợt) mới có chương trình
					này trước khi chuyển.
				</p>
			) : (
				<>
					<FormField
						label='Chuyển sang khóa'
						help='Chuyển sang khóa khác: hồ sơ đăng ký, học phí và các lần nộp tiền đi theo học viên. Học viên đã có điểm danh, điểm hoặc bài thi ở khóa hiện tại thì không chuyển được.'
					>
						<SearchableSelect
							options={options}
							value={courseId}
							onChange={(id) => chooseCourse(data, id)}
							placeholder='Chọn khóa học'
							searchPlaceholder='Tìm theo tên khóa'
						/>
					</FormField>

					{target?.duplicate && (
						<p className={styles.warn}>
							{enrollment.trainee_name} đã có hồ sơ chương trình này ở khóa đó — chọn khóa khác.
						</p>
					)}

					{target && !target.duplicate && choosesClass && (
						<fieldset className={styles.group}>
							<legend className={styles.label}>Vào lớp</legend>
							<div className={styles.list}>
								{target.classes.map((k) => {
									const isCurrent = isCurrentClass(target, k, currentClassId);
									const disabled = !canPickClass(data, target, k);
									const dates = formatDateRange(k.start_date, k.end_date);
									const st = stateOf(k);
									const size =
										k.class_max != null
											? `${k.class_approved}/${k.class_max} học viên`
											: `${k.class_approved} học viên`;
									return (
										<label
											key={k.class_id}
											className={`${styles.option} ${classId === k.class_id ? styles.optionChecked : ''} ${disabled ? styles.optionDisabled : ''}`}
										>
											<input
												type='radio'
												name='transfer-class-target'
												checked={classId === k.class_id}
												disabled={disabled}
												onChange={() => setClassId(k.class_id)}
											/>
											<span className={styles.text}>
												<span className={styles.title}>
													Lớp {k.class_no}
													<Badge tone={st.tone}>{st.label}</Badge>
													{isCurrent && <Badge tone='blue'>Lớp hiện tại</Badge>}
												</span>
												<span className={styles.hint}>
													{size}
													{!isCurrent && (k.room === 0 ? ' · đã đầy' : k.room != null ? ` · còn ${k.room} chỗ` : '')}
													{dates ? ` · ${dates}` : ''}
												</span>
											</span>
										</label>
									);
								})}
								{target.is_current && canAdd && (
									<label className={`${styles.option} ${classId === NEW_CLASS ? styles.optionChecked : ''}`}>
										<input
											type='radio'
											name='transfer-class-target'
											checked={classId === NEW_CLASS}
											onChange={() => setClassId(NEW_CLASS)}
										/>
										<span className={styles.text}>
											<span className={styles.title}>
												Lớp {newClassNo}
												<Badge tone='blue'>Mở lớp mới</Badge>
											</span>
											<span className={styles.hint}>
												Mở thêm lớp cho chương trình trong đợt này rồi chuyển học viên sang. Lớp mới có lịch học riêng; đủ sĩ
												số tối thiểu thì bấm "Mở lớp" ở tab Học viên.
											</span>
										</span>
									</label>
								)}
							</div>
						</fieldset>
					)}

					{target && !target.duplicate && (allFull || status !== 'approved' || !target.class_rule || data.enrollment.class_rule) && (
						<p className={allFull && status === 'approved' ? styles.warn : styles.note}>
							{allFull
								? status === 'approved'
									? target.is_current
										? 'Chưa có lớp nào khác còn chỗ trong đợt này — cần quyền sửa khóa để mở lớp mới.'
										: 'Các lớp đều đã đầy — nâng sĩ số tối đa hoặc mở thêm lớp trước khi chuyển.'
									: 'Các lớp của khóa đó đều đã đầy — học viên vẫn ở danh sách chờ, chuyển sang chờ ở khóa đó.'
								: status === 'pending'
									? 'Hồ sơ chưa duyệt: chuyển sang khóa đó và vẫn chờ duyệt — lớp được xếp khi duyệt.'
									: !target.class_rule
										? 'Khóa đó không xét sĩ số theo lớp.'
										: status === 'waitlisted'
											? 'Học viên đang ở danh sách chờ — chuyển xong sẽ được duyệt vào lớp đã chọn.'
											: null}
							{status === 'approved' && data.enrollment.class_rule && ' Chỗ trống ở lớp cũ sẽ được xếp cho người trong danh sách chờ.'}
						</p>
					)}
				</>
			)}
		</Modal>
	);
}
