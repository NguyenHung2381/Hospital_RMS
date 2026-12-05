import { useCallback, useEffect, useState } from 'react';
import { DownloadSvg } from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { Badge, Pagination, TableEmpty } from '@/shared/components';
import { SearchInput } from '@/shared/components/Table/TableToolbar';
import { ToolButton } from '@/shared/components/Table/TableTools';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { useDebouncedValue } from '@/shared/hooks/useDebouncedValue';
import { notify } from '@/shared/utils/feedback';
import { saveBlob } from '@/shared/utils/saveBlob';
import { formatDateVN } from '../../../shared/utils/formatDate';
import tbl from '@/shared/components/Table/Table.module.css';
import {
	exportCertificateRegister,
	getCertificateRegister,
	type CertificateRegisterFilter,
	type CertificateRegisterRow,
} from '../api/cmeCertificateApi';
import styles from './Seminar.module.css';

/**
 * Sổ theo dõi cấp giấy chứng nhận toàn viện (TT 32/2023 Điều 9 khoản 4): giấy khóa đào tạo,
 * số CME hội nghị / tập huấn và giấy ghi nhận độc lập — kể cả giấy đã thu hồi.
 */

const THIS_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 8 }, (_, i) => THIS_YEAR - i);

export default function CmeCertificateRegister() {
	const [year, setYear] = useState<number | ''>(THIS_YEAR);
	const [source, setSource] = useState<CertificateRegisterFilter['source']>('');
	const [status, setStatus] = useState<CertificateRegisterFilter['status']>('');
	const [search, setSearch] = useState('');
	const q = useDebouncedValue(search, 300);
	const [rows, setRows] = useState<CertificateRegisterRow[] | null>(null);
	const [error, setError] = useState('');
	const [exporting, setExporting] = useState(false);

	const filter: CertificateRegisterFilter = { year, source, status, search: q };
	const load = useCallback(
		() =>
			getCertificateRegister({ year, source, status, search: q })
				.then((r) => {
					setRows(r);
					setError('');
				})
				.catch((err) => setError(err instanceof Error ? err.message : 'Không tải được sổ')),
		[year, source, status, q],
	);
	useEffect(() => {
		load();
	}, [load]);
	useRealtimeUpdate(['certificate', 'seminar', 'cme_record'], load);

	const paging = useClientPaging(rows ?? [], 50);

	const exportXlsx = async () => {
		setExporting(true);
		try {
			saveBlob(await exportCertificateRegister(filter), `so-cap-giay-chung-nhan${year ? `-${year}` : ''}.xlsx`);
		} catch (err) {
			notify.error(err instanceof Error ? err.message : 'Xuất Excel thất bại');
		} finally {
			setExporting(false);
		}
	};

	const revoked = rows?.filter((r) => r.status === 'revoked').length ?? 0;

	return (
		<AdminLayout
			pageTitle='Sổ giấy chứng nhận toàn viện'
			pageSubtitle='Giấy chứng nhận cập nhật kiến thức y khoa liên tục do bệnh viện cấp: khóa đào tạo, hội nghị / tập huấn, ghi nhận độc lập'
		>
			<div className={tbl.tableCard}>
				<div className={tbl.tableHeader}>
					<div className={tbl.tableHeaderLeft}>
						<span className={tbl.tableTitle}>
							{rows ? `${rows.length} giấy${revoked ? ` · ${revoked} đã thu hồi` : ''}` : 'Sổ cấp giấy'}
						</span>
					</div>
					<div className={tbl.tableControls}>
						<SearchInput
							value={search}
							onChange={setSearch}
							placeholder='Tìm họ tên, số giấy, hoạt động'
						/>
						<select
							aria-label='Năm cấp'
							value={year}
							onChange={(e) => setYear(e.target.value ? Number(e.target.value) : '')}
						>
							<option value=''>Mọi năm</option>
							{YEARS.map((y) => (
								<option
									key={y}
									value={y}
								>
									Năm {y}
								</option>
							))}
						</select>
						<select
							aria-label='Nguồn'
							value={source}
							onChange={(e) => setSource(e.target.value as CertificateRegisterFilter['source'])}
						>
							<option value=''>Mọi nguồn</option>
							<option value='course'>Khóa đào tạo</option>
							<option value='seminar'>Hội nghị / tập huấn</option>
							<option value='manual'>Ghi nhận độc lập</option>
						</select>
						<select
							aria-label='Trạng thái'
							value={status}
							onChange={(e) => setStatus(e.target.value as CertificateRegisterFilter['status'])}
						>
							<option value=''>Mọi trạng thái</option>
							<option value='active'>Còn hiệu lực</option>
							<option value='revoked'>Đã thu hồi</option>
						</select>
						<ToolButton
							label='Xuất Excel'
							icon={<DownloadSvg />}
							loading={exporting}
							onClick={exportXlsx}
						/>
					</div>
				</div>
				<div className={tbl.tableWrap}>
					<table className={tbl.table}>
						<thead>
							<tr>
								<th>Số giấy</th>
								<th>Ngày cấp</th>
								<th>Họ và tên</th>
								<th>Hoạt động</th>
								<th>Giờ tín chỉ</th>
								<th>Trạng thái</th>
							</tr>
						</thead>
						<tbody>
							{error ? (
								<TableEmpty
									colSpan={6}
									title={error}
								/>
							) : !rows ? (
								<TableEmpty
									colSpan={6}
									title='Đang tải...'
								/>
							) : rows.length === 0 ? (
								<TableEmpty
									colSpan={6}
									title='Không có giấy nào khớp bộ lọc'
								/>
							) : (
								paging.paged.map((r) => (
									<tr key={`${r.source}-${r.ref_id}-${r.status}`}>
										<td className={styles.mono}>{r.cert_no}</td>
										<td>{formatDateVN(r.issue_date)}</td>
										<td>
											<div className={tbl.cellTitle}>{r.full_name}</div>
											<div className={tbl.cellSub}>
												{[r.dob ? formatDateVN(r.dob) : '', r.organization].filter(Boolean).join(' · ')}
											</div>
										</td>
										<td>
											<div>{r.activity}</div>
											<div className={tbl.cellSub}>{r.source_label}</div>
										</td>
										<td>{r.credits ?? '—'}</td>
										<td>
											{r.status === 'revoked' ? (
												<span title={r.revoke_reason ?? undefined}>
													<Badge tone='red'>Đã thu hồi</Badge>
													{r.revoked_at && <div className={tbl.cellSub}>{formatDateVN(r.revoked_at)}</div>}
												</span>
											) : (
												<Badge tone='green'>Còn hiệu lực</Badge>
											)}
										</td>
									</tr>
								))
							)}
						</tbody>
					</table>
				</div>
				{rows && rows.length > 0 && <Pagination {...paging.pagination} itemLabel="giấy" />}
			</div>
		</AdminLayout>
	);
}
