import { useState } from 'react';
import { UsersSvg } from '@/assets/icons';
import { Badge, Modal, ModalActions, type BadgeTone } from '@/shared/components';
import { formatDateRange } from '@/shared/utils';
import { showToast } from '@/shared/utils/feedback';
import { moveToClass } from '../api/courseApi';
import type { CourseProgramLink, Enrollment, ProgramClass } from '../types/course.type';
import { classesOf, classOfEnrollment } from '../utils/programClass';
import styles from './MoveClassModal.module.css';

const roomOf = (l: CourseProgramLink, k: ProgramClass) =>
	l.class_max == null ? Infinity : Math.max(0, l.class_max - k.class_approved);

const stateOf = (l: CourseProgramLink, k: ProgramClass): { label: string; tone: BadgeTone } =>
	k.class_opened_at
		? { label: 'Đã mở lớp', tone: 'green' }
		: k.class_approved >= l.class_min
			? { label: 'Đủ sĩ số, chờ mở', tone: 'amber' }
			: { label: 'Chưa mở lớp', tone: 'gray' };

/**
 * Đổi lớp cho 1 học viên đã duyệt: chọn lớp khác cùng chương trình trong khóa (lớp đích
 * phải còn chỗ). Chỗ trống ở lớp cũ được xếp cho người trong danh sách chờ của khóa.
 */
export function MoveClassModal({
	courseId,
	link,
	enrollment,
	onClose,
	onSaved,
}: {
	courseId: string;
	link: CourseProgramLink;
	enrollment: Enrollment;
	onClose: () => void;
	onSaved: () => void;
}) {
	const classes = classesOf(link);
	const current = classOfEnrollment(link, enrollment.class_id);
	const canPick = (k: ProgramClass) => k.id !== current.id && roomOf(link, k) > 0;
	const [target, setTarget] = useState<string | null>(() => classes.find(canPick)?.id ?? null);
	const [saving, setSaving] = useState(false);

	const save = async () => {
		if (!target) return;
		setSaving(true);
		try {
			const r = await moveToClass(courseId, target, [enrollment.id]);
			showToast('success', `Đã chuyển ${enrollment.trainee_name} sang lớp ${r.class_no}`);
			onSaved();
			onClose();
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Đổi lớp thất bại');
		} finally {
			setSaving(false);
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			icon={<UsersSvg />}
			title={`Đổi lớp — ${enrollment.trainee_name}`}
			subtitle={`${link.program_code ? `${link.program_code} · ` : ''}${link.program_name} · đang ở lớp ${current.class_no}`}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={save}
					loading={saving}
					disabled={!target}
					confirmLabel='Đổi lớp'
				/>
			}
		>
			<fieldset className={styles.group}>
				<legend className={styles.label}>Chuyển sang lớp</legend>
				<div className={styles.list}>
					{classes.map((k) => {
						const isCurrent = k.id === current.id;
						const room = roomOf(link, k);
						const st = stateOf(link, k);
						const dates = formatDateRange(k.class_start, k.class_end);
						const disabled = !canPick(k);
						const size =
							link.class_max != null
								? `${k.class_approved}/${link.class_max} học viên`
								: `${k.class_approved} học viên`;
						return (
							<label
								key={k.id}
								className={`${styles.option} ${target === k.id ? styles.optionChecked : ''} ${disabled ? styles.optionDisabled : ''}`}
							>
								<input
									type='radio'
									name='move-class-target'
									checked={target === k.id}
									disabled={disabled}
									onChange={() => setTarget(k.id)}
								/>
								<span className={styles.text}>
									<span className={styles.title}>
										Lớp {k.class_no}
										<Badge tone={st.tone}>{st.label}</Badge>
										{isCurrent && <Badge tone='blue'>Lớp hiện tại</Badge>}
									</span>
									<span className={styles.hint}>
										{size}
										{!isCurrent && (room === 0 ? ' · đã đầy' : room !== Infinity ? ` · còn ${room} chỗ` : '')}
										{dates ? ` · ${dates}` : ''}
									</span>
								</span>
							</label>
						);
					})}
				</div>
			</fieldset>
			{!target && (
				<p className={styles.note}>
					Các lớp khác đều đã đầy — nâng sĩ số tối đa hoặc mở thêm lớp trước khi đổi lớp.
				</p>
			)}
			{target && link.class_course_waiting > 0 && (
				<p className={styles.note}>
					Chỗ trống ở lớp {current.class_no} sẽ được xếp cho người trong danh sách chờ của khóa.
				</p>
			)}
		</Modal>
	);
}
