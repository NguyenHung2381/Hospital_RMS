import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarSvg, DownloadSvg, RefreshSvg } from '@/assets/icons';
import { Button, DatePicker, EmptyState, ErrorState, TableEmpty } from '@/shared/components';
import { SkeletonTable } from '@/shared/components/Loading';
import { Pagination } from '@/shared/components/Table/Pagination';
import tbl from '@/shared/components/Table/Table.module.css';
import { SearchInput } from '@/shared/components/Table/TableToolbar';
import { ToolButton } from '@/shared/components/Table/TableTools';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN } from '@/shared/utils/formatDate';
import { foldText } from '@/shared/utils/helper';
import { saveBlob } from '@/shared/utils/saveBlob';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import {
	exportCourseTimesheet,
	getCourseTimesheet,
	type CourseTimesheet,
	type CourseTimesheetItem,
	type TimesheetCode,
	type TimesheetTotals,
} from '../api/courseApi';
import styles from './TimesheetTab.module.css';

type View = 'session' | 'shift';

const MARK: Record<TimesheetCode, string> = {
	present: 'C',
	late: 'M',
	absent: 'V',
	excused: 'P',
	unmarked: '?',
	duty: 'T',
	upcoming: '',
};
const LABEL: Record<TimesheetCode, string> = {
	present: 'Có mặt',
	late: 'Đi muộn',
	absent: 'Vắng',
	excused: 'Vắng có phép',
	unmarked: 'Chưa điểm danh',
	duty: 'Ca trực',
	upcoming: 'Chưa tới',
};
const LEGEND: Record<View, TimesheetCode[]> = {
	session: ['present', 'late', 'absent', 'excused', 'unmarked'],
	shift: ['present', 'late', 'absent', 'excused', 'duty'],
};
const TOTAL_COLS: Record<View, { key: keyof TimesheetTotals; label: string }[]> = {
	session: [
		{ key: 'present', label: 'Có mặt' },
		{ key: 'late', label: 'Muộn' },
		{ key: 'absent', label: 'Vắng' },
		{ key: 'excused', label: 'Có phép' },
		{ key: 'unmarked', label: 'Chưa ĐD' },
	],
	shift: [
		{ key: 'present', label: 'Có mặt' },
		{ key: 'late', label: 'Muộn' },
		{ key: 'absent', label: 'Vắng' },
		{ key: 'excused', label: 'Có phép' },
		{ key: 'duty', label: 'Ca trực' },
	],
};

const WD = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const weekdayOf = (iso: string) => new Date(`${iso}T00:00:00`).getDay();
const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

function Mark({ code, title }: { code: TimesheetCode | null | undefined; title: string }) {
	if (!code || code === 'upcoming') return null;
	return (
		<span
			className={`${styles.mark} ${styles[code]}`}
			title={title}
			aria-label={title}
		>
			{MARK[code]}
		</span>
	);
}

// Giờ vào / ra dưới mã ô (như Bảng công) — thiếu giờ ra thì --:--
function Times({ checkIn, checkOut }: { checkIn: string | null | undefined; checkOut: string | null | undefined }) {
	if (!checkIn && !checkOut) return null;
	return (
		<span
			className={styles.times}
			aria-hidden='true'
		>
			<span>{checkIn ?? '--:--'}</span>
			<span>{checkOut ?? '--:--'}</span>
		</span>
	);
}

// Tab "Chấm công": học viên của khóa (theo chương trình đang chọn) × buổi học hoặc ngày,
// kèm cột tổng. Khóa chấm cả theo buổi lẫn theo ca thì chuyển qua lại bằng nút trên đầu bảng.
export function TimesheetTab({ courseId, programId }: { courseId: string; programId?: string }) {
	const [data, setData] = useState<CourseTimesheet | null>(null);
	const [error, setError] = useState('');
	// Khoảng ngày người dùng chọn; trống = mặc định của máy chủ
	const [range, setRange] = useState<{ from?: string; to?: string }>({});
	const [view, setView] = useState<View | null>(null);
	const [search, setSearch] = useState('');
	const [exporting, setExporting] = useState(false);
	// Khóa của lần tải đã xong — khác khóa hiện tại = đang tải lại theo bộ lọc mới
	const [loadedKey, setLoadedKey] = useState('');
	const key = `${programId ?? ''}|${range.from ?? ''}|${range.to ?? ''}`;
	const loading = loadedKey !== key;

	// Đổi bộ lọc nhanh: chỉ nhận kết quả của lần tải mới nhất (lần cũ về sau không ghi đè)
	const seq = useRef(0);
	const load = useCallback(() => {
		const mine = ++seq.current;
		getCourseTimesheet(courseId, { program_id: programId, from: range.from, to: range.to })
			.then((d) => {
				if (mine !== seq.current) return;
				setData(d);
				setError('');
			})
			.catch((e) => mine === seq.current && setError(e instanceof Error ? e.message : 'Không tải được bảng chấm công'))
			.finally(() => mine === seq.current && setLoadedKey(key));
	}, [courseId, programId, range.from, range.to, key]);
	useEffect(load, [load]);
	useRealtimeUpdate('attendance', load);
	useRealtimeUpdate('staff_attendance', load);

	const views: View[] = data ? [...(data.sessions ? ['session' as const] : []), ...(data.days ? ['shift' as const] : [])] : [];
	const current: View | null = view && views.includes(view) ? view : (views[0] ?? null);

	const rows = useMemo(() => {
		const q = foldText(search.trim());
		return (data?.items ?? []).filter(
			(x) =>
				(current !== 'shift' || x.in_shift_view) &&
				(!q || foldText(`${x.full_name} ${x.trainee_id} ${x.program_name ?? ''}`).includes(q)),
		);
	}, [data, search, current]);
	const pg = useClientPaging(rows, 50);

	const exportExcel = async () => {
		if (!data) return;
		setExporting(true);
		try {
			const blob = await exportCourseTimesheet(courseId, { program_id: programId, from: data.from, to: data.to });
			saveBlob(blob, `bang-cham-cong-${courseId}-${data.from}-den-${data.to}.xlsx`);
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Xuất Excel thất bại');
		} finally {
			setExporting(false);
		}
	};

	if (error && !data)
		return (
			<ErrorState
				title='Không tải được bảng chấm công'
				desc={error}
				onRetry={load}
			/>
		);
	if (data && !views.length)
		return (
			<EmptyState
				icon={<CalendarSvg />}
				title='Khóa học không chấm công'
				desc='Kiểu chấm công của khóa đang là "Không chấm công" — đổi ở thông tin khóa học hoặc loại hình đào tạo.'
			/>
		);

	// Chưa chọn ngày ⇒ khoảng mặc định máy chủ trả về
	const shownFrom = range.from ?? data?.from;
	const shownTo = range.to ?? data?.to;
	const internalCount = new Set(data?.items.filter((x) => x.internal).map((x) => x.trainee_id)).size;
	const columns =
		current === 'session'
			? (data?.sessions ?? []).map((s) => ({
					key: s.id,
					head: dm(s.date),
					sub: s.start_time ?? WD[weekdayOf(s.date)],
					weekend: false,
					today: s.date === data?.today,
					title: `${formatDateVN(s.date)}${s.start_time ? ` ${s.start_time}${s.end_time ? `–${s.end_time}` : ''}` : ''}${s.title ? ` · ${s.title}` : ''}`,
				}))
			: (data?.days ?? []).map((d) => ({
					key: d,
					head: dm(d),
					sub: WD[weekdayOf(d)],
					weekend: [0, 6].includes(weekdayOf(d)),
					today: d === data?.today,
					title: formatDateVN(d),
				}));
	const totals = current ? TOTAL_COLS[current] : [];
	const colCount = 2 + columns.length + totals.length;

	const cellOf = (x: CourseTimesheetItem, key: string, colTitle: string) => {
		if (current === 'session') {
			const code = x.sessions[key];
			const tm = x.session_times?.[key];
			const detail = tm
				? ` — vào ${tm.check_in ?? '—'}, ra ${tm.check_out ?? 'chưa chấm'}${tm.late_min ? ` (muộn ${tm.late_min} phút)` : ''}`
				: '';
			return (
				<>
					<Mark
						code={code}
						title={`${colTitle}: ${code ? LABEL[code] : ''}${detail}`}
					/>
					<Times
						checkIn={tm?.check_in}
						checkOut={tm?.check_out}
					/>
				</>
			);
		}
		const cell = x.days[key];
		if (!cell) return null;
		const detail = cell.shifts
			.map((s) => {
				const name = s.name ?? 'Ca';
				if (s.status === 'absent' || s.status === 'excused') return `${name}: ${LABEL[s.status]}`;
				if (s.status === 'upcoming') return `${name}: chưa tới`;
				const late = s.late_min ? ` (muộn ${s.late_min} phút)` : '';
				return `${name}: vào ${s.check_in ?? '—'}${s.check_out ? `, ra ${s.check_out}` : ''}${late}`;
			})
			.join('; ');
		const ins = cell.shifts.map((s) => s.check_in).filter((t): t is string => !!t).sort();
		const outs = cell.shifts.map((s) => s.check_out).filter((t): t is string => !!t).sort();
		return (
			<>
				<Mark
					code={cell.code}
					title={`${colTitle} — ${detail}`}
				/>
				<Times
					checkIn={ins[0]}
					checkOut={outs[outs.length - 1]}
				/>
			</>
		);
	};

	return (
		<div className={tbl.tableCard}>
			<div className={tbl.tableHeader}>
				<div className={tbl.tableHeaderLeft}>
					<span className={tbl.tableTitle}>Bảng chấm công</span>
					<span className={tbl.tableCount}>{data ? `${rows.length} học viên` : '…'}</span>
				</div>
				<div className={tbl.tableControls}>
					{views.length > 1 && (
						<div
							className={styles.segment}
							role='group'
							aria-label='Chấm công theo'
						>
							{views.map((v) => (
								<button
									key={v}
									type='button'
									aria-pressed={current === v}
									className={current === v ? styles.segmentActive : styles.segmentBtn}
									onClick={() => {
										setView(v);
										pg.setPage(1);
									}}
								>
									{v === 'session' ? 'Theo buổi học' : 'Theo ca'}
								</button>
							))}
						</div>
					)}
					<div
						className={styles.dateRange}
						role='group'
						aria-label='Khoảng ngày'
					>
						<DatePicker
							value={shownFrom}
							max={shownTo}
							onChange={(v) => setRange({ from: v || shownTo, to: shownTo })}
							placeholder='Từ ngày'
							aria-label='Từ ngày'
							className={styles.dateFilter}
						/>
						<span
							className={styles.dateRangeSep}
							aria-hidden='true'
						>
							đến
						</span>
						<DatePicker
							value={shownTo}
							min={shownFrom}
							onChange={(v) => setRange({ from: shownFrom, to: v || shownFrom })}
							placeholder='Đến ngày'
							aria-label='Đến ngày'
							className={styles.dateFilter}
						/>
					</div>
					<SearchInput
						aria-label='Tìm học viên'
						placeholder='Tìm họ tên, mã học viên...'
						value={search}
						onChange={(v) => {
							setSearch(v);
							pg.setPage(1);
						}}
					/>
					<ToolButton
						label='Xuất Excel'
						hint='Bảng chấm công theo buổi học / theo ca, kèm cột tổng'
						icon={<DownloadSvg />}
						loading={exporting}
						disabled={!data || loading || !!error}
						onClick={() => void exportExcel()}
					/>
					<Button
						size='sm'
						variant='secondary'
						icon={<RefreshSvg />}
						onClick={load}
					>
						Tải lại
					</Button>
				</div>
			</div>
			{error && <p className={styles.note}>{error}</p>}
			{current && (
				<div className={styles.legend}>
					{LEGEND[current].map((c) => (
						<span
							key={c}
							className={styles.legendItem}
						>
							<span className={`${styles.mark} ${styles[c]}`}>{MARK[c]}</span>
							{LABEL[c]}
						</span>
					))}
					{data && (
						<span>
							Từ {formatDateVN(data.from)} đến {formatDateVN(data.to)} · tối đa {data.max_days} ngày mỗi lần
						</span>
					)}
				</div>
			)}
			{current === 'shift' && internalCount > 0 && (
				<p className={styles.note}>
					{internalCount} học viên nội viện không chấm công theo ca nên không có trong bảng này.
				</p>
			)}
			<div className={tbl.tableWrap}>
				<table className={styles.grid}>
					<thead>
						<tr>
							<th className={styles.stickIdx}>STT</th>
							<th className={styles.stickName}>Học viên</th>
							{columns.map((c) => (
								<th
									key={c.key}
									className={`${styles.colHead} ${c.weekend ? styles.weekend : ''} ${c.today ? styles.today : ''}`}
									title={c.title}
								>
									{c.head}
									<small>{c.sub}</small>
								</th>
							))}
							{totals.map((t, i) => (
								<th
									key={t.key}
									className={`${styles.total} ${i === 0 ? styles.totalFirst : ''}`}
								>
									{t.label}
								</th>
							))}
						</tr>
					</thead>
					<tbody>
						{!data ? (
							<SkeletonTable
								rows={5}
								cols={8}
							/>
						) : rows.length === 0 ? (
							<TableEmpty
								colSpan={colCount}
								title={search.trim() ? 'Không tìm thấy học viên phù hợp' : 'Chưa có học viên được duyệt'}
							/>
						) : (
							pg.paged.map((x, idx) => {
								const t = current === 'session' ? x.session_totals : x.shift_totals;
								return (
									<tr key={x.enrollment_id}>
										<td className={styles.stickIdx}>{pg.offset + idx + 1}</td>
										<td className={styles.stickName}>
											<div className={styles.name}>{x.full_name}</div>
											<div className={styles.sub}>
												{x.trainee_id}
												{!programId && x.program_name ? ` · ${x.program_name}` : ''}
											</div>
										</td>
										{columns.map((c) => (
											<td
												key={c.key}
												className={`${styles.cell} ${c.weekend ? styles.weekend : ''}`}
											>
												{cellOf(x, c.key, c.title)}
											</td>
										))}
										{totals.map((col, i) => (
											<td
												key={col.key}
												className={`${styles.total} ${i === 0 ? styles.totalFirst : ''} ${t[col.key] ? '' : styles.zero}`}
											>
												{t[col.key]}
											</td>
										))}
									</tr>
								);
							})
						)}
					</tbody>
				</table>
			</div>
			{data && current === 'session' && !columns.length && (
				<p className={styles.note}>Chưa có buổi học nào trong khoảng ngày này.</p>
			)}
			<Pagination
				{...pg.pagination}
				itemLabel='học viên'
			/>
		</div>
	);
}
