import { useEffect, useId, useState } from 'react';
import { Modal, ModalActions } from '@/shared/components';
import m from '@/shared/components/Modal/Modal.module.css';
import { InfoSvg, TrashSvg } from '@/assets/icons';
import { getCourseDeleteImpact, type CourseDeleteImpact } from '../api/courseDeleteImpactApi';
import type { Course } from '../types/course.type';

// So tên khóa khi gõ xác nhận: bỏ khoảng trắng thừa, chuẩn NFC (gõ tiếng Việt có thể ra NFD)
const norm = (s: string) => s.normalize('NFC').replace(/\s+/g, ' ').trim();

/**
 * Xóa khóa học: tải số dữ liệu mất theo (ghi danh, buổi học, điểm danh, điểm) trước khi cho
 * xác nhận. Còn học viên đã duyệt thì phải gõ lại đúng tên khóa mới bấm xóa được; khóa đã cấp
 * giấy chứng nhận / có CME / học phí đã xác nhận / đã chốt sổ thì khóa hẳn nút (backend cũng chặn).
 */
export function CourseDeleteModal({
	course,
	onClose,
	onConfirm,
	loading,
}: {
	course: Course;
	onClose: () => void;
	onConfirm: () => void;
	loading: boolean;
}) {
	const [impact, setImpact] = useState<CourseDeleteImpact | null>(null);
	const [loadError, setLoadError] = useState('');
	const [typed, setTyped] = useState('');
	const inputId = useId();

	useEffect(() => {
		let alive = true;
		getCourseDeleteImpact(course.id)
			.then((r) => alive && setImpact(r))
			.catch((err) => {
				if (alive)
					setLoadError(err instanceof Error ? err.message : 'Không tải được dữ liệu của khóa học');
			});
		return () => {
			alive = false;
		};
	}, [course.id]);

	const needsTyping = !!impact && impact.approved_enrollments > 0;
	const typedOk = !needsTyping || norm(typed) === norm(impact?.name ?? course.name);
	const canConfirm = !!impact?.can_delete && typedOk;

	return (
		<Modal
			open
			onClose={onClose}
			title='Xóa khóa học'
			subtitle={course.name}
			icon={<TrashSvg />}
			tone='danger'
			size='sm'
			closeOnBackdrop={!loading}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={onConfirm}
					loading={loading}
					disabled={!canConfirm}
					confirmLabel='Xác nhận xóa'
					danger
				/>
			}
		>
			<div className={m.stack}>
				{!impact && !loadError && (
					<p
						className={m.deleteDesc}
						role='status'
					>
						Đang kiểm tra dữ liệu của khóa học…
					</p>
				)}
				{loadError && <div className={m.error}>{loadError}</div>}
				{impact && !impact.can_delete && (
					<>
						<p className={m.deleteDesc}>
							Không thể xóa <strong>{course.name}</strong>:
						</p>
						<ul className={m.deleteDesc}>
							{impact.blockers.map((b) => (
								<li key={b}>{b}</li>
							))}
						</ul>
						<div className={m.warnBox}>
							<InfoSvg />
							<span>Hãy đóng khóa (hủy) thay vì xóa để giữ hồ sơ.</span>
						</div>
					</>
				)}
				{impact?.can_delete && (
					<>
						<p className={m.deleteDesc}>
							Bạn có chắc muốn xóa <strong>{course.name}</strong> khỏi hệ thống? Dữ liệu sau sẽ bị
							xóa theo và không thể hoàn tác:
						</p>
						<ul className={m.deleteDesc}>
							<li>
								<strong>{impact.enrollments}</strong> lượt ghi danh (
								<strong>{impact.approved_enrollments}</strong> học viên đã duyệt)
							</li>
							<li>
								<strong>{impact.sessions}</strong> buổi học (
								<strong>{impact.sessions_held}</strong> buổi đã diễn ra)
							</li>
							<li>
								<strong>{impact.attendance_records}</strong> bản ghi điểm danh (
								<strong>{impact.attendance_present}</strong> lượt có mặt)
							</li>
							{impact.grades > 0 && (
								<li>
									<strong>{impact.grades}</strong> đầu điểm
								</li>
							)}
							<li>Phân công giảng viên, lịch học, tài liệu của khóa</li>
						</ul>
						{needsTyping && (
							<div className={m.formGroup}>
								<label
									className={m.formLabel}
									htmlFor={inputId}
								>
									Khóa đang có học viên đã duyệt — gõ lại tên khóa học để xác nhận
								</label>
								<input
									id={inputId}
									className={m.formInput}
									value={typed}
									onChange={(e) => setTyped(e.target.value)}
									placeholder={impact.name}
									autoComplete='off'
									spellCheck={false}
								/>
							</div>
						)}
					</>
				)}
			</div>
		</Modal>
	);
}
