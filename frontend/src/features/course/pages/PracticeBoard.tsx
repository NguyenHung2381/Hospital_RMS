import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRSvg, ChevLSvg, ChevRSvg, DeptSvg, UserCheckSvg } from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { DatePicker, InlineLoading, SearchInput } from '@/shared/components';
import { formatDateVN, toIsoDate } from '../../../shared/utils/formatDate';
import { getPracticeBoard } from '../api/courseApi';
import type {
	PracticeBoard as Board,
	PracticeBoardMentor,
	PracticeBoardRow,
	PracticeBoardTransfer,
} from '../types/course.type';
import styles from './Courses.module.css';
import local from './PracticeBoard.module.css';

type Tab = 'department' | 'mentor' | 'transfer';

/** Số ngày xem trước cho "Sắp chuyển khoa". */
const TRANSFER_WINDOWS = [7, 14, 30] as const;

/** Mục "Tất cả" ở cột trái; key '' đã dùng cho "chưa chọn khoa" / "chưa phân công". */
const ALL = '__all__';

const todayKey = () => toIsoDate(new Date());
const shiftDay = (day: string, delta: number) => {
	const d = new Date(`${day}T00:00:00`);
	d.setDate(d.getDate() + delta);
	return toIsoDate(d);
};
const span = (r: PracticeBoardRow) => `${formatDateVN(r.start_date)} – ${formatDateVN(r.end_date)}`;
const deptOf = (r: PracticeBoardRow) => r.current_department_name || r.department_name || '';
const noMentor = (r: { mentor_name: string | null }) => !r.mentor_name;
const toDept = (t: PracticeBoardTransfer) => t.current_department_name || t.department_name || '';
/** Số ngày từ ngày đang xem tới ngày chuyển (cả 2 'YYYY-MM-DD…'). */
const dayGap = (from: string, to: string) =>
	Math.round((Date.parse(to.slice(0, 10)) - Date.parse(from.slice(0, 10))) / 86_400_000);

// Từ khóa khớp tên học viên, mã thực hành, NHD, khoa, chương trình, khóa
const matches = (r: PracticeBoardRow, q: string) =>
	!q ||
	[r.trainee_name, r.practice_code, r.mentor_name, deptOf(r), r.program_code, r.course_name]
		.filter(Boolean)
		.some((v) => String(v).toLowerCase().includes(q));
const matchesTransfer = (t: PracticeBoardTransfer, q: string) =>
	!q ||
	[t.trainee_name, t.practice_code, t.mentor_name, toDept(t), t.from_department_name, t.program_code, t.course_name]
		.filter(Boolean)
		.some((v) => String(v).toLowerCase().includes(q));

type RailItem = {
	key: string;
	name: string;
	rows: PracticeBoardRow[];
	/** Số dòng hiện trong cột trái (đã tính bộ lọc). */
	count: number;
	unassigned: number;
	mentor?: PracticeBoardMentor;
	/** Tab "Sắp chuyển khoa": học viên sắp đến khoa này. */
	transfers?: PracticeBoardTransfer[];
};

/** Thực hành GPHN vào 1 ngày: ai đang ở khoa nào, mỗi người hướng dẫn đang kèm mấy học viên. */
export default function PracticeBoard() {
	const [date, setDate] = useState(todayKey);
	const [tab, setTab] = useState<Tab>('department');
	const [selected, setSelected] = useState<Record<Tab, string>>({ department: ALL, mentor: ALL, transfer: ALL });
	const [transferDays, setTransferDays] = useState<number>(TRANSFER_WINDOWS[0]);
	const [onlyUnassigned, setOnlyUnassigned] = useState(false);
	const [search, setSearch] = useState('');
	const [board, setBoard] = useState<Board | null>(null);
	const [error, setError] = useState('');
	const [refreshKey, setRefreshKey] = useState(0);
	const panelRef = useRef<HTMLDivElement>(null);

	const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
	useRealtimeUpdate(['course_enrollment', 'course'], refresh);

	useEffect(() => {
		let cancelled = false;
		getPracticeBoard(date, transferDays)
			.then((res) => {
				if (cancelled) return;
				setBoard(res);
				setError('');
			})
			.catch((e: Error) => {
				if (!cancelled) setError(e.message || 'Không thể tải dữ liệu thực hành');
			});
		return () => {
			cancelled = true;
		};
	}, [date, transferDays, refreshKey]);

	const loading = !error && (board?.date !== date || board?.transfer_days !== transferDays);
	const q = search.trim().toLowerCase();
	const unassignedOnly = tab === 'department' && onlyUnassigned;

	// Cột trái: mỗi khoa / mỗi NHD kèm các dòng khớp từ khóa
	const items = useMemo<RailItem[]>(() => {
		if (tab === 'transfer') {
			// Gom theo khoa nhận (khoa sắp đến) — khoa biết ai sắp về mình
			const groups = new Map<string, RailItem>();
			for (const t of board?.transfers ?? []) {
				if (!matchesTransfer(t, q)) continue;
				const key = t.department_id || (toDept(t) ? `name:${toDept(t)}` : '');
				if (!groups.has(key))
					groups.set(key, { key, name: toDept(t) || 'Chưa chọn khoa', rows: [], count: 0, unassigned: 0, transfers: [] });
				const g = groups.get(key)!;
				g.transfers!.push(t);
				g.count += 1;
				if (noMentor(t)) g.unassigned += 1;
			}
			return [...groups.values()].sort(
				(a, b) => Number(a.key === '') - Number(b.key === '') || a.name.localeCompare(b.name, 'vi'),
			);
		}
		if (tab === 'department') {
			return (board?.departments ?? [])
				.map((d) => {
					const rows = d.rows.filter((r) => matches(r, q));
					const unassigned = rows.filter(noMentor).length;
					return {
						key: d.key,
						name: d.name,
						rows: onlyUnassigned ? rows.filter(noMentor) : rows,
						count: onlyUnassigned ? unassigned : rows.length,
						unassigned,
					};
				})
				.filter((d) => d.count);
		}
		// Số học viên của NHD giữ nguyên theo server (tải thật), ô tìm chỉ lọc dòng hiển thị
		return (board?.mentors ?? [])
			.map((m) => {
				const rows = m.rows.filter((r) => matches(r, q));
				return { key: m.key, name: m.name, rows, count: rows.length, unassigned: 0, mentor: m };
			})
			.filter((m) => m.count);
	}, [board, q, tab, onlyUnassigned]);

	// Mục đang chọn biến mất khi lọc → quay về "Tất cả"
	const active = items.find((i) => i.key === selected[tab]) ?? null;
	const rows = active ? active.rows : items.flatMap((i) => i.rows);
	// Sắp chuyển khoa: theo ngày chuyển, rồi tên
	const transfers = [...(active ? (active.transfers ?? []) : items.flatMap((i) => i.transfers ?? []))].sort(
		(a, b) => a.start_date.localeCompare(b.start_date) || a.trainee_name.localeCompare(b.trainee_name, 'vi'),
	);
	const transferCount = new Set((board?.transfers ?? []).map((t) => t.enrollment_id)).size;
	const allUnassigned = useMemo(
		() => (tab === 'department' ? items.reduce((n, i) => n + i.unassigned, 0) : 0),
		[items, tab],
	);
	const showDept = tab === 'mentor' || !active;
	const showMentor = tab === 'department' ? !unassignedOnly : !active;

	const select = (key: string) => {
		setSelected((s) => ({ ...s, [tab]: key }));
		// Đang cuộn sâu trong bảng dài → đưa đầu bảng về tầm nhìn
		const el = panelRef.current;
		if (el && el.getBoundingClientRect().top < 0) el.scrollIntoView({ block: 'start' });
	};
	const showUnassigned = () => {
		setTab('department');
		setSelected((s) => ({ ...s, department: ALL }));
		setOnlyUnassigned(true);
	};

	const isToday = date === todayKey();
	const max = board?.max_mentor_load ?? 0;
	const s = board?.summary;
	const allLabel = tab === 'mentor' ? 'Tất cả người hướng dẫn' : 'Tất cả khoa';
	const isTransfer = tab === 'transfer';
	const mentor = active?.mentor;

	const loadPill = (m: PracticeBoardMentor) =>
		m.key ? (
			<span
				className={`${local.load}${m.over_limit ? ` ${local.loadOver}` : ''}`}
				title={m.over_limit ? `Vượt ngưỡng ${max} học viên` : `Đang kèm ${m.trainee_count} / tối đa ${max}`}
			>
				{m.trainee_count}/{max}
			</span>
		) : (
			<span className={local.railCount}>{m.trainee_count}</span>
		);

	return (
		<AdminLayout
			pageTitle='Thực hành theo ngày'
			pageSubtitle='Học viên đang thực hành ở khoa nào, mỗi người hướng dẫn đang kèm bao nhiêu học viên'
			breadcrumbs={[{ label: 'Đào tạo' }]}
		>
			<div className={local.toolbar}>
				<div className={local.dateNav}>
					<button type='button'
						className={local.navBtn}
						title='Ngày trước'
						aria-label='Ngày trước'
						onClick={() => setDate((d) => shiftDay(d, -1))}
					>
						<ChevLSvg />
					</button>
					<DatePicker
						aria-label='Chọn ngày xem thực hành'
						className={local.dateField}
						value={date}
						onChange={(v) => v && setDate(v)}
					/>
					<button type='button'
						className={local.navBtn}
						title='Ngày sau'
						aria-label='Ngày sau'
						onClick={() => setDate((d) => shiftDay(d, 1))}
					>
						<ChevRSvg />
					</button>
					<button type='button'
						className={local.navBtn}
						disabled={isToday}
						onClick={() => setDate(todayKey())}
					>
						Hôm nay
					</button>
				</div>
				<div className={`${styles.segment} ${local.tabs}`} role='tablist' aria-label='Cách xem thực hành theo ngày'>
					<button type='button'
						role='tab'
						aria-selected={tab === 'department'}
						className={`${styles.segBtn}${tab === 'department' ? ` ${styles.segBtnActive}` : ''}`}
						onClick={() => setTab('department')}
					>
						<DeptSvg /> Theo khoa
					</button>
					<button type='button'
						role='tab'
						aria-selected={tab === 'mentor'}
						className={`${styles.segBtn}${tab === 'mentor' ? ` ${styles.segBtnActive}` : ''}`}
						onClick={() => setTab('mentor')}
					>
						<UserCheckSvg /> Theo người hướng dẫn
					</button>
					<button type='button'
						role='tab'
						aria-selected={isTransfer}
						className={`${styles.segBtn}${isTransfer ? ` ${styles.segBtnActive}` : ''}`}
						onClick={() => setTab('transfer')}
					>
						<ArrowRSvg /> Sắp chuyển khoa
						{transferCount > 0 && <span className={local.segCount}>{transferCount}</span>}
					</button>
				</div>
				<span className={local.spacer} />
				<SearchInput
					value={search}
					onChange={setSearch}
					placeholder='Tìm học viên, mã, NHD, khoa...'
				/>
			</div>

			{s && !error && (
				<div className={local.summary}>
					<span className={local.stat}>
						<b>{s.trainee_count}</b> học viên đang thực hành
					</span>
					<span className={local.stat}>
						<b>{s.department_count}</b> khoa
					</span>
					<span className={local.stat}>
						<b>{s.mentor_count}</b> người hướng dẫn
					</span>
					{transferCount > 0 && (
						<button type='button'
							className={`${local.stat} ${local.statWarn} ${local.statBtn}`}
							aria-pressed={isTransfer}
							title={`Học viên có vòng kế tiếp bắt đầu trong ${board?.transfer_days} ngày sau ngày đang xem`}
							onClick={() => setTab('transfer')}
						>
							<b>{transferCount}</b> học viên sắp chuyển khoa ({board?.transfer_days} ngày tới)
						</button>
					)}
					{s.over_limit_count > 0 && (
						<button type='button'
							className={`${local.stat} ${local.statDanger} ${local.statBtn}`}
							title='Xem theo người hướng dẫn'
							onClick={() => setTab('mentor')}
						>
							<b>{s.over_limit_count}</b> NHD kèm quá {max} học viên
						</button>
					)}
					{s.unassigned_mentor_count > 0 && (
						<button type='button'
							className={`${local.stat} ${local.statDanger} ${local.statBtn}`}
							aria-pressed={unassignedOnly}
							title='Chỉ hiện học viên chưa có người hướng dẫn'
							onClick={() => (unassignedOnly ? setOnlyUnassigned(false) : showUnassigned())}
						>
							<b>{s.unassigned_mentor_count}</b> học viên chưa có NHD
						</button>
					)}
				</div>
			)}

			{error ? (
				<div className={styles.errorBanner}>{error}</div>
			) : loading ? (
				<InlineLoading label='Đang tải dữ liệu thực hành…' />
			) : !board || items.length === 0 ? (
				<Empty
					text={
						q
							? 'Không có học viên khớp từ khóa'
							: isTransfer
								? `Không có học viên nào chuyển khoa trong ${transferDays} ngày sau ${formatDateVN(date)}`
								: unassignedOnly
								? 'Tất cả học viên đã có người hướng dẫn'
								: `Không có học viên nào đang thực hành ngày ${formatDateVN(date)}`
					}
					hint={!q && !unassignedOnly && !isTransfer}
					action={
						isTransfer ? (
							<TransferWindow
								value={transferDays}
								onChange={setTransferDays}
							/>
						) : null
					}
				/>
			) : (
				<div className={local.split}>
					<nav
						className={local.rail}
						aria-label={tab === 'mentor' ? 'Chọn người hướng dẫn' : 'Chọn khoa'}
					>
						<div className={local.railHead}>
							<span className={local.railTitle}>
								{tab === 'mentor' ? 'Người hướng dẫn' : isTransfer ? 'Khoa nhận' : 'Khoa'}
							</span>
							<span className={local.railSub}>
								{isTransfer
									? `${items.length} khoa sắp nhận học viên`
									: tab === 'department'
										? `${items.length} khoa${unassignedOnly ? ' có học viên chưa có NHD' : ''}`
										: `Tối đa ${max} học viên / NHD`}
							</span>
						</div>
						<ul className={local.railList}>
							<li>
								<button type='button'
									className={`${local.railItem}${!active ? ` ${local.railItemActive}` : ''}`}
									aria-pressed={!active}
									onClick={() => select(ALL)}
								>
									<span className={local.railName}>{allLabel}</span>
									<span className={local.railCount}>{items.reduce((n, i) => n + i.count, 0)}</span>
								</button>
							</li>
							{items.map((it) => (
								<li key={it.key || '-'}>
									<button type='button'
										className={`${local.railItem}${active?.key === it.key ? ` ${local.railItemActive}` : ''}`}
										aria-pressed={active?.key === it.key}
										onClick={() => select(it.key)}
									>
										<span className={`${local.railName}${it.key ? '' : ` ${local.muted}`}`} title={it.name}>{it.name}</span>
										{it.mentor ? loadPill(it.mentor) : <span className={local.railCount}>{it.count}</span>}
										{it.unassigned > 0 && (isTransfer || !unassignedOnly) && (
											<span className={local.railNote}>{it.unassigned} chưa có NHD</span>
										)}
										{it.mentor && it.mentor.departments.length > 0 && (
											<span className={local.railMeta}>{it.mentor.departments.join(', ')}</span>
										)}
									</button>
								</li>
							))}
						</ul>
					</nav>

					<div ref={panelRef} className={`${styles.tableCard} ${local.panel}`}>
						<div className={styles.tableHeader}>
							<div className={styles.tableHeaderLeft}>
								<span className={styles.tableTitle}>{active ? active.name : allLabel}</span>
								<span className={local.groupCount}>{isTransfer ? transfers.length : rows.length} học viên</span>
								{mentor && mentor.key && loadPill(mentor)}
								{mentor?.rows[0]?.mentor_license_no && (
									<span className={local.panelMeta}>CCHN {mentor.rows[0].mentor_license_no}</span>
								)}
							</div>
							{isTransfer && (
								<TransferWindow
									value={transferDays}
									onChange={setTransferDays}
								/>
							)}
							{tab === 'department' && (
								<div className={`${styles.segment} ${local.tabs}`} role='group' aria-label='Lọc theo người hướng dẫn'>
									<button type='button'
										aria-pressed={!onlyUnassigned}
										className={`${styles.segBtn}${!onlyUnassigned ? ` ${styles.segBtnActive}` : ''}`}
										onClick={() => setOnlyUnassigned(false)}
									>
										Tất cả
									</button>
									<button type='button'
										aria-pressed={onlyUnassigned}
										className={`${styles.segBtn}${onlyUnassigned ? ` ${styles.segBtnActive}` : ''}`}
										onClick={() => setOnlyUnassigned(true)}
									>
										Chưa có NHD
										{!onlyUnassigned && (active ? active.unassigned : allUnassigned) > 0 && (
											<span className={local.segCount}>{active ? active.unassigned : allUnassigned}</span>
										)}
									</button>
								</div>
							)}
						</div>
						{isTransfer ? (
							<TransferTable
								rows={transfers}
								date={date}
								isToday={isToday}
								showDept={!active}
							/>
						) : rows.length === 0 ? (
							<div className={styles.emptyState}>
								<div className={styles.emptyTitle}>Khoa này không còn học viên chưa có người hướng dẫn</div>
							</div>
						) : (
							<div className={styles.tableWrap}>
								<table className={styles.table}>
									<thead>
										<tr>
											<th className={`${styles.th} ${styles.tdIdx}`}>STT</th>
											<th className={styles.th}>Học viên</th>
											{showDept && <th className={styles.th}>Khoa</th>}
											<th className={styles.th}>Vòng</th>
											{showMentor && <th className={styles.th}>Người hướng dẫn</th>}
											<th className={styles.th}>Từ – đến</th>
										</tr>
									</thead>
									<tbody>
										{rows.map((r, i) => (
											<tr key={r.id} className={styles.tr}>
												<td className={`${styles.td} ${styles.tdIdx}`}>{i + 1}</td>
												<td className={styles.td}>
													<Link
														className={styles.itemName}
														title='Mở hồ sơ thực hành'
														to={`/admin/practice-records/${r.enrollment_id}?tab=rotations`}
													>
														{r.trainee_name}
													</Link>
													<div className={styles.descText}>
														{[r.practice_code, r.program_code || r.program_name].filter(Boolean).join(' · ') || '—'}
													</div>
												</td>
												{showDept && (
													<td className={`${styles.td} ${local.deptCell}`}>
														{deptOf(r) || <span className={local.muted}>Chưa chọn khoa</span>}
													</td>
												)}
												<td className={styles.td}>
													{r.round_title || '—'}
													<div className={`${styles.descText} ${local.nowrap}`}>
														<Link
															className={local.courseLink}
															title='Mở khóa học'
															to={`/admin/courses/${r.course_id}?tab=enrollments`}
														>
															{r.course_name}
														</Link>
														{r.attempt_no > 1 && ` · Học lại lần ${r.attempt_no}`}
													</div>
												</td>
												{showMentor && (
													<td className={styles.td}>
														{r.mentor_name || <span className={local.unassigned}>Chưa phân công</span>}
													</td>
												)}
												<td className={`${styles.td} ${local.nowrap}`}>
													{span(r)}
													{r.duration_text && <div className={styles.descText}>{r.duration_text}</div>}
												</td>
											</tr>
										))}
									</tbody>
								</table>
							</div>
						)}
					</div>
				</div>
			)}

			{!error && !loading && isTransfer && (
				<p className={local.hint}>
					Học viên có vòng chưa có kết quả bắt đầu trong {transferDays} ngày sau ngày đang xem và đã có vòng trước đó
					(học viên mới vào vòng đầu không tính). Ngày chuyển = ngày bắt đầu vòng mới; sửa ở hồ sơ thực hành.
				</p>
			)}
			{!error && !loading && !isTransfer && (
				<p className={local.hint}>
					Tính các vòng có ngày bắt đầu ≤ ngày đang xem ≤ ngày kết thúc, chưa bị đánh “không đạt”,
					hồ sơ chưa nghỉ học. Ngưỡng số học viên / NHD đổi ở Cài đặt hệ thống
					(PRACTICE_MENTOR_MAX_TRAINEES).
				</p>
			)}

		</AdminLayout>
	);
}

/** Chọn số ngày xem trước cho "Sắp chuyển khoa". */
function TransferWindow({ value, onChange }: { value: number; onChange: (v: number) => void }) {
	return (
		<div className={`${styles.segment} ${local.tabs}`} role='group' aria-label='Xem trước bao nhiêu ngày'>
			{TRANSFER_WINDOWS.map((n) => (
				<button type='button'
					key={n}
					aria-pressed={value === n}
					className={`${styles.segBtn}${value === n ? ` ${styles.segBtnActive}` : ''}`}
					onClick={() => onChange(n)}
				>
					{n} ngày
				</button>
			))}
		</div>
	);
}

/** Bảng học viên sắp chuyển khoa: ngày chuyển · từ khoa · sang khoa · NHD ở khoa mới. */
function TransferTable({
	rows,
	date,
	isToday,
	showDept,
}: {
	rows: PracticeBoardTransfer[];
	date: string;
	isToday: boolean;
	showDept: boolean;
}) {
	const when = (t: PracticeBoardTransfer) => {
		const n = dayGap(date, t.start_date);
		if (!isToday) return `${n} ngày sau ngày đang xem`;
		return n === 1 ? 'Ngày mai' : `Còn ${n} ngày`;
	};
	return (
		<div className={styles.tableWrap}>
			<table className={styles.table}>
				<thead>
					<tr>
						<th className={`${styles.th} ${styles.tdIdx}`}>STT</th>
						<th className={styles.th}>Học viên</th>
						<th className={styles.th}>Ngày chuyển</th>
						<th className={styles.th}>Từ khoa</th>
						<th className={styles.th}>{showDept ? 'Sang khoa' : 'Vòng'}</th>
						<th className={styles.th}>Người hướng dẫn khoa mới</th>
					</tr>
				</thead>
				<tbody>
					{rows.map((t, i) => (
						<tr key={t.id} className={styles.tr}>
							<td className={`${styles.td} ${styles.tdIdx}`}>{i + 1}</td>
							<td className={styles.td}>
								<Link
									className={styles.itemName}
									title='Mở hồ sơ thực hành'
									to={`/admin/practice-records/${t.enrollment_id}?tab=rotations`}
								>
									{t.trainee_name}
								</Link>
								<div className={styles.descText}>
									{[t.practice_code, t.program_code || t.program_name].filter(Boolean).join(' · ') || '—'}
								</div>
							</td>
							<td className={`${styles.td} ${local.nowrap}`}>
								{formatDateVN(t.start_date)}
								<div className={styles.descText}>{when(t)}</div>
							</td>
							<td className={`${styles.td} ${local.deptCell}`}>
								{t.from_department_name || <span className={local.muted}>Chưa chọn khoa</span>}
								{t.from_end_date && (
									<div className={styles.descText}>đến {formatDateVN(t.from_end_date)}</div>
								)}
							</td>
							<td className={`${styles.td} ${local.deptCell}`}>
								{showDept && (toDept(t) || <span className={local.unassigned}>Chưa chọn khoa</span>)}
								<div className={showDept ? styles.descText : undefined}>
									{t.round_title || '—'}
									{t.attempt_no > 1 && ` · Học lại lần ${t.attempt_no}`}
								</div>
							</td>
							<td className={styles.td}>
								{t.mentor_name || <span className={local.unassigned}>Chưa phân công</span>}
							</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	);
}

function Empty({ text, hint, action = null }: { text: string; hint: boolean; action?: ReactNode }) {
	return (
		<div className={styles.tableCard}>
			<div className={styles.emptyState}>
				<div className={styles.emptyTitle}>{text}</div>
				{action}
				{hint && (
					<div className={styles.emptyDesc}>
						Trang này chỉ hiện học viên có vòng thực hành đang diễn ra vào ngày đã chọn. Chưa có dữ liệu? Vào Khóa học →
						mở đợt GPHN → tab Học viên → "Nhập học viên thực hành (Excel)" (tự xếp vòng cho dòng mới), hoặc "Thêm học viên"
						rồi "Xếp lịch" hồ sơ đã duyệt. Hoặc chọn ngày khác.
					</div>
				)}
			</div>
		</div>
	);
}
