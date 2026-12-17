import { useMemo, useState } from 'react';
import { TrashSvg } from '@/assets/icons';
import { Badge, TableEmpty } from '@/shared/components';
import { Pagination } from '@/shared/components/Table/Pagination';
import tbl from '@/shared/components/Table/Table.module.css';
import { RowAction, RowActions } from '@/shared/components/Table/TableToolbar';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { foldText } from '@/shared/utils/helper';
import styles from '../pages/Seminar.module.css';
import { fmtDate } from './detail/detailUtils';
import { PARTICIPATION_LABELS, type CmeRevokedEntry } from '../types/seminar.type';

interface Props {
	rows: CmeRevokedEntry[];
	/** Từ khóa ở ô tìm kiếm của thẻ — lọc tại chỗ (server trả nguyên mục thu hồi của năm) */
	search: string;
	canCme: boolean;
	deleting: boolean;
	onDelete: (list: CmeRevokedEntry[]) => void;
}

/** Tab "Đã thu hồi" của Sổ cấp chứng nhận: số đã thu hồi, không cấp lại; số chưa trao giấy xoá được. */
export function CmeRevokedTable({ rows, search, canCme, deleting, onDelete }: Props) {
	const filtered = useMemo(() => {
		const needle = foldText(search.trim());
		if (!needle) return rows;
		return rows.filter((r) =>
			foldText(
				[r.cme_certificate_no, r.full_name, r.organization, r.seminar_title, r.reason, r.revoked_by_name]
					.filter(Boolean)
					.join(' '),
			).includes(needle),
		);
	}, [rows, search]);
	const pg = useClientPaging(filtered);

	// Đổi từ khóa thì về trang đầu (điều chỉnh khi render, không dùng effect)
	const [lastSearch, setLastSearch] = useState(search);
	if (lastSearch !== search) {
		setLastSearch(search);
		pg.setPage(1);
	}

	const cols = canCme ? 10 : 9;
	return (
		<>
			<div className={styles.tableWrap}>
				<table className={styles.table}>
					<thead>
						<tr>
							<th>SQĐ</th>
							<th>Họ và tên</th>
							<th>Vai trò</th>
							<th>Tín chỉ</th>
							<th>Ngày cấp</th>
							<th>Thu hồi</th>
							<th>Lý do</th>
							<th>Hội nghị</th>
							<th>Giấy chứng nhận</th>
							{canCme && <th className={styles.thRight}>Thao tác</th>}
						</tr>
					</thead>
					<tbody>
						{filtered.length === 0 ? (
							<TableEmpty
								colSpan={cols}
								title={rows.length ? 'Không tìm thấy số đã thu hồi nào' : 'Chưa thu hồi số nào trong năm này'}
								desc={rows.length ? 'Thử đổi từ khóa tìm kiếm' : undefined}
							/>
						) : (
							pg.paged.map((r) => (
								<tr key={r.id}>
									<td className={styles.mono}>{r.cme_certificate_no}</td>
									<td>
										<div className={tbl.cellTitle}>{r.full_name || '—'}</div>
										{r.organization && <div className={tbl.cellSub}>{r.organization}</div>}
									</td>
									<td className={styles.cmeNowrap}>
										{(r.participation_type &&
											PARTICIPATION_LABELS[r.participation_type as keyof typeof PARTICIPATION_LABELS]) || (
											<span className={styles.muted}>—</span>
										)}
									</td>
									<td>{r.cme_credits ?? <span className={styles.muted}>—</span>}</td>
									<td className={styles.cmeNowrap}>
										{fmtDate(r.cme_issued_date) || <span className={styles.muted}>—</span>}
									</td>
									<td className={styles.cmeNowrap}>
										{fmtDate(r.revoked_at)}
										{r.revoked_by_name && <div className={tbl.cellSub}>{r.revoked_by_name}</div>}
									</td>
									<td>{r.reason || <span className={styles.muted}>—</span>}</td>
									<td className={tbl.cellSub}>{r.seminar_title || 'Hội nghị đã xóa'}</td>
									<td className={styles.cmeNowrap}>
										{r.cme_status === 'signed' ? (
											<Badge tone='green'>Đã trao</Badge>
										) : r.cme_status ? (
											<Badge tone='gray'>Chưa trao</Badge>
										) : (
											<span
												className={styles.muted}
												title='Thu hồi trước khi hệ thống ghi trạng thái ký nhận — vẫn xoá được'
											>
												Không rõ
											</span>
										)}
									</td>
									{canCme && (
										<td className={`${styles.tdRight} ${styles.cmeNowrap}`}>
											{r.deletable ? (
												<RowActions>
													<RowAction
														title='Xoá khỏi sổ (chưa trao giấy)'
														aria-label={`Xoá số ${r.cme_certificate_no} của ${r.full_name ?? ''} khỏi sổ`}
														danger
														disabled={deleting}
														onClick={() => onDelete([r])}
													>
														<TrashSvg />
													</RowAction>
												</RowActions>
											) : (
												<span
													className={styles.muted}
													title='Đã trao giấy chứng nhận (đã ký nhận) — chỉ thu hồi, không xoá'
												>
													Chỉ thu hồi
												</span>
											)}
										</td>
									)}
								</tr>
							))
						)}
					</tbody>
				</table>
			</div>
			<Pagination
				{...pg.pagination}
				itemLabel='số'
			/>
		</>
	);
}
