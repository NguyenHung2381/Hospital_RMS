import { useState } from 'react';
import { Badge, ConfirmDeleteModal, SearchableSelect, SearchInput, RowActions, TableEmpty, TableError } from '@/shared/components';
import { SkeletonTable } from '@/shared/components/Loading';
import { Pagination } from '@/shared/components/Table/Pagination';
import tbl from '@/shared/components/Table/Table.module.css';
import { usePermission } from '@/shared/hooks/usePermission';
import { formatDateOr } from '@/shared/utils';
import type { usePracticeMentors } from '../hooks/usePracticeMentors';
import type { MentorIssue, PracticeMentor } from '../types/mentor.type';
import { MentorFormModal } from './MentorFormModal';
import styles from '../pages/Lecturers.module.css';

const COLS = 7;

/**
 * Tab "Người hướng dẫn thực hành" của màn Giảng viên: danh sách NHD đủ điều kiện (Phụ lục 1) theo
 * khoa hướng dẫn, kèm số học viên đang kèm hôm nay. Nút thêm / nhập Phụ lục 1 nằm ở đầu trang
 * (Lecturers.tsx) — `editing` do trang giữ để nút "Thêm" ở đầu trang mở cùng hộp thoại.
 */
export function MentorsTab({
	d,
	editing,
	setEditing,
}: {
	d: ReturnType<typeof usePracticeMentors>;
	editing: PracticeMentor | 'new' | null;
	setEditing: (m: PracticeMentor | 'new' | null) => void;
}) {
	const { has } = usePermission();
	const [deleting, setDeleting] = useState<PracticeMentor | null>(null);
	const hasFilter = !!(d.search || d.departmentId || d.issue);

	return (
		<div className={styles.tableCard}>
			<div className={styles.tableHeader}>
				<div className={styles.tableHeaderLeft}>
					<span className={styles.tableTitle}>Người hướng dẫn thực hành</span>
					<span className={tbl.cellSub}>{d.total} người</span>
				</div>
				<div className={`${styles.tableControls} ${styles.mentorControls}`}>
					<SearchInput value={d.search} onChange={d.handleSearch} placeholder='Tìm theo tên, MNV, số CCHN...' />
					<div className={styles.deptFilter}>
						<SearchableSelect
							options={[{ id: '', name: 'Mọi khoa hướng dẫn' }, ...d.departments]}
							value={d.departmentId}
							onChange={d.setDepartmentId}
							placeholder='Mọi khoa hướng dẫn'
							aria-label='Lọc theo khoa hướng dẫn'
							size='sm'
						/>
					</div>
					<select
						className={styles.filterSelect}
						aria-label='Lọc người cần rà soát'
						value={d.issue}
						onChange={(e) => d.setIssue(e.target.value as MentorIssue)}
					>
						<option value=''>Rà soát: tất cả</option>
						<option value='dept_diff'>Hướng dẫn khác khoa nhân sự</option>
						<option value='no_license'>Chưa có số CCHN</option>
						<option value='inactive'>Tài khoản đã khoá</option>
					</select>
				</div>
			</div>

			<div className={styles.tableWrap}>
				<table className={styles.table}>
					<thead>
						<tr>
							<th className={`${styles.th} ${tbl.thIdx}`}>STT</th>
							<th className={styles.th}>Người hướng dẫn</th>
							<th className={styles.th}>Khoa hướng dẫn</th>
							<th className={styles.th}>Chứng chỉ hành nghề</th>
							<th className={styles.th}>Kinh nghiệm</th>
							<th
								className={styles.th}
								title='Số học viên đang kèm hôm nay / tối đa cùng lúc (cấu hình PRACTICE_MENTOR_MAX_TRAINEES)'
							>
								Đang kèm
							</th>
							<th className={`${styles.th} ${styles.thRight}`}>Thao tác</th>
						</tr>
					</thead>
					<tbody>
						{d.isLoadingData ? (
							<SkeletonTable rows={d.pageSize || 8} cols={COLS} />
						) : d.error && d.total === 0 ? (
							<TableError colSpan={COLS} desc={d.error} onRetry={d.refreshData} />
						) : d.total === 0 ? (
							<TableEmpty
								colSpan={COLS}
								title={hasFilter ? 'Không có người hướng dẫn khớp bộ lọc' : 'Chưa có người hướng dẫn nào'}
								desc={hasFilter ? 'Thử đổi từ khóa hoặc bộ lọc' : 'Nhập Phụ lục 1 hoặc thêm từng người để bắt đầu.'}
							/>
						) : (
							d.rows.map((m, i) => {
								const full = d.maxLoad != null && m.load_today >= d.maxLoad;
								const deptDiff = !!m.mentor_department_id && m.mentor_department_id !== m.staff_department_id;
								return (
									<tr key={m.user_id} className={styles.tr}>
										<td className={`${styles.td} ${styles.tdIdx}`}>
											{(d.safePage - 1) * (d.pageSize || d.total) + i + 1}
										</td>
										<td className={styles.td}>
											<div className={styles.personName}>{m.full_name}</div>
											<div className={styles.personSub}>
												MNV {m.staff_number ?? '—'}
												{m.qualification ? ` · ${m.qualification}` : ''}
											</div>
											{!m.is_active && <Badge tone='red'>Tài khoản đã khoá</Badge>}
										</td>
										<td className={styles.td}>
											<div className={styles.descText}>{m.department_name ?? '—'}</div>
											{deptDiff && (
												<div className={styles.personSub}>Khoa nhân sự: {m.staff_department_name ?? '—'}</div>
											)}
										</td>
										<td className={styles.td}>
											{m.license_no ? (
												<>
													<div className={tbl.cellCode}>{m.license_no}</div>
													<div className={styles.personSub}>
														Cấp {formatDateOr(m.issued_date)}
														{m.adjusted_scope || m.practice_scope ? ` · ${m.adjusted_scope || m.practice_scope}` : ''}
													</div>
												</>
											) : (
												<Badge tone='amber'>Chưa có số CCHN</Badge>
											)}
										</td>
										<td className={styles.td}>
											<span className={styles.descText}>
												{m.experience_years != null ? `${m.experience_years} năm` : '—'}
											</span>
										</td>
										<td className={styles.td}>
											{m.load_today > 0 ? (
												<Badge tone={full ? 'amber' : 'blue'}>
													{m.load_today}
													{d.maxLoad != null ? `/${d.maxLoad}` : ''} học viên
												</Badge>
											) : (
												<span className={styles.personSub}>Chưa kèm</span>
											)}
										</td>
										<td className={`${styles.td} ${styles.tdActions}`}>
											<RowActions
												onEdit={has('lecturers:update') ? () => setEditing(m) : undefined}
												onDelete={has('lecturers:delete') ? () => setDeleting(m) : undefined}
												editLabel='Sửa khoa hướng dẫn / kinh nghiệm'
												itemName={m.full_name}
												deleteLabel='Bỏ khỏi danh sách'
											/>
										</td>
									</tr>
								);
							})
						)}
					</tbody>
				</table>
			</div>

			<Pagination
				page={d.safePage}
				totalPages={d.totalPages}
				total={d.total}
				rowsPerPage={d.pageSize}
				onPageChange={d.setPage}
				itemLabel='người'
				onRowsPerPageChange={d.handlePageSize}
			/>

			{editing && (
				<MentorFormModal
					mentor={editing === 'new' ? null : editing}
					departments={d.departments}
					onClose={() => setEditing(null)}
					onSave={(form) => d.save(form, editing === 'new' ? null : editing)}
					loading={d.loading}
				/>
			)}
			{deleting && (
				<ConfirmDeleteModal
					title='Bỏ khỏi danh sách người hướng dẫn'
					subtitle={`${deleting.full_name} · MNV ${deleting.staff_number ?? '—'}`}
					confirmLabel='Bỏ khỏi danh sách'
					onClose={() => setDeleting(null)}
					onConfirm={async () => {
						await d.remove(deleting);
						setDeleting(null);
					}}
				>
					Từ nay không chọn được người này cho vòng thực hành mới. Các vòng đã gán giữ nguyên.
				</ConfirmDeleteModal>
			)}
		</div>
	);
}
