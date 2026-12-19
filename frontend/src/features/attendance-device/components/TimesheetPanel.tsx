import { DownloadSvg, SearchSvg } from '@/assets/icons';
import { useRealtimeUpdate } from '@/layouts/hooks/useRealtime';
import { Badge, DatePicker, TableEmpty } from '@/shared/components';
import { ToolButton } from '@/shared/components/Table/TableTools';
import { SkeletonTable } from '@/shared/components/Loading';
import base from '@/shared/components/Table/CrudPage.module.css';
import { Pagination } from '@/shared/components/Table/Pagination';
import tbl from '@/shared/components/Table/Table.module.css';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN, toIsoDate } from '@/shared/utils/formatDate';
import { saveBlob } from '@/shared/utils/saveBlob';
import { Fragment, useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useSearchParams } from 'react-router-dom';
import { attendanceDeviceApi } from '../api/attendanceDeviceApi';
import type {
	AttendanceDevice,
	Timesheet,
	TimesheetEnrollment,
	TimesheetRow,
	TimesheetShift,
} from '../types/attendanceDevice.type';
import { deviceLabel } from '../utils/labels';
import styles from '../pages/AttendanceDevices.module.css';
import { foldText } from '@/shared/utils/helper';

const MAX_DAYS = 93;
const DAY_MS = 24 * 3600 * 1000;
const ISO_RE = /^\d{4}-\d{2}-\d{2}$/;
// Chấm lại trong vài phút sau lượt đầu = chấm lặp, chưa phải giờ ra
// (backend utils/attendanceShift.REPEAT_PUNCH_MIN)
const REPEAT_PUNCH_MIN = 5;

const addDays = (iso: string, n: number) => toIsoDate(new Date(Date.parse(`${iso}T00:00:00`) + n * DAY_MS));
const spanDays = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

const WEEKDAY = ['Chủ nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'];
const weekday = (iso: string) => WEEKDAY[new Date(`${iso}T00:00:00`).getDay()];

/** 553 → "9 giờ 13 phút" */
const spanText = (min: number) => {
	if (min < 1) return '';
	const h = Math.floor(min / 60);
	const m = min % 60;
	return h ? `${h} giờ ${String(m).padStart(2, '0')} phút` : `${m} phút`;
};


const hasOut = (r: TimesheetRow) => r.span_minutes >= REPEAT_PUNCH_MIN;

/** "09:15 · 09:15 · 09:15 · 09:22" → [{ t: '09:15', n: 3 }, { t: '09:22', n: 1 }] */
const groupTimes = (times: string) => {
	const out: { t: string; n: number }[] = [];
	for (const t of times.split(' · ').filter(Boolean)) {
		const last = out[out.length - 1];
		if (last?.t === t) last.n += 1;
		else out.push({ t, n: 1 });
	}
	return out;
};

const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Trục giờ chung của cột "Giờ vào – ra" (giờ nguyên, ít nhất 8 tiếng) */
type Axis = { start: number; end: number; labels: number[] };
const buildAxis = (rows: TimesheetRow[]): Axis => {
	let lo = Infinity;
	let hi = -Infinity;
	for (const r of rows) {
		lo = Math.min(lo, toMin(r.first_time));
		hi = Math.max(hi, toMin(r.last_time));
		for (const sh of r.shifts) {
			if (!sh.shift_start || !sh.shift_end || sh.shift_end <= sh.shift_start) continue;
			lo = Math.min(lo, toMin(sh.shift_start));
			hi = Math.max(hi, toMin(sh.shift_end));
		}
	}
	let start = Number.isFinite(lo) ? Math.floor(lo / 60) : 7;
	let end = Number.isFinite(hi) ? Math.ceil(hi / 60) : 17;
	if (end <= start) end = start + 1;
	while (end - start < 8 && (start > 0 || end < 24)) {
		if (start > 0) start -= 1;
		if (end - start < 8 && end < 24) end += 1;
	}
	const step = end - start > 12 ? 3 : 2;
	const labels: number[] = [];
	for (let h = Math.ceil(start / step) * step; h <= end; h += step) labels.push(h);
	return { start, end, labels };
};
const pct = (min: number, a: Axis) => ((min - a.start * 60) / ((a.end - a.start) * 60)) * 100;

/** Dòng ghi chú dưới thanh giờ: chấm giữa chừng, chấm lặp, máy (khi có nhiều máy) */
const punchNote = (r: TimesheetRow, groups: { t: string; n: number }[], showDevice: boolean) => {
	const parts: string[] = [];
	const out = hasOut(r);
	const ends = out ? [0, groups.length - 1] : [0];
	const middle = groups.filter((_, i) => !ends.includes(i)).map((g) => (g.n > 1 ? `${g.t} ×${g.n}` : g.t));
	if (out && middle.length) parts.push(`giữa ${middle.join(', ')}`);
	const repeats = groups.filter((g, i) => g.n > 1 && (out ? ends.includes(i) : true)).map((g) => `${g.t} ×${g.n}`);
	if (repeats.length) parts.push(`chấm lặp ${repeats.join(', ')}`);
	if (parts.length) parts.unshift(`${r.punch_count} lượt`);
	if (showDevice && r.devices) parts.push(r.devices);
	return parts.join(' · ');
};

/** Thanh giờ trong ngày: khung ca (nền), khoảng vào → ra, mỗi lượt chấm một chấm */
function DayBar({ r, axis, warn }: { r: TimesheetRow; axis: Axis; warn: boolean }) {
	const groups = groupTimes(r.times);
	const out = hasOut(r);
	const a = pct(toMin(r.first_time), axis);
	const b = pct(toMin(r.last_time), axis);
	return (
		<div
			className={styles.dayBar}
			style={{ '--hours': axis.end - axis.start } as CSSProperties}
			aria-hidden='true'
		>
			{r.shifts
				.filter((sh) => sh.shift_start && sh.shift_end && sh.shift_end > sh.shift_start)
				.map((sh) => {
					const x = pct(toMin(sh.shift_start!), axis);
					return (
						<span
							key={`w-${sh.session_id ?? sh.shift_id ?? 'free'}`}
							className={styles.barShift}
							style={{ left: `${x}%`, width: `${pct(toMin(sh.shift_end!), axis) - x}%` }}
						/>
					);
				})}
			{out && (
				<span
					className={styles.barSpan}
					style={{ left: `${a}%`, width: `${b - a}%` }}
				/>
			)}
			{groups.map((g, i) => (
				<span
					key={`${g.t}-${i}`}
					className={warn ? styles.barDotWarn : styles.barDot}
					style={{ left: `${pct(toMin(g.t), axis)}%` }}
					title={g.n > 1 ? `${g.t} (chấm ${g.n} lần)` : g.t}
				/>
			))}
		</div>
	);
}

/** Chương trình (đậm) · khóa (chữ nhỏ) học viên đang học. Cả bảng chỉ 1 khóa ⇒ bỏ dòng khóa lặp lại */
function EnrollmentList({ list, oneCourse }: { list: TimesheetEnrollment[]; oneCourse: boolean }) {
	return (
		<ul className={styles.enrollList}>
			{list.map((e) => (
				<li key={`${e.course_id}|${e.program_id ?? ''}`}>
					<div className={styles.programName}>{e.program_name ?? e.course_name}</div>
					{((e.program_name && !oneCourse) || e.off_dates) && (
						<div className={tbl.cellSub}>
							{e.program_name && !oneCourse && e.course_name}
							{e.off_dates && (
								<span
									className={styles.offDates}
									title='Ngày bắt đầu – kết thúc của ghi danh không bao ngày này: đây là ghi danh gần nhất của học viên. Kiểm tra lại ngày ghi danh trong khóa.'
								>
									{e.program_name && !oneCourse ? ' · ' : ''}ngoài thời gian ghi danh
								</span>
							)}
						</div>
					)}
				</li>
			))}
		</ul>
	);
}

type Issue = 'late' | 'early' | 'no_out' | 'absent' | 'unknown';
const ISSUES: { key: Issue; label: string }[] = [
	{ key: 'late', label: 'Đi muộn' },
	{ key: 'early', label: 'Về sớm' },
	{ key: 'no_out', label: 'Chưa chấm ra' },
	{ key: 'absent', label: 'Vắng buổi học' },
	{ key: 'unknown', label: 'Mã không khớp học viên' },
];
const hasIssue = (r: TimesheetRow, k: Issue, today: string) => {
	if (k === 'unknown') return !r.trainee_id;
	if (k === 'late') return r.shifts.some((s) => !!s.late_min || s.status === 'late');
	if (k === 'early') return r.shifts.some((s) => !!s.early_min);
	if (k === 'absent') return r.shifts.some((s) => !!s.absent);
	// Có ca: hết ca chưa chấm ra. Không có ca: ngày đã qua mà chỉ chấm 1 lần / chấm lặp
	return r.shifts.length ? r.shifts.some((s) => s.missing_out) : !!r.trainee_id && !hasOut(r) && r.work_date < today;
};

// Buổi học: đúng trạng thái điểm danh của khóa (hộp Điểm danh / tab Chấm công) — không tự tính lại
function SessionStatus({ s }: { s: TimesheetShift }) {
	const out = s.missing_out && <Badge tone='red'>Thiếu lượt ra</Badge>;
	if (s.status === 'absent')
		return (
			<span className={styles.badgeRow}>
				<Badge tone={s.leave_type === 'absent' ? 'amber' : 'red'}>{s.leave_type === 'absent' ? 'Vắng có phép' : 'Vắng'}</Badge>
				{out}
			</span>
		);
	if (s.status === 'late')
		return (
			<span className={styles.badgeRow}>
				<Badge tone='amber'>{s.late_min ? `Muộn ${s.late_min}′` : 'Muộn'}</Badge>
				{out}
			</span>
		);
	if (s.status === 'present')
		return (
			<span className={styles.badgeRow}>
				<Badge tone='green'>Có mặt</Badge>
				{out}
			</span>
		);
	if (s.unmarked) return <Badge tone='gray'>Chưa điểm danh</Badge>;
	return <Badge tone='gray'>{s.check_in ? 'Đang học' : 'Chưa tới giờ'}</Badge>;
}

function ShiftStatus({ s }: { s: TimesheetShift }) {
	if (s.source === 'session') return <SessionStatus s={s} />;
	if (s.absent) return <Badge tone='red'>Không chấm</Badge>;
	if (!s.check_in) return <Badge tone='gray'>Chưa tới giờ</Badge>;
	if (s.late_min || s.early_min || s.missing_out)
		return (
			<span className={styles.badgeRow}>
				{!!s.late_min && <Badge tone='amber'>Muộn {s.late_min}′</Badge>}
				{!!s.early_min && <Badge tone='amber'>Sớm {s.early_min}′</Badge>}
				{s.missing_out && <Badge tone='red'>Chưa chấm ra</Badge>}
			</span>
		);
	if (!s.check_out) return <Badge tone='gray'>{s.source === 'session' ? 'Đang học' : 'Đang trong ca'}</Badge>;
	return <Badge tone='green'>{s.shift_id != null || s.source === 'session' ? 'Đúng giờ' : 'Đủ vào, ra'}</Badge>;
}

type Preset = 'today' | 'week' | 'month';

export function TimesheetPanel({ devices }: { devices: AttendanceDevice[] }) {
	const today = toIsoDate(new Date());
	const [params, setParams] = useSearchParams();
	// Khoảng ngày nằm trên URL ⇒ lệnh "Kéo lại lượt chấm" mở thẳng đúng ngày
	const pFrom = params.get('from') ?? '';
	const pTo = params.get('to') ?? '';
	const from = ISO_RE.test(pFrom) ? pFrom : today;
	const to = ISO_RE.test(pTo) && pTo >= from ? pTo : from > today ? from : today;
	const deviceId = Number(params.get('device')) || '';
	const courseId = params.get('course') ?? '';
	const programId = params.get('program') ?? '';
	const tooLong = spanDays(from, to) >= MAX_DAYS;

	const setFilter = (next: { from?: string; to?: string; device?: number | ''; course?: string; program?: string }) => {
		const f = next.from ?? from;
		let t = next.to ?? to;
		if (t < f) t = f;
		// Đọc bộ lọc khác từ URL hiện tại (không từ lần render trước) — đổi 2 ô liền nhau không mất ô kia
		setParams(
			(prev) => {
				const d = next.device !== undefined ? next.device : prev.get('device') || '';
				const c = next.course ?? prev.get('course') ?? '';
				const p = next.program ?? prev.get('program') ?? '';
				return {
					from: f,
					to: t,
					...(d ? { device: String(d) } : {}),
					...(c ? { course: c } : {}),
					...(p ? { program: p } : {}),
				};
			},
			{ replace: true },
		);
		pg.setPage(1);
	};

	const preset: Preset | null =
		to !== today ? null : from === today ? 'today' : from === addDays(today, -6) ? 'week' : from === `${today.slice(0, 8)}01` ? 'month' : null;
	const PRESETS: { key: Preset; label: string; from: string }[] = [
		{ key: 'today', label: 'Hôm nay', from: today },
		{ key: 'week', label: '7 ngày', from: addDays(today, -6) },
		{ key: 'month', label: 'Tháng này', from: `${today.slice(0, 8)}01` },
	];

	const [search, setSearch] = useState('');
	const [issue, setIssue] = useState<Issue | ''>('');
	const [refreshKey, setRefreshKey] = useState(0);
	const loadKey = JSON.stringify([from, to, deviceId]);
	const [data, setData] = useState<{ key: string; sheet: Timesheet | null } | null>(null);
	const loading = !tooLong && data?.key !== loadKey;
	const sheet = data?.key === loadKey ? data.sheet : null;
	const [exporting, setExporting] = useState(false);

	// Máy gửi lượt chấm lên (kể cả khi kéo lại) ⇒ bảng tự cập nhật; điểm danh ca ghi xong cũng vậy
	useRealtimeUpdate(['attendance_punch', 'staff_attendance'], () => setRefreshKey((k) => k + 1));

	useEffect(() => {
		if (tooLong) return;
		let alive = true;
		attendanceDeviceApi
			.timesheet({ from, to, device_id: deviceId })
			.then((r) => alive && setData({ key: loadKey, sheet: r }))
			.catch((e) => {
				if (!alive) return;
				showToast('error', e instanceof Error ? e.message : 'Không tải được bảng công');
				setData({ key: loadKey, sheet: null });
			});
		return () => {
			alive = false;
		};
	}, [from, to, deviceId, refreshKey, loadKey, tooLong]);

	const all = useMemo(
		() => (sheet?.rows ?? []).map((r) => ({ ...r, shifts: r.shifts ?? [], enrollments: r.enrollments ?? [] })),
		[sheet],
	);

	// Bộ lọc khóa / chương trình: lựa chọn lấy từ ghi danh của người có trong bảng, kèm số người
	const courseOpts = new Map<string, { name: string; pins: Set<string> }>();
	const programOpts = new Map<string, { name: string; pins: Set<string> }>();
	for (const r of all)
		for (const e of r.enrollments) {
			const c = courseOpts.get(e.course_id) ?? { name: e.course_name, pins: new Set<string>() };
			c.pins.add(r.pin);
			courseOpts.set(e.course_id, c);
			if (!e.program_id || (courseId && e.course_id !== courseId)) continue;
			const p = programOpts.get(e.program_id) ?? { name: e.program_name ?? e.program_id, pins: new Set<string>() };
			p.pins.add(r.pin);
			programOpts.set(e.program_id, p);
		}
	const byName = <T extends { name: string }>(m: Map<string, T>) =>
		[...m.entries()].sort((x, y) => x[1].name.localeCompare(y[1].name, 'vi'));
	const enrollFiltered = !!(courseId || programId);
	const scoped = enrollFiltered
		? all.filter((r) =>
				r.enrollments.some(
					(e) => (!courseId || e.course_id === courseId) && (!programId || e.program_id === programId),
				),
			)
		: all;

	// Không bọc useMemo: phụ thuộc `today` (tính mỗi lần render) — React Compiler tự ghi nhớ
	const issueCounts: Record<Issue, number> = { late: 0, early: 0, no_out: 0, absent: 0, unknown: 0 };
	for (const r of scoped) for (const i of ISSUES) if (hasIssue(r, i.key, today)) issueCounts[i.key] += 1;
	const q = foldText(search.trim());
	const rows = scoped.filter(
		(r) =>
			(!issue || hasIssue(r, issue, today)) &&
			(!q || foldText(`${r.trainee_name ?? ''} ${r.trainee_id ?? ''} ${r.pin}`).includes(q)),
	);
	// Số người / lượt của từng ngày (theo bộ lọc) cho dòng tiêu đề ngày
	const dayTotals = new Map<string, { people: number; punches: number }>();
	for (const r of rows) {
		const d = dayTotals.get(r.work_date) ?? { people: 0, punches: 0 };
		d.people += 1;
		d.punches += r.punch_count;
		dayTotals.set(r.work_date, d);
	}
	const showShifts = scoped.some((r) => r.shifts.length > 0);
	const showDevice = new Set(scoped.map((r) => r.devices)).size > 1;
	const oneCourse = !!courseId || courseOpts.size === 1;
	const colCount = showShifts ? 4 : 3;
	const axis = buildAxis(rows);
	const pg = useClientPaging(rows, 50);

	const pickIssue = (k: Issue | '') => {
		setIssue(k);
		pg.setPage(1);
	};

	const exportExcel = async () => {
		setExporting(true);
		try {
			const blob = await attendanceDeviceApi.exportTimesheet({
				from,
				to,
				device_id: deviceId,
				course_id: courseId,
				program_id: programId,
			});
			saveBlob(blob, from === to ? `bang-cong-${from}.xlsx` : `bang-cong-${from}-den-${to}.xlsx`);
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Xuất Excel thất bại');
		} finally {
			setExporting(false);
		}
	};

	// Tóm tắt theo phạm vi đang lọc khóa / chương trình (server tính cho toàn bộ)
	const s = sheet?.summary
		? enrollFiltered
			? {
					punches: scoped.reduce((n, r) => n + r.punch_count, 0),
					people: new Set(scoped.map((r) => r.pin)).size,
					days: new Set(scoped.map((r) => r.work_date)).size,
				}
			: sheet.summary
		: undefined;
	const rangeLabel = from === to ? `ngày ${formatDateVN(from)}` : `${formatDateVN(from)} – ${formatDateVN(to)}`;
	const anyIssue = ISSUES.some((i) => issueCounts[i.key] > 0);

	const renderRow = (r: TimesheetRow) => {
		const key = `${r.work_date}|${r.pin}`;
		const out = hasOut(r);
		const groups = groupTimes(r.times);
		const noOutIssue = !out && hasIssue(r, 'no_out', today);
		const note = punchNote(r, groups, showDevice);
		return (
			<tr
				key={key}
				className={base.tr}
			>
				<td className={`${base.td} ${styles.personCell}`}>
					{r.trainee_name ? (
						<>
							<div className={tbl.cellTitle}>{r.trainee_name}</div>
							<div className={`${tbl.cellSub} ${styles.traineeId}`}>{r.trainee_id}</div>
						</>
					) : (
						<>
							<div className={tbl.cellTitle}>
								Mã máy <span className={styles.mono}>{r.pin}</span>
							</div>
							<div
								className={styles.warnText}
								title='Mã trên máy phải là mã học viên bỏ chữ HV (HV20260123 → 20260123). Sửa hoặc xóa người dùng này trên máy.'
							>
								Không khớp học viên
							</div>
						</>
					)}
				</td>
				<td className={`${base.td} ${styles.programCell}`}>
					{r.enrollments?.length ? (
						<EnrollmentList
							list={r.enrollments}
							oneCourse={oneCourse}
						/>
					) : (
						<span className={base.descText}>{r.trainee_id ? 'Không có ghi danh đang học' : '—'}</span>
					)}
				</td>
				{showShifts && (
					<td className={`${base.td} ${styles.shiftCell}`}>
						{r.shifts.length ? (
							<ul className={styles.shiftList}>
								{r.shifts.map((sh) => (
									<li
										key={sh.session_id ?? `${sh.shift_id ?? 'free'}`}
										className={styles.shiftItem}
									>
										<div className={styles.shiftHead}>
											<span className={styles.shiftName}>{sh.shift_name ?? 'Tự do'}</span>
											{sh.shift_start && (
												<span className={styles.shiftTime}>
													{sh.shift_start}–{sh.shift_end}
												</span>
											)}
										</div>
										<div className={styles.shiftBody}>
											{sh.check_in && (
												<span
													className={styles.shiftPunch}
													aria-label={`Vào ${sh.check_in}${sh.check_out ? `, ra ${sh.check_out}` : ', chưa ra'}`}
												>
													{sh.check_in}
													<span
														className={styles.shiftArrow}
														aria-hidden
													>
														→
													</span>
													{sh.check_out ?? <span className={styles.shiftNoOut}>—</span>}
												</span>
											)}
											<ShiftStatus s={sh} />
										</div>
									</li>
								))}
							</ul>
						) : (
							<span className={base.descText}>—</span>
						)}
					</td>
				)}
				<td className={`${base.td} ${styles.dayCell}`}>
					<div className={styles.dayHead}>
						<span
							className={styles.inOut}
							aria-label={out ? `Vào ${r.first_time.slice(0, 5)}, ra ${r.last_time.slice(0, 5)}` : `Vào ${r.first_time.slice(0, 5)}, chưa có giờ ra`}
						>
							{r.first_time.slice(0, 5)}
							<span
								className={styles.inOutSep}
								aria-hidden='true'
							>
								–
							</span>
							{out ? r.last_time.slice(0, 5) : <span className={styles.timeNone}>--:--</span>}
						</span>
						<span className={noOutIssue ? styles.spanWarn : styles.spanText}>
							{out ? spanText(r.span_minutes) : r.punch_count > 1 ? 'Chỉ chấm lặp' : 'Chấm 1 lần'}
						</span>
					</div>
					<DayBar
						r={r}
						axis={axis}
						warn={noOutIssue}
					/>
					{note && <div className={styles.punchNote}>{note}</div>}
				</td>
			</tr>
		);
	};

	return (
		<>
			<div className={styles.filterBar}>
				<div
					className={styles.segment}
					role='group'
					aria-label='Chọn nhanh khoảng ngày'
				>
					{PRESETS.map((p) => (
						<button
							key={p.key}
							aria-pressed={preset === p.key}
							className={preset === p.key ? styles.segmentActive : styles.segmentBtn}
							onClick={() => setFilter({ from: p.from, to: today })}
						>
							{p.label}
						</button>
					))}
				</div>
				{/* Một cụm "từ – đến" thay cho 2 ô ngày rời không nhãn */}
				<div
					className={styles.dateRange}
					role='group'
					aria-label='Khoảng ngày'
				>
					<DatePicker
						value={from}
						max={to}
						// Xóa ngày ⇒ xem 1 ngày (ngày còn lại)
						onChange={(v) => setFilter({ from: v || to })}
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
						value={to}
						min={from}
						onChange={(v) => setFilter({ to: v || from })}
						placeholder='Đến ngày'
						aria-label='Đến ngày'
						className={styles.dateFilter}
					/>
				</div>
				<select
					className={tbl.filterSelect}
					value={deviceId}
					onChange={(e) => setFilter({ device: e.target.value ? Number(e.target.value) : '' })}
					aria-label='Lọc theo máy'
				>
					<option value=''>Máy: tất cả</option>
					{devices.map((d) => (
						<option
							key={d.id}
							value={d.id}
						>
							{deviceLabel(d)}
						</option>
					))}
				</select>
				<select
					className={`${tbl.filterSelect} ${styles.enrollFilter} ${courseId ? tbl.filterActive : ''}`}
					value={courseId}
					onChange={(e) => {
						const c = e.target.value;
						// Chương trình đang chọn không thuộc khóa mới ⇒ bỏ chọn chương trình
						const keep =
							!programId ||
							!c ||
							all.some((r) => r.enrollments.some((x) => x.course_id === c && x.program_id === programId));
						setFilter({ course: c, ...(keep ? {} : { program: '' }) });
					}}
					aria-label='Lọc theo khóa học'
				>
					<option value=''>Khóa: tất cả</option>
					{courseId && !courseOpts.has(courseId) && <option value={courseId}>Khóa đã chọn (0)</option>}
					{byName(courseOpts).map(([id, c]) => (
						<option
							key={id}
							value={id}
						>
							{c.name} ({c.pins.size})
						</option>
					))}
				</select>
				<select
					className={`${tbl.filterSelect} ${styles.enrollFilter} ${programId ? tbl.filterActive : ''}`}
					value={programId}
					onChange={(e) => setFilter({ program: e.target.value })}
					aria-label='Lọc theo chương trình'
				>
					<option value=''>Chương trình: tất cả</option>
					{programId && !programOpts.has(programId) && <option value={programId}>Chương trình đã chọn (0)</option>}
					{byName(programOpts).map(([id, p]) => (
						<option
							key={id}
							value={id}
						>
							{p.name} ({p.pins.size})
						</option>
					))}
				</select>
				<div className={`${base.searchBox} ${styles.timesheetSearch}`}>
					<SearchSvg className={base.searchIcon} />
					<input
						className={base.searchInput}
						aria-label='Tìm theo tên, mã học viên hoặc mã trên máy'
						placeholder='Tìm tên, mã học viên...'
						value={search}
						onChange={(e) => {
							setSearch(e.target.value);
							pg.setPage(1);
						}}
					/>
				</div>
				{/* Icon 38px như mọi thanh công cụ bảng — nút chữ "Xuất Excel" làm hàng lọc
				    rớt xuống dòng thứ hai ở 1440px */}
				<ToolButton
					label='Xuất Excel'
					hint='Tổng hợp theo người · Bảng công theo ngày (kèm điểm danh theo ca) · Chi tiết lượt chấm'
					icon={<DownloadSvg />}
					loading={exporting}
					disabled={tooLong || loading || !s?.punches}
					onClick={exportExcel}
					className={styles.pushRight}
				/>
			</div>

			{/* Không có lượt chấm: ô trống của bảng đã nói (kèm ngày) — không lặp dòng tóm tắt.
			    Không dùng thuộc tính hidden: .timesheetSummary đặt display:flex đè mất. */}
			{(tooLong || loading || !s || s.punches > 0) && (
				<div
					className={styles.timesheetSummary}
					aria-live='polite'
				>
					<p className={styles.summaryText}>
						{tooLong ? (
							`Chỉ xem tối đa ${MAX_DAYS} ngày một lần — thu hẹp khoảng ngày.`
						) : loading || !s ? (
							`Đang tải bảng công ${rangeLabel}…`
						) : (
							<>
								<strong>{s.punches}</strong> lượt chấm · <strong>{s.people}</strong> người
								{from !== to && (
									<>
										{' '}
										· <strong>{s.days}</strong> ngày có chấm
									</>
								)}
							</>
						)}
					</p>
					{!loading && anyIssue && (
						<div
							className={styles.issueChips}
							role='group'
							aria-label='Lọc dòng cần xem lại'
						>
							{issue && (
								<button
									type='button'
									className={styles.issueChip}
									onClick={() => pickIssue('')}
								>
									Tất cả
								</button>
							)}
							{ISSUES.filter((i) => issueCounts[i.key] > 0).map((i) => (
								<button
									key={i.key}
									type='button'
									aria-pressed={issue === i.key}
									className={issue === i.key ? styles.issueChipActive : styles.issueChip}
									onClick={() => pickIssue(issue === i.key ? '' : i.key)}
								>
									{i.label} <span className={styles.issueCount}>{issueCounts[i.key]}</span>
								</button>
							))}
						</div>
					)}
				</div>
			)}

			<div className={base.tableWrap}>
				<table className={`${base.table} ${styles.timesheetTable}`}>
					<thead>
						<tr>
							<th className={`${base.th} ${styles.personTh}`}>Học viên</th>
							<th className={`${base.th} ${styles.programTh}`}>
								Chương trình · khóa
								{/* Cả bảng 1 khóa: tên khóa ghi 1 lần ở đây thay vì lặp mỗi dòng (::after — nhãn cột trên điện thoại giữ ngắn) */}
								{oneCourse && (
									<span
										className={styles.thSub}
										data-text={courseOpts.get(courseId)?.name ?? (courseOpts.size === 1 ? [...courseOpts.values()][0].name : '')}
									/>
								)}
							</th>
							{showShifts && <th className={base.th}>Ca</th>}
							<th className={`${base.th} ${styles.dayTh}`}>
								Giờ vào – ra
								{/* Mốc giờ của thanh giờ — chữ nằm trong ::after (data-h) để nhãn cột trên điện thoại chỉ là "Giờ vào – ra" */}
								<span
									className={styles.scale}
									aria-hidden='true'
								>
									{axis.labels.map((h) => (
										<span
											key={h}
											data-h={`${h}h`}
											style={{ left: `${pct(h * 60, axis)}%` }}
										/>
									))}
								</span>
							</th>
						</tr>
					</thead>
					<tbody>
						{loading ? (
							<SkeletonTable
								rows={6}
								cols={colCount}
							/>
						) : rows.length === 0 ? (
							<TableEmpty
								colSpan={colCount}
								title={search || issue || enrollFiltered ? 'Không có dòng phù hợp' : `Chưa có lượt chấm ${rangeLabel}`}
								desc={
									search || issue || enrollFiltered
										? 'Thử tìm bằng mã học viên hoặc mã trên máy, hoặc bỏ bộ lọc.'
										: 'Máy gửi lượt chấm lên là bảng tự cập nhật. Thiếu lượt thì dùng nút "Kéo lại lượt chấm" ở trang Máy chấm công.'
								}
							/>
						) : (
							pg.paged.map((r, i) => {
								const prev = pg.paged[i - 1];
								const total = dayTotals.get(r.work_date);
								return (
									<Fragment key={`${r.work_date}|${r.pin}`}>
										{prev?.work_date !== r.work_date && (
											<tr className={styles.dayRow}>
												<th
													colSpan={colCount}
													scope='colgroup'
												>
													<span className={styles.dayName}>
														{weekday(r.work_date)}, {formatDateVN(r.work_date)}
													</span>
													{total && (
														<span className={styles.dayMeta}>
															{total.people} người · {total.punches} lượt
														</span>
													)}
												</th>
											</tr>
										)}
										{renderRow(r)}
									</Fragment>
								);
							})
						)}
					</tbody>
				</table>
			</div>
			{!loading && rows.length > 0 && (
				<Pagination
					{...pg.pagination}
					itemLabel='dòng'
				/>
			)}
			{sheet?.truncated && (
				<p className={styles.footNote}>
					Chỉ hiện 5.000 dòng đầu — thu hẹp khoảng ngày hoặc chọn một máy. File Excel cũng giới hạn như vậy.
				</p>
			)}
		</>
	);
}
