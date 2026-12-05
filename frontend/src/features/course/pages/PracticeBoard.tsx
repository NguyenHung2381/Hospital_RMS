import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevLSvg, ChevRSvg, DeptSvg, UserCheckSvg } from '@/assets/icons';
import AdminLayout from '../../../layouts/AdminLayout';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { DatePicker, InlineLoading, SearchInput } from '@/shared/components';
import { formatDateVN, toIsoDate } from '../../../shared/utils/formatDate';
import { getPracticeBoard } from '../api/courseApi';
import type {
	PracticeBoard as Board,
	PracticeBoardMentor,
	PracticeBoardRow,
} from '../types/course.type';
import styles from './Courses.module.css';
import local from './PracticeBoard.module.css';

type Tab = 'department' | 'mentor';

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
const noMentor = (r: PracticeBoardRow) => !r.mentor_name;

// Từ khóa khớp tên học viên, mã thực hành, NHD, khoa, chương trình, khóa
const matches = (r: PracticeBoardRow, q: string) =>
	!q ||
	[r.trainee_name, r.practice_code, r.mentor_name, deptOf(r), r.program_code, r.course_name]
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
};

/** Thực hành GPHN vào 1 ngày: ai đang ở khoa nào, mỗi người hướng dẫn đang kèm mấy học viên. */
export default function PracticeBoard() {
	const [date, setDate] = useState(todayKey);
	const [tab, setTab] = useState<Tab>('department');
	const [selected, setSelected] = useState<Record<Tab, string>>({ department: ALL, mentor: ALL });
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
		getPracticeBoard(date)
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
	}, [date, refreshKey]);

	const loading = !error && board?.date !== date;
	const q = search.trim().toLowerCase();
	const unassignedOnly = tab === 'department' && onlyUnassigned;

	// Cột trái: mỗi khoa / mỗi NHD kèm các dòng khớp từ khóa
	const items = useMemo<RailItem[]>(() => {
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
	const allLabel = tab === 'department' ? 'Tất cả khoa' : 'Tất cả người hướng dẫn';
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
							: unassignedOnly
								? 'Tất cả học viên đã có người hướng dẫn'
								: `Không có học viên nào đang thực hành ngày ${formatDateVN(date)}`
					}
					hint={!q && !unassignedOnly}
				/>
			) : (
				<div className={local.split}>
					<nav
						className={local.rail}
						aria-label={tab === 'department' ? 'Chọn khoa' : 'Chọn người hướng dẫn'}
					>
						<div className={local.railHead}>
							<span className={local.railTitle}>
								{tab === 'department' ? 'Khoa' : 'Người hướng dẫn'}
							</span>
							<span className={local.railSub}>
								{tab === 'department'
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
										{it.unassigned > 0 && !unassignedOnly && (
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
								<span className={local.groupCount}>{rows.length} học viên</span>
								{mentor && mentor.key && loadPill(mentor)}
								{mentor?.rows[0]?.mentor_license_no && (
									<span className={local.panelMeta}>CCHN {mentor.rows[0].mentor_license_no}</span>
								)}
							</div>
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
						{rows.length === 0 ? (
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

			{!error && !loading && (
				<p className={local.hint}>
					Tính các vòng có ngày bắt đầu ≤ ngày đang xem ≤ ngày kết thúc, chưa bị đánh “không đạt”,
					hồ sơ chưa nghỉ học. Ngưỡng số học viên / NHD đổi ở Cài đặt hệ thống
					(PRACTICE_MENTOR_MAX_TRAINEES).
				</p>
			)}

		</AdminLayout>
	);
}

function Empty({ text, hint }: { text: string; hint: boolean }) {
	return (
		<div className={styles.tableCard}>
			<div className={styles.emptyState}>
				<div className={styles.emptyTitle}>{text}</div>
				{hint && (
					<div className={styles.emptyDesc}>
						Trang này chỉ hiện học viên có vòng thực hành đang diễn ra vào ngày đã chọn. Chưa có dữ liệu? Vào Khóa học →
						mở khóa GPHN (mở liên tục) → tab Học viên → "Nhập sổ Excel" (tự xếp vòng cho dòng mới), hoặc "Thêm học viên"
						rồi "Xếp lịch" hồ sơ đã duyệt. Hoặc chọn ngày khác.
					</div>
				)}
			</div>
		</div>
	);
}
