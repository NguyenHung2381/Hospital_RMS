import { useEffect, useRef, useState } from 'react';
import { Badge } from '@/shared/components';
import { getRotationMentorOptions } from '../api/courseApi';
import type { EnrollmentRotation, MentorOption, MentorOptionList } from '../types/course.type';
import { formatDateVi } from '../utils/rotationDates';
import styles from '../pages/Courses.module.css';
import { RefreshSvg } from '@/assets/icons';

// Chọn người hướng dẫn (NHD): gõ tên / MNV / số CCHN → danh sách nhân sự (chưa gõ thì gợi ý
// nhân sự của khoa vòng), kèm số học viên đang kèm cùng lúc trong khoảng ngày của vòng. Người
// ngoài danh sách NHD đủ điều kiện / đã kèm đủ học viên hiện mờ kèm lý do, không chọn được
// (máy chủ cũng chặn). Hiển thị BẢN CHỤP đã lưu ở vòng (không phải hồ sơ hiện tại).
export function MentorPicker({
	rotation,
	disabled,
	onSelect,
	onRefresh,
	onSalutation,
}: {
	rotation: EnrollmentRotation;
	disabled?: boolean;
	onSelect: (userId: string | null) => void;
	onRefresh: () => void;
	onSalutation: (v: string) => void;
}) {
	const [query, setQuery] = useState('');
	const [open, setOpen] = useState(false);
	const [list, setList] = useState<MentorOptionList | null>(null);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

	useEffect(() => {
		if (!open) return;
		clearTimeout(timer.current);
		timer.current = setTimeout(() => {
			getRotationMentorOptions(rotation.id, query.trim())
				.then(setList)
				.catch(() => setList(null));
		}, 250);
		return () => clearTimeout(timer.current);
	}, [query, open, rotation.id, rotation.department_id, rotation.start_date, rotation.end_date]);
	const options: MentorOption[] = list?.rows ?? [];
	const noEligibleList = !!list?.eligible_only && list.eligible_total === 0;
	const pick = (o: MentorOption) => {
		if (o.blocked) return;
		onSelect(o.user_id);
		setQuery('');
		setOpen(false);
	};

	const r = rotation;
	return (
		<div style={{ position: 'relative' }}>
			{r.mentor_user_id ? (
				<div className={styles.mentorCard}>
					<div className={styles.mentorHead}>
						<div
							className={`${styles.segment} ${styles.salutation}`}
							title='Cách xưng hô in trên giấy tờ — bấm lần nữa để bỏ'
						>
							{(['ông', 'bà'] as const).map((v) => (
								<button
									key={v}
									type='button'
									className={`${styles.segBtn} ${r.mentor_salutation === v ? styles.segBtnActive : ''}`}
									disabled={disabled}
									aria-pressed={r.mentor_salutation === v}
									onClick={() => onSalutation(r.mentor_salutation === v ? '' : v)}
								>
									{v === 'ông' ? 'Ông' : 'Bà'}
								</button>
							))}
						</div>
						<span className={styles.mentorName}>
							{r.mentor_name}
							{r.mentor_staff_no && <span className={styles.hint}> · MNV {r.mentor_staff_no}</span>}
						</span>
						<button
							type='button'
							className={styles.linkBtn}
							disabled={disabled}
							onClick={onRefresh}
							title='Lấy lại thông tin mới nhất của người hướng dẫn (sau khi CCHN được cập nhật)'
						>
							<span className='icon-label'><RefreshSvg aria-hidden='true' />Làm mới</span></button>
						<button
							type='button'
							className={styles.linkBtn}
							disabled={disabled}
							onClick={() => onSelect(null)}
						>
							Bỏ chọn
						</button>
					</div>
					<div className={styles.subRowMeta}>
						{r.mentor_qualification ?? '—'} · CCHN {r.mentor_license_no ?? 'chưa có'}
						{r.mentor_license_date ? ` (${formatDateVi(r.mentor_license_date)})` : ''}
						{r.mentor_dob ? ` · Sinh ${formatDateVi(r.mentor_dob)}` : ''}
					</div>
					{r.mentor_scope && (
						<div
							className={styles.subRowMeta}
							title={r.mentor_scope}
						>
							Phạm vi: {r.mentor_scope}
						</div>
					)}
				</div>
			) : (
				<>
					<input
						className={styles.subSelect}
						style={{ width: '100%', boxSizing: 'border-box' }}
						placeholder='Gõ tên, MNV hoặc số CCHN…'
						aria-label='Tìm người hướng dẫn theo tên, MNV hoặc số CCHN'
						value={query}
						disabled={disabled}
						onChange={(e) => {
							setQuery(e.target.value);
							setOpen(true);
						}}
						onFocus={() => setOpen(true)}
						onBlur={() => setTimeout(() => setOpen(false), 150)}
					/>
					{open && (
						<div
							style={{
								position: 'absolute',
								zIndex: 20,
								left: 0,
								right: 0,
								top: '100%',
								maxHeight: 240,
								overflow: 'auto',
								background: 'var(--color-white)',
								border: '1px solid var(--color-gray-200)',
								borderRadius: 'var(--radius-lg)',
								boxShadow: '0 8px 24px rgba(0,0,0,.12)',
							}}
						>
							{noEligibleList && (
								<div
									className={styles.subRowMeta}
									style={{ padding: 8, color: 'var(--tone-amber-fg)' }}
								>
									Chưa có ai trong danh sách người hướng dẫn đủ điều kiện — đánh dấu ở màn Hồ sơ hành nghề (CCHN) hoặc
									nhập Phụ lục 1 bằng "Cập nhật từ Excel".
								</div>
							)}
							{options.length === 0 ? (
								<div
									className={styles.subRowMeta}
									style={{ padding: 8 }}
								>
									{query.trim() ? 'Không tìm thấy nhân sự phù hợp' : 'Gõ để tìm (đang gợi ý nhân sự của khoa)'}
								</div>
							) : (
								options.map((o) => (
									<div
										key={o.user_id}
										role='option'
										aria-selected={false}
										aria-disabled={!!o.blocked}
										title={o.blocked ?? undefined}
										style={{
											padding: '6px 10px',
											cursor: o.blocked ? 'not-allowed' : 'pointer',
											opacity: o.blocked ? 0.6 : 1,
											borderBottom: '1px solid var(--color-gray-100)',
										}}
										onMouseDown={() => pick(o)}
									>
										<div className={styles.subRowName}>
											{o.full_name}
											{o.staff_number != null ? ` · MNV ${o.staff_number}` : ''}
											{o.mentor_eligible && (
												<Badge
													tone='teal'
													style={{ marginLeft: 6 }}
													title='Có trong danh sách người hướng dẫn đủ điều kiện'
												>
													Đủ điều kiện
												</Badge>
											)}
										</div>
										<div className={styles.subRowMeta}>
											{o.department_name ?? '—'} · {o.license_no ? `CCHN ${o.license_no}` : 'chưa có CCHN'}
											{o.load != null && list && ` · đang kèm ${o.load}/${list.max_mentor_load} học viên`}
										</div>
										{o.blocked && (
											<div
												className={styles.subRowMeta}
												style={{ color: 'var(--tone-red-fg)' }}
											>
												{o.blocked}
											</div>
										)}
									</div>
								))
							)}
						</div>
					)}
				</>
			)}
		</div>
	);
}
