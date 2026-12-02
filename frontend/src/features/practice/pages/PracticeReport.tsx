import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChevLSvg, DownloadSvg } from '@/assets/icons';
import AdminLayout from '@/layouts/AdminLayout';
import { InlineLoading } from '@/shared/components';
import { ToolButton } from '@/shared/components/Table/TableTools';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN, toIsoDate } from '@/shared/utils/formatDate';
import { saveBlob } from '@/shared/utils/saveBlob';
import { exportPracticeReport, getPracticeReport } from '../api/practiceApi';
import type { PracticeReport as Report } from '../types/practice.type';
import { programShortName } from '../utils/programText';
import s from './PracticeReport.module.css';

/** Năm báo cáo đang chạy: từ tháng 10 tính sang năm sau (01/10/2026 → năm báo cáo 2027). */
const currentYear = () => {
	const [y, m] = toIsoDate(new Date()).split('-').map(Number);
	return m >= 10 ? y + 1 : y;
};

type SortKey = 'name' | 'practicing' | 'started' | 'completed' | 'dropped';
const COLS: { key: Exclude<SortKey, 'name'>; label: string }[] = [
	{ key: 'practicing', label: 'Thực hành trong kỳ' },
	{ key: 'started', label: 'Bắt đầu trong kỳ' },
	{ key: 'completed', label: 'Hoàn thành trong kỳ' },
	{ key: 'dropped', label: 'Nghỉ học trong kỳ' },
];

/**
 * Báo cáo năm thực hành GPHN theo chương trình — năm báo cáo 01/10 năm trước → 30/09 (như 2 cột
 * cuối sổ Excel cũ). Xuất Excel 2 sheet (Tổng hợp, Danh sách) để gửi Sở Y tế.
 */
export default function PracticeReport() {
	const navigate = useNavigate();
	const thisYear = currentYear();
	const years = [thisYear, thisYear - 1, thisYear - 2, thisYear - 3];
	const [year, setYear] = useState(thisYear);
	const [data, setData] = useState<Report | null>(null);
	const [error, setError] = useState('');
	const [sort, setSort] = useState<SortKey>('practicing');
	const [exporting, setExporting] = useState(false);

	useEffect(() => {
		let cancelled = false;
		getPracticeReport(year)
			.then((r) => {
				if (cancelled) return;
				setData(r);
				setError('');
			})
			.catch((e: Error) => !cancelled && setError(e.message || 'Không tải được báo cáo'));
		return () => {
			cancelled = true;
		};
	}, [year]);

	const report = data?.year === year ? data : null;
	const rows = useMemo(() => {
		const list = (report?.programs ?? []).filter((p) => p.practicing || p.started || p.completed || p.dropped);
		return list.sort((a, b) =>
			sort === 'name' ? (a.code || a.name).localeCompare(b.code || b.name, 'vi') : b[sort] - a[sort],
		);
	}, [report, sort]);
	const max = Math.max(1, ...rows.map((r) => (sort === 'name' ? r.practicing : r[sort])));
	const barKey: Exclude<SortKey, 'name'> = sort === 'name' ? 'practicing' : sort;

	const doExport = async () => {
		setExporting(true);
		try {
			saveBlob(await exportPracticeReport(year), `bao-cao-thuc-hanh-gphn_${year}.xlsx`);
		} catch (e) {
			showToast('error', (e as Error).message || 'Không xuất được báo cáo');
		} finally {
			setExporting(false);
		}
	};

	return (
		<AdminLayout
			pageTitle='Báo cáo năm thực hành GPHN'
			pageSubtitle='Số người thực hành, bắt đầu, hoàn thành theo chương trình trong năm báo cáo (01/10 – 30/09)'
			breadcrumbs={[{ label: 'Đào tạo' }]}
			headerActions={
				<>
					<ToolButton
						label='Về Thực hành GPHN'
						icon={<ChevLSvg />}
						onClick={() => navigate('/admin/gphn')}
					/>
					<ToolButton
						label='Xuất Excel'
						hint='2 sheet: Tổng hợp theo chương trình và Danh sách người thực hành'
						icon={<DownloadSvg />}
						disabled={exporting || !report}
						onClick={() => void doExport()}
					/>
				</>
			}
		>
			<div className={s.bar}>
				<label className={s.yearLabel}>
					Năm báo cáo
					<select
						className={s.year}
						value={year}
						onChange={(e) => setYear(Number(e.target.value))}
					>
						{years.map((y) => (
							<option
								key={y}
								value={y}
							>
								{y} (01/10/{y - 1} – 30/09/{y})
							</option>
						))}
					</select>
				</label>
				{report && (
					<span className={s.period}>
						Từ {formatDateVN(report.from)} đến {formatDateVN(report.to)}
					</span>
				)}
			</div>

			{error && <div className={s.error}>{error}</div>}
			{!report ? (
				!error && <InlineLoading />
			) : (
				<>
					<div className={s.kpis}>
						{COLS.map((c) => (
							<div
								key={c.key}
								className={s.kpi}
							>
								<b>{report.total[c.key]}</b>
								<span>{c.label}</span>
							</div>
						))}
					</div>

					<div className={s.card}>
						<table className={s.table}>
							<thead>
								<tr>
									<th>
										<button
											type='button'
											className={`${s.sortBtn} ${sort === 'name' ? s.sorted : ''}`}
											onClick={() => setSort('name')}
										>
											Chương trình
										</button>
									</th>
									{COLS.map((c) => (
										<th
											key={c.key}
											className={s.num}
											aria-sort={sort === c.key ? 'descending' : undefined}
										>
											<button
												type='button'
												className={`${s.sortBtn} ${sort === c.key ? s.sorted : ''}`}
												onClick={() => setSort(c.key)}
											>
												{c.label}
											</button>
										</th>
									))}
								</tr>
							</thead>
							<tbody>
								{rows.length === 0 ? (
									<tr>
										<td
											colSpan={5}
											className={s.empty}
										>
											Năm báo cáo này chưa có người thực hành.
										</td>
									</tr>
								) : (
									rows.map((p) => (
										<tr key={p.id}>
											<td>
												<div className={s.pname}>{programShortName(p.name)}</div>
												<div className={s.pcode}>{p.code}</div>
												<div
													className={s.track}
													aria-hidden='true'
												>
													<span style={{ width: `${(p[barKey] / max) * 100}%` }} />
												</div>
											</td>
											{COLS.map((c) => (
												<td
													key={c.key}
													className={`${s.num} ${sort === c.key ? s.numOn : ''}`}
												>
													{p[c.key] || <span className={s.zero}>0</span>}
												</td>
											))}
										</tr>
									))
								)}
							</tbody>
							{rows.length > 0 && (
								<tfoot>
									<tr>
										<td>Tổng cộng</td>
										{COLS.map((c) => (
											<td
												key={c.key}
												className={s.num}
											>
												{report.total[c.key]}
											</td>
										))}
									</tr>
								</tfoot>
							)}
						</table>
					</div>
					<p className={s.note}>
						Thực hành trong kỳ: có ngày thực hành nằm trong năm báo cáo. Hoàn thành / nghỉ học tính theo ngày ghi nhận
						tiến độ của hồ sơ. Chỉ tính hồ sơ đã duyệt.
					</p>
				</>
			)}
		</AdminLayout>
	);
}
