import { useEffect, useId, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Tooltip } from 'antd';
import { CalendarSvg, CheckSvg, ChevDSvg, DeptSvg, EditSvg, PlusSvg, TrashSvg, UploadSvg, UserCheckSvg, UserSvg, UsersSvg, XSvg } from '@/assets/icons';
import { Badge, Button, confirmDialog, DatePicker, EmptyState, TableTools, TimePicker } from '@/shared/components';
import type { BadgeTone } from '@/shared/components/Badge/badgeTone';
import { FormField } from '@/shared/components/Input/FormField';
import { Modal, ModalActions } from '@/shared/components/Modal';
import m from '@/shared/components/Modal/Modal.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { Pagination } from '@/shared/components/Table/Pagination';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { useFormDirty } from '@/shared/hooks/useFormDirty';
import { usePermission } from '@/shared/hooks/usePermission';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN } from '@/shared/utils/formatDate';
import { VenueSelect } from '../../venue/components/VenueSelect';
import { getLecturerCmePlan, type LecturerCmePlan } from '../api/courseApi';
import type { LecturerItem, useCourseDetail } from '../hooks/useCourseDetail';
import type { ClassSession, CourseLesson, SessionKind } from '../types/course.type';
import { classLabel } from '../utils/programClass';
import { LecturerSelect } from './LecturerOptions';
import { ProgramFilter } from './ProgramFilter';
import { LecturerCmeModal } from './LecturerCmeModal';
import { SessionLecturerImportModal } from './SessionLecturerImportModal';
import styles from '../pages/Courses.module.css';
import ss from './SessionsTab.module.css';
import { CfgField, CustomFields, useFormConfig, type CustomValues } from '@/shared/formConfig';
import { allowedOptions } from '@/shared/formConfig/allowedOptions';

type Detail = ReturnType<typeof useCourseDetail>;

const WEEKDAY_LABELS = ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'];
const EMPTY_SESSION = {
	session_date: '',
	start_time: '',
	end_time: '',
	room: '',
	lesson_id: '',
	/** Buổi riêng của 1 lớp (chương trình mở thêm lớp); '' = buổi chung mọi lớp */
	class_id: '',
	session_kind: '' as SessionKind | '',
};
const EMPTY_BULK = {
	start_date: '',
	end_date: '',
	weekdays: [] as number[],
	start_time: '',
	end_time: '',
	room: '',
	lesson_id: '',
	class_id: '',
	session_kind: '' as SessionKind | '',
};

const SESSION_KIND_LABEL: Record<SessionKind, string> = { theory: 'Lý thuyết', practice: 'Thực hành' };

// Buổi LT / TH — để tính chuyên cần từng phần ở bảng điểm (bỏ trống = theo loại bài học)
const KIND_OPTIONS = [
	{ value: 'theory', label: 'Buổi lý thuyết' },
	{ value: 'practice', label: 'Buổi thực hành' },
] as const;

const kindSelect = (
	value: SessionKind | '',
	onChange: (v: SessionKind | '') => void,
	cls: string,
	options: readonly { value: string; label: string }[] = KIND_OPTIONS,
) => (
	<select
		className={cls}
		aria-label='Loại buổi (lý thuyết hay thực hành)'
		value={value}
		title='Buổi lý thuyết hay thực hành — tính chuyên cần ở bảng điểm'
		onChange={(e) => onChange(e.target.value as SessionKind | '')}
	>
		<option value=''>-- LT/TH theo bài --</option>
		{options.map((o) => (
			<option
				key={o.value}
				value={o.value}
			>
				{o.label}
			</option>
		))}
	</select>
);

const lessonLabel = (l: { code: string | null; title: string }) => (l.code ? `${l.code} — ${l.title}` : l.title);
const hoursText = (l: CourseLesson) =>
	[l.theory_hours ? `LT ${l.theory_hours}` : '', l.practice_hours ? `TH ${l.practice_hours}` : '']
		.filter(Boolean)
		.join(' · ');

/** Tiến độ 1 bài theo lịch: đã học hết / đang học dở / có lịch chưa tới / chưa xếp buổi nào. */
type LessonStatus = 'done' | 'ongoing' | 'upcoming' | 'none';
const LESSON_STATUS: Record<LessonStatus, { label: string; tone: BadgeTone }> = {
	done: { label: 'Đã học', tone: 'green' },
	ongoing: { label: 'Đang học', tone: 'blue' },
	upcoming: { label: 'Sắp học', tone: 'amber' },
	none: { label: 'Chưa xếp lịch', tone: 'gray' },
};
const STATUS_ORDER: LessonStatus[] = ['done', 'ongoing', 'upcoming', 'none'];

/** Buổi đã diễn ra: qua giờ kết thúc (không đặt giờ kết thúc ⇒ tính hết ngày học). */
const isPast = (s: ClassSession, now: Date) =>
	new Date(`${s.session_date.slice(0, 10)}T${(s.end_time ?? '23:59').slice(0, 5)}:00`) <= now;

const lessonProgress = (sessions: ClassSession[], now: Date) => {
	const past = sessions.filter((s) => isPast(s, now));
	const next = sessions.find((s) => !isPast(s, now));
	const status: LessonStatus = !sessions.length
		? 'none'
		: past.length === sessions.length
			? 'done'
			: past.length
				? 'ongoing'
				: 'upcoming';
	const last = past[past.length - 1];
	const note =
		status === 'done'
			? `Học xong ${formatDateVN(last.session_date)}`
			: status === 'ongoing'
				? `${past.length}/${sessions.length} buổi · buổi tới ${formatDateVN(next!.session_date)}`
				: status === 'upcoming'
					? `Bắt đầu ${formatDateVN(next!.session_date)}`
					: null;
	return { status, note };
};

/** 1 dòng của bảng Bài học: các buổi học (ngày, giờ, phòng, giảng viên) — GV chọn ở từng buổi. */
function LessonRow({
	d,
	lesson,
	index,
	sessions,
	now,
	onAddSession,
	onEditSession,
}: {
	d: Detail;
	lesson: CourseLesson;
	index: number;
	sessions: ClassSession[];
	now: Date;
	onAddSession: () => void;
	onEditSession: (s: ClassSession) => void;
}) {
	const { status, note } = lessonProgress(sessions, now);
	// Bài có buổi hôm nay mở sẵn (điểm danh là việc chính); còn lại thu gọn 1 dòng
	const today = localIso(now);
	const [open, setOpen] = useState(() => sessions.some((x) => x.session_date.slice(0, 10) === today));
	const first = sessions[0]?.session_date;
	const last = sessions[sessions.length - 1]?.session_date;
	const dateSpan = !first
		? ''
		: first.slice(0, 10) === last.slice(0, 10)
			? formatDateVN(first)
			: `${formatDateVN(first).slice(0, 5)} → ${formatDateVN(last)}`;
	const lecturers = [
		...new Set(sessions.flatMap((x) => [x.lecturer_name, ...(x.co_lecturers ?? []).map((c) => c.name)]).filter(Boolean)),
	] as string[];
	const upcoming = sessions.filter((x) => !isPast(x, now));
	const noTime = upcoming.filter((x) => !x.start_time).length;
	const noRoom = upcoming.filter((x) => !x.room).length;
	const noLecturer = upcoming.filter((x) => !x.lecturer_id).length;
	const clashes = sessions.filter((x) => x.lecturer_clashes).length;
	const warnings = [
		noTime && `${noTime} buổi chưa đặt giờ`,
		noRoom && `${noRoom} buổi chưa có phòng`,
		noLecturer && `${noLecturer} buổi chưa có GV`,
		clashes && `${clashes} buổi trùng lịch GV`,
	].filter(Boolean) as string[];
	return (
		<tr className={`${tbl.tr} ${status === 'done' ? ss.rowDone : ''}`}>
			<td className={`${tbl.td} ${tbl.tdIdx}`}>{index}</td>
			<td className={`${tbl.td} ${ss.lessonCell}`}>
				<div className={tbl.cellTitle}>{lesson.title}</div>
				{lesson.code && <div className={tbl.cellCode}>{lesson.code}</div>}
				<div className={tbl.cellSub}>
					{[lesson.program_name, hoursText(lesson) && `${hoursText(lesson)} tiết`].filter(Boolean).join(' · ')}
				</div>
			</td>
			<td className={`${tbl.td} ${ss.statusCell}`}>
				<Badge
					tone={LESSON_STATUS[status].tone}
					dot
				>
					{LESSON_STATUS[status].label}
				</Badge>
				{note && <div className={tbl.cellSub}>{note}</div>}
			</td>
			<td className={`${tbl.td} ${ss.sessTd}`}>
				<div className={`${ss.sessCell} ${!open && sessions.length ? ss.sessCellCollapsed : ''}`}>
					{open || !sessions.length ? (
						<>
							{sessions.length > 0 && (
								<button
									type='button'
									className={ss.runToggle}
									aria-expanded
									onClick={() => setOpen(false)}
								>
									<ChevDSvg />
									Thu gọn {sessions.length} buổi
								</button>
							)}
							{groupRuns(groupByDate(sessions), now).map((run) =>
								run.length > 1 ? (
									<SessionRun
										key={run[0].date}
										d={d}
										days={run}
										now={now}
										onEditSession={onEditSession}
									/>
								) : (
									<SessionDay
										key={run[0].date}
										d={d}
										date={run[0].date}
										items={run[0].items}
										now={now}
										onEditSession={onEditSession}
									/>
								),
							)}
						</>
					) : (
						// Thu gọn: 1 dòng tóm tắt (số buổi, khoảng ngày, giảng viên) + cảnh báo việc còn thiếu
						<button
							type='button'
							className={ss.lessonSummary}
							aria-expanded={false}
							title='Bấm để xem, sửa, điểm danh từng buổi'
							onClick={() => setOpen(true)}
						>
							<span className={ss.lessonSummaryMain}>
								<strong>{sessions.length} buổi</strong>
								<span>{dateSpan}</span>
								{lecturers.length > 0 && (
									<span className={ss.lessonSummaryLect}>
										<UserSvg aria-hidden='true' />
										{lecturers[0]}
										{lecturers.length > 1 && ` +${lecturers.length - 1}`}
									</span>
								)}
							</span>
							{warnings.length > 0 && (
								<span className={ss.lessonSummaryWarn}>
									{warnings.map((w) => (
										<Badge
											key={w}
											tone='amber'
										>
											{w}
										</Badge>
									))}
								</span>
							)}
							<ChevDSvg className={ss.lessonSummaryChev} aria-hidden='true' />
						</button>
					)}
					<button
						type='button'
						className={`${ss.addBtn} ${sessions.length ? ss.addBtnSm : ''}`}
						disabled={d.busy}
						onClick={onAddSession}
					>
						<PlusSvg /> {sessions.length ? 'Thêm buổi' : 'Xếp ngày học'}
					</button>
				</div>
			</td>
		</tr>
	);
}

type SessionForm = typeof EMPTY_SESSION;
type BulkForm = typeof EMPTY_BULK;
/** Kết quả tạo lịch lặp — skipped_holidays: ngày nghỉ lễ bị bỏ (không tạo buổi) */
type BulkResult = { created: number; skipped: number; skipped_holidays?: string[] };

const monthOf = (iso: string) => {
	const [y, mo] = iso.slice(0, 10).split('-');
	return `Tháng ${Number(mo)}/${y}`;
};

/** Xóa buổi học kéo theo điểm danh của buổi đó — hỏi lại trước, không hoàn tác được. */
async function askRemoveSession(s: ClassSession, remove: (id: string) => unknown) {
	const ok = await confirmDialog({
		title: 'Xóa buổi học?',
		message: `Xóa buổi ${s.subject_name ? `"${s.subject_name}" ` : ''}ngày ${formatDateVN(s.session_date)}? Điểm danh của buổi này cũng bị xóa và không khôi phục được.`,
		confirmLabel: 'Xóa buổi học',
		tone: 'danger',
	});
	if (ok) await remove(s.id);
}

/** yyyy-mm-dd theo giờ máy (so với session_date). */
const localIso = (dt: Date) =>
	`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;

/** Mọi giảng viên chính của buổi: người đầu rồi GV chính thêm ("A, B, C"); chưa gán ⇒ null. */
const mainNames = (s: ClassSession) =>
	[s.lecturer_name, ...(s.co_lecturers ?? []).map((x) => x.name)].filter(Boolean).join(', ') || null;

const timeText = (s: ClassSession) =>
	s.start_time ? `${s.start_time.slice(0, 5)}–${(s.end_time ?? '').slice(0, 5)}` : 'Chưa đặt giờ';

/** Gom các buổi cùng ngày (giữ thứ tự xuất hiện) — 1 ô ngày cho nhiều buổi. */
const groupByDate = (sessions: ClassSession[]) => {
	const byDate = new Map<string, ClassSession[]>();
	for (const s of sessions) {
		const key = s.session_date.slice(0, 10);
		byDate.set(key, [...(byDate.get(key) ?? []), s]);
	}
	return [...byDate].map(([date, items]) => ({ date, items }));
};

type DayGroup = ReturnType<typeof groupByDate>[number];

/** Buổi giống nhau (giờ, loại, lớp, GV chính, trợ giảng, phòng) ⇒ cùng khóa. */
const sessionSig = (s: ClassSession) =>
	[
		s.start_time?.slice(0, 5),
		s.end_time?.slice(0, 5),
		s.session_kind,
		s.class_id,
		s.lecturer_id,
		(s.co_lecturers ?? []).map((x) => x.id).join(','),
		(s.assistants ?? []).map((x) => x.id).join(','),
		s.room,
	].join('|');

/**
 * Gộp các ngày liên tiếp trong danh sách, mỗi ngày đúng 1 buổi và các buổi giống nhau, thành 1
 * mục (lịch tạo từ kế hoạch giảng dạy: LT 28/11 → 30/11 mỗi ngày 1 buổi). Hôm nay, buổi trùng
 * lịch GV, ngày nhiều buổi vẫn hiện riêng; đã học / chưa học không gộp chung (giữ dấu ✓).
 */
const groupRuns = (days: DayGroup[], now: Date) => {
	const today = localIso(now);
	const key = (g: DayGroup) => {
		const [s] = g.items;
		if (g.items.length !== 1 || g.date === today || s.lecturer_clashes) return null;
		return `${sessionSig(s)}|${isPast(s, now) ? 1 : 0}`;
	};
	const runs: DayGroup[][] = [];
	let prev: string | null = null;
	for (const g of days) {
		const k = key(g);
		const last = runs[runs.length - 1];
		if (k && k === prev && last) last.push(g);
		else runs.push([g]);
		prev = k;
	}
	return runs;
};

/** Giờ + loại buổi + (GV chính, trợ giảng, phòng) của 1 buổi; `count`: số buổi của mục gộp. */
function SessionInfo({ s, count }: { s: ClassSession; count?: number }) {
	return (
		<>
			<span className={ss.sessTop}>
				<span className={s.start_time ? ss.sessTime : ss.sessTimeEmpty}>{timeText(s)}</span>
				{s.class_no != null && <Badge tone='gray'>Lớp {s.class_no}</Badge>}
				{s.session_kind && (
					<Badge tone='gray'>{SESSION_KIND_LABEL[s.session_kind]}</Badge>
				)}
				{count != null && <Badge tone='gray'>{count} buổi</Badge>}
				{s.lecturer_clashes && (
					<Badge
						tone='amber'
						dot
					>
						Trùng lịch GV
					</Badge>
				)}
			</span>
			{s.lecturer_clashes && <span className={ss.sessClash}>Trùng với: {s.lecturer_clashes}</span>}
			<span className={ss.sessMeta}>
				<span
					className={mainNames(s) ? undefined : ss.sessMissing}
					title={s.co_lecturers?.length ? 'Giảng viên chính' : undefined}
				>
					<UserSvg />
					{mainNames(s) ?? 'Chưa gán giảng viên'}
				</span>
				{!!s.assistants?.length && (
					<span title='Trợ giảng (đồng giảng buổi này)'>
						<UsersSvg />
						Trợ giảng: {s.assistants.map((a) => a.name).join(', ')}
					</span>
				)}
				<span className={s.room ? undefined : ss.sessMissing}>
					<DeptSvg />
					{s.room ?? 'Chưa gán phòng'}
				</span>
			</span>
		</>
	);
}

/**
 * Mục gộp nhiều ngày liên tiếp giống nhau (groupRuns): ô ngày ghi khoảng ngày, 1 dòng thông tin
 * chung — bấm để mở ra từng buổi (sửa / điểm danh / xóa từng buổi).
 */
function SessionRun({
	d,
	days,
	now,
	onEditSession,
}: {
	d: Detail;
	days: DayGroup[];
	now: Date;
	onEditSession: (s: ClassSession) => void;
}) {
	const [open, setOpen] = useState(false);
	const first = days[0];
	const last = days[days.length - 1];
	const label = `${formatDateVN(first.date).slice(0, 5)} đến ${formatDateVN(last.date).slice(0, 5)}`;
	if (open)
		return (
			<>
				<button
					type='button'
					className={ss.runToggle}
					aria-expanded
					onClick={() => setOpen(false)}
				>
					<ChevDSvg />
					Thu gọn {days.length} buổi {label}
				</button>
				{days.map((g) => (
					<SessionDay
						key={g.date}
						d={d}
						date={g.date}
						items={g.items}
						now={now}
						onEditSession={onEditSession}
					/>
				))}
			</>
		);
	const [s] = first.items;
	const allPast = isPast(s, now);
	const weekday = (date: string) => WEEKDAY_LABELS[new Date(date).getDay()];
	return (
		<div className={`${ss.day} ${allPast ? ss.dayPast : ''}`}>
			<span
				className={`${ss.dayDate} ${ss.runDate}`}
				title={`${days.length} buổi: ${weekday(first.date)} ${formatDateVN(first.date)} đến ${weekday(last.date)} ${formatDateVN(last.date)}${allPast ? ' — đã học' : ''}`}
			>
				<strong>{formatDateVN(first.date).slice(0, 5)}</strong>
				<span className={ss.runDateSep}>đến</span>
				<strong>{formatDateVN(last.date).slice(0, 5)}</strong>
				{allPast && <CheckSvg className={ss.dayCheck} />}
			</span>
			<div className={ss.dayList}>
				<div className={ss.sess}>
					<button
						type='button'
						className={ss.sessBody}
						title='Bấm để xem từng buổi'
						aria-expanded={false}
						onClick={() => setOpen(true)}
					>
						<SessionInfo
							s={s}
							count={days.length}
						/>
					</button>
					<div className={ss.sessActions}>
						<Tooltip title='Xem từng buổi'>
							<button
								type='button'
								className={styles.actionBtn}
								aria-label={`Xem từng buổi ${label}`}
								onClick={() => setOpen(true)}
							>
								<ChevDSvg />
							</button>
						</Tooltip>
					</div>
				</div>
			</div>
		</div>
	);
}

/** Các buổi của 1 ngày trong ô "Buổi học": ô ngày bên trái, mỗi buổi 1 dòng — bấm dòng để sửa. */
function SessionDay({
	d,
	date,
	items,
	now,
	onEditSession,
}: {
	d: Detail;
	date: string;
	items: ClassSession[];
	now: Date;
	onEditSession: (s: ClassSession) => void;
}) {
	const dateVN = formatDateVN(date);
	const allPast = items.every((s) => isPast(s, now));
	const today = date === localIso(now);
	return (
		<div className={`${ss.day} ${allPast ? ss.dayPast : ''} ${today ? ss.dayToday : ''}`}>
			<span
				className={ss.dayDate}
				title={allPast ? `${dateVN} — đã học` : today ? `${dateVN} — hôm nay` : dateVN}
			>
				<span>{today ? 'Hôm nay' : WEEKDAY_LABELS[new Date(date).getDay()]}</span>
				<strong>{dateVN.slice(0, 5)}</strong>
				{allPast && <CheckSvg className={ss.dayCheck} />}
			</span>
			<div className={ss.dayList}>
				{items.map((s) => (
					<div
						key={s.id}
						className={`${ss.sess} ${s.lecturer_clashes ? ss.sessWarn : ''}`}
					>
						<button
							type='button'
							className={ss.sessBody}
							title='Bấm để sửa buổi học'
							onClick={() => onEditSession(s)}
						>
							<SessionInfo s={s} />
						</button>
						<div className={ss.sessActions}>
							{/* Buổi hôm nay: điểm danh là việc chính ⇒ nút có chữ, đứng đầu (không lẫn với icon xóa) */}
							{today && (
								<Button
									size='sm'
									icon={<UserCheckSvg />}
									onClick={() => d.setAttendanceSessionId(s.id)}
								>
									Điểm danh
								</Button>
							)}
							<Tooltip title='Sửa buổi học'>
								<button
									type='button'
									className={styles.actionBtn}
									aria-label='Sửa buổi học'
									onClick={() => onEditSession(s)}
								>
									<EditSvg />
								</button>
							</Tooltip>
							{!today && (
								<Tooltip title='Điểm danh'>
									<button
										type='button'
										className={styles.actionBtn}
										aria-label='Điểm danh'
										onClick={() => d.setAttendanceSessionId(s.id)}
									>
										<UserCheckSvg />
									</button>
								</Tooltip>
							)}
							<Tooltip title='Xóa buổi học'>
								<button
									type='button'
									className={`${styles.actionBtn} ${styles.danger}`}
									aria-label='Xóa buổi học'
									disabled={d.busy}
									onClick={() => void askRemoveSession(s, d.removeSession)}
								>
									<TrashSvg />
								</button>
							</Tooltip>
						</div>
					</div>
				))}
			</div>
		</div>
	);
}

/** initial.lecturer_id: GV chính gợi ý (GV chính của bài) khi thêm buổi từ dòng bài */
type FormState =
	| { mode: 'one'; initial?: Partial<SessionForm> & { lecturer_id?: string }; session?: ClassSession }
	| { mode: 'bulk'; initial?: Partial<BulkForm> & { lecturer_id?: string } };

/** initial của FormState bỏ lecturer_id (GV chính giữ ở state `mains` của hộp thoại). */
const withoutLecturer = <T extends { lecturer_id?: string }>(x: T | undefined): Omit<T, 'lecturer_id'> | object => {
	if (!x) return {};
	const rest: Partial<T> = { ...x };
	delete rest.lecturer_id;
	return rest;
};

/** Hộp thoại thêm/sửa buổi học: 1 buổi hoặc lịch lặp theo tuần. */
function SessionFormModal({
	d,
	state,
	lessonOptions,
	allLessonOptions,
	sessionLecturers,
	mainLecturerOf,
	onAdded,
	onClose,
}: {
	d: Detail;
	state: FormState;
	/** Bài của chương trình đang lọc (không lọc: mọi bài của khóa). */
	lessonOptions: { id: string; name: string }[];
	allLessonOptions: { id: string; name: string }[];
	sessionLecturers: LecturerItem[];
	mainLecturerOf: (lessonId: string) => string;
	/** Đã thêm buổi mới (1 buổi hoặc cả lịch lặp) — không gọi khi sửa buổi */
	onAdded: () => void;
	onClose: (result?: BulkResult) => void;
}) {
	// id duy nhất cho từng ô — CfgField nối nhãn qua htmlFor
	const fieldUid = useId();
	const fid = (name: string) => `${fieldUid}-${name}`;

	const bulk = state.mode === 'bulk';
	const editing = state.mode === 'one' ? state.session : undefined;
	const [one, setOne] = useState<SessionForm>(() =>
		editing
			? {
					session_date: editing.session_date.slice(0, 10),
					start_time: editing.start_time?.slice(0, 5) ?? '',
					end_time: editing.end_time?.slice(0, 5) ?? '',
					room: editing.room ?? '',
					lesson_id: editing.subject_id ?? '',
					class_id: editing.class_id ?? '',
					session_kind: editing.session_kind ?? '',
				}
			: { ...EMPTY_SESSION, ...withoutLecturer(state.mode === 'one' ? state.initial : undefined) },
	);
	const [many, setMany] = useState<BulkForm>(() => ({
		...EMPTY_BULK,
		...withoutLecturer(state.mode === 'bulk' ? state.initial : undefined),
	}));
	// Giảng viên chính (cùng đứng lớp, nhiều người được) — người đầu lưu ở lecturer_id của buổi
	const [mains, setMains] = useState<string[]>(() =>
		editing
			? [editing.lecturer_id, ...(editing.co_lecturers ?? []).map((x) => x.id)].filter((x): x is string => !!x)
			: state.initial?.lecturer_id
				? [state.initial.lecturer_id]
				: [],
	);
	// Nhãn / bắt buộc / giới hạn / trường tùy chỉnh theo Cấu hình form
	const cfg = useFormConfig('course_session', 'admin');
	const [custom, setCustom] = useState<CustomValues>(editing?.custom ?? {});
	// Trợ giảng (đồng giảng) — chỉ ở form 1 buổi
	const [assistants, setAssistants] = useState<string[]>(() => editing?.assistants?.map((a) => a.id) ?? []);
	// Tên người đã chọn: danh sách GV chọn được, không có (GV đã nghỉ) thì lấy tên đang lưu ở buổi
	const personName = (id: string) =>
		sessionLecturers.find((l) => l.id === id)?.name ??
		[
			...(editing?.lecturer_id ? [{ id: editing.lecturer_id, name: editing.lecturer_name ?? id }] : []),
			...(editing?.co_lecturers ?? []),
			...(editing?.assistants ?? []),
		].find((a) => a.id === id)?.name ??
		id;
	const [errors, setErrors] = useState<Record<string, string>>({});
	const dirty = useFormDirty(one, many, custom, assistants, mains);
	const [lecturerId = '', ...coLecturerIds] = mains;
	const addMain = (id: string) => {
		if (!id) return;
		setMains((xs) => (xs.includes(id) ? xs : [...xs, id]));
		// Trợ giảng được chọn làm GV chính ⇒ bỏ khỏi trợ giảng
		setAssistants((xs) => xs.filter((x) => x !== id));
		setErrors((er) => (er.lecturer_id ? { ...er, lecturer_id: '' } : er));
	};
	// Phần chung 2 chế độ (giờ, phòng, bài, LT/TH, GV) đọc/ghi qua 1 bộ hàm
	const f = bulk ? many : one;
	const set = (patch: Partial<SessionForm & BulkForm>) => {
		if (bulk) setMany((x) => ({ ...x, ...patch }));
		else setOne((x) => ({ ...x, ...patch }));
		const keys = Object.keys(patch).map((k) => (k === 'lesson_id' ? 'subject_id' : k));
		setErrors((er) => (keys.some((k) => er[k]) ? { ...er, ...Object.fromEntries(keys.map((k) => [k, ''])) } : er));
	};
	const valid = bulk ? !!many.start_date && !!many.end_date && many.weekdays.length > 0 : !!one.session_date;
	// Lớp chọn được: chương trình có nhiều lớp (mở thêm lớp) và chứa bài đang chọn (chưa chọn bài: mọi chương trình)
	const classChoices = d.programLinks
		.filter((p) => p.class_rule && (p.classes?.length ?? 0) > 1)
		.filter((p) => !f.lesson_id || d.courseLessons.some((l) => l.id === f.lesson_id && (l.program_ids ?? '').split(',').includes(p.program_id)))
		.flatMap((p) => p.classes.map((k) => ({ id: k.id, name: classLabel(p, k), opened: !!k.class_opened_at })));
	// Buổi đang sửa thuộc bài ngoài chương trình đang lọc ⇒ vẫn giữ bài đó trong danh sách chọn
	const lessonChoices =
		f.lesson_id && !lessonOptions.some((l) => l.id === f.lesson_id)
			? [...lessonOptions, ...allLessonOptions.filter((l) => l.id === f.lesson_id)]
			: lessonOptions;

	const submit = async () => {
		// Xếp lịch nhiều buổi không có ô "Ngày học"
		const values = {
			...(bulk ? {} : { session_date: one.session_date }),
			start_time: f.start_time,
			end_time: f.end_time,
			room: f.room,
			subject_id: f.lesson_id,
			lecturer_id: lecturerId,
			session_kind: f.session_kind,
		};
		const errs = cfg.validate(values, custom, { mode: editing ? 'edit' : 'create' });
		setErrors(errs);
		if (Object.values(errs).some(Boolean)) return;
		const extra = { custom, form_variant: 'admin' as const };
		if (bulk) {
			const { lesson_id, session_kind, class_id, ...rest } = many;
			const result = await d.createSessionsBulk({
				...rest,
				lecturer_id: lecturerId || undefined,
				co_lecturer_ids: coLecturerIds,
				subject_id: lesson_id || undefined,
				class_id: class_id || undefined,
				session_kind: session_kind || undefined,
				...extra,
			});
			if (result) {
				onClose(result);
				if (result.created) onAdded();
			}
			return;
		}
		if (editing) {
			// Gửi chuỗi rỗng để xóa giá trị cũ (backend lưu NULL)
			const ok = await d.updateSession(editing.id, {
				session_date: one.session_date,
				start_time: one.start_time,
				end_time: one.end_time,
				room: one.room,
				subject_id: one.lesson_id,
				class_id: one.class_id,
				lecturer_id: lecturerId,
				co_lecturer_ids: coLecturerIds,
				session_kind: one.session_kind,
				assistant_ids: assistants.filter((id) => !mains.includes(id)),
				...extra,
			});
			if (ok) onClose();
			return;
		}
		const ok = await d.createSession({
			session_date: one.session_date,
			start_time: one.start_time || undefined,
			end_time: one.end_time || undefined,
			room: one.room || undefined,
			subject_id: one.lesson_id || undefined,
			class_id: one.class_id || undefined,
			lecturer_id: lecturerId || undefined,
			co_lecturer_ids: coLecturerIds,
			session_kind: one.session_kind || undefined,
			assistant_ids: assistants.filter((id) => !mains.includes(id)),
			...extra,
		});
		if (ok) {
			onClose();
			onAdded();
		}
	};

	return (
		<Modal
			open
			onClose={() => onClose()}
			dirty={dirty}
			title={bulk ? 'Tạo lịch lặp theo tuần' : editing ? 'Sửa buổi học' : 'Thêm buổi học'}
			icon={<CalendarSvg />}
			size='md'
			bodyClassName={m.stack}
			footer={
				<ModalActions
					onCancel={() => onClose()}
					onConfirm={() => void submit()}
					loading={d.busy}
					disabled={!valid}
					confirmLabel={bulk ? 'Tạo lịch' : editing ? 'Lưu buổi học' : 'Thêm buổi học'}
				/>
			}
		>
			{d.error && <div className={m.error}>{d.error}</div>}
			{bulk ? (
				<>
					<div className={m.formRow}>
						<FormField
							label='Từ ngày'
							required
						>
							<DatePicker value={many.start_date} onChange={(v) => set({ start_date: v })} />
						</FormField>
						<FormField
							label='Đến ngày'
							required
						>
							<DatePicker value={many.end_date} min={many.start_date || undefined} onChange={(v) => set({ end_date: v })} />
						</FormField>
					</div>
					<FormField
						label='Các thứ trong tuần'
						help='Tạo các buổi vào những thứ đã chọn trong khoảng ngày — bỏ qua buổi trùng lịch.'
						required
					>
						<div className={ss.weekdays}>
							{WEEKDAY_LABELS.map((label, idx) => {
								const on = many.weekdays.includes(idx);
								return (
									<button
										key={idx}
										type='button'
										aria-pressed={on}
										className={`${ss.weekday} ${on ? ss.weekdayOn : ''}`}
										onClick={() =>
											set({ weekdays: on ? many.weekdays.filter((w) => w !== idx) : [...many.weekdays, idx] })
										}
									>
										{label}
									</button>
								);
							})}
						</div>
					</FormField>
				</>
			) : (
				<CfgField
					cfg={cfg}
					name='session_date' htmlFor={fid('session_date')}
					error={errors.session_date}
					label='Ngày học'
					required
				>
					<DatePicker id={fid('session_date')} aria-invalid={!!errors.session_date || undefined} value={one.session_date} onChange={(v) => set({ session_date: v })} />
				</CfgField>
			)}
			<div className={m.formRow}>
				<CfgField cfg={cfg} name='start_time' htmlFor={fid('start_time')} error={errors.start_time} label='Giờ bắt đầu'>
					<TimePicker id={fid('start_time')} aria-invalid={!!errors.start_time || undefined}
						value={f.start_time}
						onChange={(v) => set({ start_time: v })}
					/>
				</CfgField>
				<CfgField cfg={cfg} name='end_time' htmlFor={fid('end_time')} error={errors.end_time} label='Giờ kết thúc'>
					<TimePicker id={fid('end_time')} aria-invalid={!!errors.end_time || undefined}
						value={f.end_time}
						onChange={(v) => set({ end_time: v })}
					/>
				</CfgField>
			</div>
			<CfgField cfg={cfg} name='subject_id' htmlFor={fid('subject_id')} error={errors.subject_id} label='Bài học'>
				<select id={fid('subject_id')} aria-invalid={!!errors.subject_id || undefined}
					className={m.formInput}
					value={f.lesson_id}
					onChange={(e) => {
						// Giữ lớp đã chọn nếu bài mới vẫn thuộc chương trình của lớp đó
						const classProgram = d.programLinks.find((p) => p.classes?.some((k) => k.id === f.class_id));
						const keepClass =
							!!classProgram &&
							(!e.target.value ||
								d.courseLessons.some(
									(l) => l.id === e.target.value && (l.program_ids ?? '').split(',').includes(classProgram.program_id),
								));
						set({ lesson_id: e.target.value, class_id: keepClass ? f.class_id : '' });
						// Chưa chọn ai / mới 1 người ⇒ đổi theo GV chính của bài; đã chọn nhiều người thì giữ
						const suggested = mainLecturerOf(e.target.value);
						if (suggested && mains.length <= 1) setMains([suggested]);
					}}
				>
					<option value=''>-- Chọn bài học --</option>
					{lessonChoices.map((l) => (
						<option
							key={l.id}
							value={l.id}
						>
							{l.name}
						</option>
					))}
				</select>
			</CfgField>
			{(classChoices.length > 0 || f.class_id) && (
				<FormField label='Lớp'>
					<select className={m.formInput} value={f.class_id} onChange={(e) => set({ class_id: e.target.value })}>
						<option value=''>Chung mọi lớp</option>
						{classChoices.map((k) => (
							<option key={k.id} value={k.id}>
								{k.name}
								{k.opened ? '' : ' (chưa mở)'}
							</option>
						))}
					</select>
				</FormField>
			)}
			{/* Giảng viên 1 hàng riêng, rộng bằng hộp thoại: tên kèm chuyên khoa dài, đọc không bị xuống dòng */}
			<CfgField cfg={cfg} name='lecturer_id' error={errors.lecturer_id} label='Giảng viên chính'>
				{mains.length > 0 && (
					<div className={`${styles.chipList} ${ss.assistantChips}`}>
						{mains.map((id) => (
							<span
								key={id}
								className={styles.chip}
							>
								<strong>{personName(id)}</strong>
								<button
									type='button'
									className={styles.chipRemove}
									title='Bỏ giảng viên chính'
									aria-label={`Bỏ giảng viên chính ${personName(id)}`}
									onClick={() => setMains((xs) => xs.filter((x) => x !== id))}
								>
									<XSvg />
								</button>
							</span>
						))}
					</div>
				)}
				<LecturerSelect
					lecturers={sessionLecturers.filter((l) => !mains.includes(l.id))}
					value=''
					placeholder={mains.length ? '-- Thêm giảng viên chính --' : '-- Chọn giảng viên --'}
					onChange={addMain}
				/>
			</CfgField>
			{!bulk && (
				<FormField label='Trợ giảng (cùng dạy buổi này)'>
					{assistants.length > 0 && (
						<div className={`${styles.chipList} ${ss.assistantChips}`}>
							{assistants.map((id) => (
								<span
									key={id}
									className={styles.chip}
								>
									<strong>{personName(id)}</strong>
									<button
										type='button'
										className={styles.chipRemove}
										title='Bỏ trợ giảng'
										aria-label={`Bỏ trợ giảng ${personName(id)}`}
										onClick={() => setAssistants((xs) => xs.filter((x) => x !== id))}
									>
										<XSvg />
									</button>
								</span>
							))}
						</div>
					)}
					<LecturerSelect
						lecturers={sessionLecturers.filter((l) => !mains.includes(l.id) && !assistants.includes(l.id))}
						value=''
						placeholder='-- Thêm trợ giảng --'
						onChange={(id) => id && setAssistants((xs) => [...xs, id])}
					/>
				</FormField>
			)}
			<div className={m.formRow}>
				<CfgField cfg={cfg} name='session_kind' error={errors.session_kind} label='Loại buổi'>
					{kindSelect(f.session_kind, (session_kind) => set({ session_kind }), m.formInput, allowedOptions(cfg, 'session_kind', KIND_OPTIONS))}
				</CfgField>
				<CfgField cfg={cfg} name='room' error={errors.room} label='Phòng học'>
					<VenueSelect
						scope='training'
						includeOthers
						className={m.formInput}
						placeholder='-- Chọn phòng học --'
						value={f.room}
						onChange={(room) => set({ room })}
					/>
				</CfgField>
			</div>
			<CustomFields
				cfg={cfg}
				value={custom}
				onChange={setCustom}
				errors={errors}
				sectionClassName={m.formSectionTitle}
				inputClassName={m.formInput}
			/>
		</Modal>
	);
}

/** Bước "Bài học & lịch học": 1 bảng theo bài học — ngày học (buổi học, điểm danh) và giảng viên cùng chỗ.
 *  `scopeProgramId`: đang làm việc trong 1 chương trình — chỉ bài của chương trình đó, ẩn bộ lọc chương trình. */
export function SessionsTab({
	d,
	scopeProgramId,
	courseName,
}: {
	d: Detail;
	scopeProgramId?: string;
	courseName?: string;
}) {
	const [newLecturerId, setNewLecturerId] = useState('');
	// Khóa chưa có bài (chưa gắn chương trình) ⇒ chọn từ mọi bài học — tải lúc đó mới cần
	const needAllLessons = !d.loading && d.courseLessons.length === 0;
	const { ensureAllLessons } = d;
	useEffect(() => {
		if (needAllLessons) ensureAllLessons();
	}, [needAllLessons, ensureAllLessons]);
	const [form, setForm] = useState<FormState | null>(null);
	const [bulkResult, setBulkResult] = useState<BulkResult | null>(null);
	const [importing, setImporting] = useState(false);
	const [imported, setImported] = useState(false);
	// Duyệt CME giảng viên: tự hiện sau khi thêm lịch nếu có người chưa duyệt / số tiết đã đổi
	const canApproveCme = usePermission().has('cme_records:manage');
	const [cmePlan, setCmePlan] = useState<LecturerCmePlan | null>(null);
	const openCme = async (auto: boolean) => {
		if (!canApproveCme) return;
		try {
			const plan = await getLecturerCmePlan(d.courseId);
			if (auto && !plan.rows.some((r) => r.status !== 'approved')) return;
			setCmePlan(plan);
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Không tải được CME giảng viên');
		}
	};
	// Lọc theo chương trình (?program=, dùng chung với tab Học viên) — khóa nhiều chương trình mới hiện.
	const [params, setParams] = useSearchParams();
	const multiProgram = d.programLinks.length > 1;
	const programParam = params.get('program');
	const programFilter =
		scopeProgramId ??
		(multiProgram && d.programLinks.some((l) => l.program_id === programParam) ? programParam : null);
	const programsOf = (l: CourseLesson) => (l.program_ids ?? '').split(',');
	const lessons =
		programFilter === null ? d.courseLessons : d.courseLessons.filter((l) => programsOf(l).includes(programFilter));
	// Mốc "bây giờ" để chia buổi đã học / chưa học — lấy lúc mở tab.
	const [now] = useState(() => new Date());
	const [statusFilter, setStatusFilter] = useState<LessonStatus | null>(null);
	const setProgramFilter = (v: string | null) => {
		setParams(
			(p) => {
				if (v === null) p.delete('program');
				else p.set('program', v);
				p.delete('class');
				return p;
			},
			{ replace: true },
		);
		setStatusFilter(null);
		lessonPg.setPage(1);
	};
	// Lọc theo lớp (?class=số lớp, dùng chung với tab Học viên) — chương trình đang xem có từ 2 lớp.
	// Lớp đang chọn: buổi riêng của lớp đó + buổi chung (không gắn lớp).
	const focusProgram =
		programFilter !== null
			? d.programLinks.find((p) => p.program_id === programFilter)
			: d.programLinks.length === 1
				? d.programLinks[0]
				: undefined;
	const programClasses = focusProgram?.class_rule && (focusProgram.classes?.length ?? 0) > 1 ? focusProgram.classes! : [];
	const classFilter = programClasses.find((k) => String(k.class_no) === params.get('class')) ?? null;
	const setClassFilter = (classNo: number | null) => {
		setParams(
			(p) => {
				if (classNo === null) p.delete('class');
				else p.set('class', String(classNo));
				return p;
			},
			{ replace: true },
		);
		setStatusFilter(null);
		lessonPg.setPage(1);
	};
	const sessions = classFilter ? d.sessions.filter((s) => !s.class_id || s.class_id === classFilter.id) : d.sessions;
	// Đang xem 1 lớp ⇒ buổi thêm mới mặc định thuộc lớp đó
	const classInitial = classFilter ? { class_id: classFilter.id } : undefined;
	const programOptions = d.programLinks.map((p) => ({
		id: p.program_id,
		name: `${p.program_code ? `${p.program_code} — ${p.program_name}` : p.program_name} (${
			d.courseLessons.filter((l) => programsOf(l).includes(p.program_id)).length
		} bài)`,
	}));

	// GV chọn ở buổi học (cả nhân viên có CCHN — hệ thống tự tạo hồ sơ GV); GV đã dạy khóa lên đầu
	const assignedIds = new Set(d.assignments.map((a) => a.lecturer_id));
	const sessionLecturers = [
		...d.lecturers.filter((l) => assignedIds.has(l.id)),
		...d.lecturers.filter((l) => !assignedIds.has(l.id)),
	];
	// Bài học chọn cho buổi: bài của khóa; khóa chưa gắn chương trình thì mọi bài
	const allLessonOptions = d.courseLessons.length
		? d.courseLessons.map((l) => ({ id: l.id, name: lessonLabel(l) }))
		: d.lessons;
	const lessonOptions =
		programFilter === null ? allLessonOptions : lessons.map((l) => ({ id: l.id, name: lessonLabel(l) }));
	const courseLessonIds = new Set(d.courseLessons.map((l) => l.id));
	// Phân công cả khóa + phân công cũ theo bài không còn trong chương trình của khóa
	const otherAssignments = d.assignments.filter((a) => !a.subject_id || !courseLessonIds.has(a.subject_id));
	// Chọn bài → tự điền GV đang dạy bài đó (GV chính tự suy ra từ các buổi; vẫn đổi được)
	const mainLecturerOf = (lessonId: string) =>
		d.assignments.find((a) => a.subject_id === lessonId && a.role === 'main')?.lecturer_id ?? '';

	// Buổi theo bài hiện ngay trên dòng bài; buổi chưa gắn bài của khóa liệt kê riêng bên dưới
	const sessionsOf = new Map<string, ClassSession[]>();
	const looseSessions: ClassSession[] = [];
	for (const s of sessions) {
		if (s.subject_id && courseLessonIds.has(s.subject_id)) {
			sessionsOf.set(s.subject_id, [...(sessionsOf.get(s.subject_id) ?? []), s]);
		} else looseSessions.push(s);
	}
	const statusOf = new Map(lessons.map((l) => [l.id, lessonProgress(sessionsOf.get(l.id) ?? [], now).status]));
	const statusCount = (st: LessonStatus) => lessons.filter((l) => statusOf.get(l.id) === st).length;
	const shownLessons = statusFilter === null ? lessons : lessons.filter((l) => statusOf.get(l.id) === statusFilter);
	const lessonPg = useClientPaging(shownLessons);
	const doneCount = statusCount('done');
	const pastSessions = sessions.filter((x) => isPast(x, now)).length;
	// Đang lọc chương trình: buổi của các bài thuộc chương trình đó + buổi chưa gắn bài (chung cả khóa)
	const sessionCount =
		programFilter === null
			? sessions.length
			: lessons.reduce((n, l) => n + (sessionsOf.get(l.id)?.length ?? 0), looseSessions.length);

	// Nhóm buổi theo tháng cho dễ dò
	const months: { month: string; items: ClassSession[] }[] = [];
	for (const s of looseSessions) {
		const mo = monthOf(s.session_date);
		const last = months[months.length - 1];
		if (last?.month === mo) last.items.push(s);
		else months.push({ month: mo, items: [s] });
	}

	return (
		<>
			<div className={ss.head}>
				<div className={ss.stats}>
					<span className={ss.progress}>
						<span
							className={ss.progressBar}
							aria-hidden
						>
							<span style={{ width: `${lessons.length ? (doneCount / lessons.length) * 100 : 0}%` }} />
						</span>
						<strong>{doneCount}</strong>/{lessons.length} bài đã học
					</span>
					<span>
						<strong>{lessons.length - statusCount('none')}</strong>/{lessons.length} bài đã xếp lịch
					</span>
					<span>
						<strong>{sessionCount}</strong> buổi học
						{programFilter === null && pastSessions > 0 && ` (${pastSessions} buổi đã diễn ra)`}
					</span>
				</div>
				<TableTools
					className={ss.actions}
					items={[
						{
							key: 'import',
							label: 'Nhập giảng viên (Excel)',
							hint: 'Phân công giảng viên cho các bài từ file Excel',
							icon: <UploadSvg />,
							onClick: () => setImporting(true),
						},
						{
							key: 'bulk',
							label: 'Tạo lịch lặp theo tuần',
							hint: 'Sinh nhiều buổi học theo thứ trong tuần, bỏ qua buổi trùng lịch',
							icon: <CalendarSvg />,
							onClick: () => setForm({ mode: 'bulk', initial: classInitial }),
						},
						...(canApproveCme
							? [
									{
										key: 'cme',
										label: 'Duyệt CME giảng viên',
										hint: 'Số tiết và tín chỉ CME dự kiến của từng giảng viên theo lịch',
										icon: <CheckSvg />,
										onClick: () => void openCme(false),
									},
								]
							: []),
					]}
					primary={
						<Button
							icon={<PlusSvg />}
							onClick={() => setForm({ mode: 'one', initial: classInitial })}
						>
							Thêm buổi học
						</Button>
					}
				/>
			</div>

			{bulkResult && (
				<div className={ss.note}>
					Đã tạo {bulkResult.created} buổi
					{bulkResult.skipped ? `, bỏ qua ${bulkResult.skipped} buổi trùng lịch` : ''}
					{bulkResult.skipped_holidays?.length
						? `, bỏ ${bulkResult.skipped_holidays.length} ngày nghỉ lễ (${bulkResult.skipped_holidays.map(formatDateVN).join(', ')}) — lớp vẫn học ngày đó thì thêm buổi riêng`
						: ''}
					.
				</div>
			)}

			<div className={`${tbl.tableCard} ${styles.panelTable}`}>
				<div className={tbl.tableHeader}>
					<div className={tbl.tableHeaderLeft}>
						{/* Đếm đúng số bài đang hiện trên bảng (sau lọc chương trình / tiến độ); cả khóa ghi rõ chữ */}
						<span
							className={tbl.tableCount}
							title={[
								`Đang hiện ${shownLessons.length} bài`,
								programFilter !== null && `${lessons.length} bài thuộc chương trình đang chọn`,
								statusFilter !== null && `lọc theo "${LESSON_STATUS[statusFilter].label}"`,
								`cả khóa có ${d.courseLessons.length} bài`,
							]
								.filter(Boolean)
								.join(' · ')}
						>
							{shownLessons.length} bài
							{programFilter !== null && ` · cả khóa ${d.courseLessons.length}`}
						</span>
					</div>
					{lessons.length > 0 && (
						<div
							className={ss.statusTabs}
							role='tablist'
							aria-label='Lọc bài theo tiến độ'
						>
							{([null, ...STATUS_ORDER] as const).map((st) => (
								<button
									key={st ?? 'all'}
									type='button'
									role='tab'
									aria-selected={statusFilter === st}
									className={`${ss.statusTab} ${statusFilter === st ? ss.statusTabOn : ''}`}
									onClick={() => {
										setStatusFilter(st);
										lessonPg.setPage(1);
									}}
								>
									{st && <span className={`${ss.statusDot} ${ss[`dot_${st}`]}`} />}
									{st ? LESSON_STATUS[st].label : 'Tất cả'}
									<span className={ss.statusCount}>{st ? statusCount(st) : lessons.length}</span>
								</button>
							))}
						</div>
					)}
					{programClasses.length > 0 && (
						<div
							className={ss.statusTabs}
							role='tablist'
							aria-label='Lọc lịch theo lớp'
						>
							{[null, ...programClasses].map((k) => (
								<button
									key={k?.id ?? 'all'}
									type='button'
									role='tab'
									aria-selected={classFilter?.id === k?.id}
									className={`${ss.statusTab} ${classFilter?.id === k?.id ? ss.statusTabOn : ''}`}
									title={k ? `Buổi riêng của lớp ${k.class_no} và buổi chung của mọi lớp` : 'Mọi buổi của mọi lớp'}
									onClick={() => setClassFilter(k?.class_no ?? null)}
								>
									{k ? `Lớp ${k.class_no}` : 'Tất cả lớp'}
								</button>
							))}
						</div>
					)}
					{multiProgram && !scopeProgramId && (
						<div className={tbl.tableControls}>
							<ProgramFilter
								options={programOptions}
								value={programFilter}
								onChange={setProgramFilter}
								allLabel={`Tất cả chương trình (${d.courseLessons.length} bài)`}
							/>
						</div>
					)}
				</div>
				<div className={tbl.tableWrap}>
					<table className={tbl.table}>
						<thead>
							<tr>
								<th className={`${tbl.th} ${tbl.thIdx}`}>STT</th>
								<th className={tbl.th}>Bài học</th>
								<th className={tbl.th}>Tiến độ</th>
								<th className={tbl.th}>Buổi học (ngày · giờ · giảng viên · phòng)</th>
							</tr>
						</thead>
						<tbody>
							{shownLessons.length === 0 ? (
								<tr>
									<td
										className={tbl.td}
										colSpan={4}
									>
										<div className={styles.subEmpty}>
											{lessons.length
												? `Không có bài nào “${statusFilter ? LESSON_STATUS[statusFilter].label : ''}”.`
												: d.courseLessons.length
												? 'Chương trình này chưa có bài học — thêm bài ở mục Chương trình & bài học.'
												: 'Khóa chưa có bài học — chọn chương trình đào tạo cho khóa để xếp lịch và phân công giảng viên theo bài.'}
										</div>
									</td>
								</tr>
							) : (
								lessonPg.paged.map((l, i) => (
									<LessonRow
										key={l.id}
										d={d}
										lesson={l}
										index={lessonPg.offset + i + 1}
										sessions={sessionsOf.get(l.id) ?? []}
										now={now}
										onAddSession={() =>
											setForm({
													mode: 'one',
													initial: { lesson_id: l.id, lecturer_id: mainLecturerOf(l.id), ...classInitial },
												})
										}
										onEditSession={(session) => setForm({ mode: 'one', session })}
									/>
								))
							)}
						</tbody>
					</table>
				</div>
				<Pagination
					{...lessonPg.pagination}
					itemLabel='bài'
				/>
			</div>

			{(looseSessions.length > 0 || d.courseLessons.length === 0) && (
				<>
					<div className={styles.sectionTitle}>
						{d.courseLessons.length ? 'Buổi học chưa gắn bài' : 'Buổi học'}
						{scopeProgramId && d.courseLessons.length ? ' (chung cả khóa)' : ''}{' '}
						<span className={styles.sectionCount}>{looseSessions.length}</span>
					</div>
					{looseSessions.length === 0 ? (
						<EmptyState
							icon={<CalendarSvg />}
							title='Chưa có buổi học nào'
							desc='Thêm từng buổi hoặc tạo lịch lặp theo tuần.'
						/>
					) : (
						months.map((g) => (
							<div
								key={g.month}
								className={ss.month}
							>
								<div className={ss.monthTitle}>
									{g.month} <span>{g.items.length} buổi</span>
								</div>
								<div className={ss.list}>
									{g.items.map((s) => {
										const dt = new Date(s.session_date);
										return (
											<div
												key={s.id}
												className={ss.row}
											>
												<span className={ss.date}>
													<span>{WEEKDAY_LABELS[dt.getDay()]}</span>
													<strong>{formatDateVN(s.session_date).slice(0, 5)}</strong>
												</span>
												<div className={ss.main}>
													<div className={ss.title}>
														<span>{s.subject_name ?? 'Chưa gán bài học'}</span>
														{s.class_no != null && <Badge tone='gray'>Lớp {s.class_no}</Badge>}
														{s.session_kind && (
															<Badge tone='gray'>
																{SESSION_KIND_LABEL[s.session_kind]}
															</Badge>
														)}
													</div>
													<div className={ss.meta}>
														<span>{timeText(s)}</span>
														<span>{s.room ?? 'Chưa gán phòng'}</span>
														<span>{mainNames(s) ?? 'Chưa gán giảng viên'}</span>
														{s.lecturer_clashes && (
															<Badge
																tone='amber'
																dot
															>
																Trùng lịch GV
															</Badge>
														)}
													</div>
													{s.lecturer_clashes && (
														<div className={ss.sessClash}>Trùng với: {s.lecturer_clashes}</div>
													)}
												</div>
												<div className={ss.rowActions}>
													<Button
														size='sm'
														variant='secondary'
														onClick={() => setForm({ mode: 'one', session: s })} icon={<EditSvg />}
													>
														Sửa
													</Button>
													<Button
														size='sm'
														variant='secondary'
														icon={<CheckSvg />}
														onClick={() => d.setAttendanceSessionId(s.id)}
													>
														Điểm danh
													</Button>
													<button type='button'
														className={styles.actionBtn}
														title='Xóa buổi học'
														aria-label={`Xóa buổi học ${s.subject_name ?? ''} ngày ${formatDateVN(s.session_date)}`}
														disabled={d.busy}
														onClick={() => void askRemoveSession(s, d.removeSession)}
													>
														<TrashSvg />
													</button>
												</div>
											</div>
										);
									})}
								</div>
							</div>
						))
					)}
				</>
			)}

			<div className={styles.sectionTitle}>Giảng viên phụ trách chung</div>
			<div className={styles.subToolbar}>
				<LecturerSelect
					className={styles.subSearch}
					lecturers={d.lecturers}
					value={newLecturerId}
					placeholder='-- Chọn giảng viên --'
					onChange={setNewLecturerId}
				/>
				<button type='button'
					className={styles.btnGhost}
					disabled={!newLecturerId || d.busy}
					onClick={() => {
						d.assignLecturer({ lecturer_id: newLecturerId });
						setNewLecturerId('');
					}}
				>
					<PlusSvg /> Phân công cả khóa
				</button>
			</div>
			{otherAssignments.length === 0 ? (
				<div className={styles.subEmpty}>Chưa phân công giảng viên phụ trách chung.</div>
			) : (
				<div className={styles.chipList}>
					{otherAssignments.map((a) => (
						<span
							key={a.id}
							className={styles.chip}
						>
							<strong>{a.lecturer_name}</strong>
							{a.subject_name && <span className={styles.chipMeta}>· {a.subject_name}</span>}
							<button type='button'
								className={styles.chipRemove}
								title='Gỡ phân công'
								aria-label={`Gỡ phân công giảng viên ${a.lecturer_name}`}
								disabled={d.busy}
								onClick={() => d.removeAssignment(a.id)}
							>
								<XSvg />
							</button>
						</span>
					))}
				</div>
			)}

			{importing && (
				<SessionLecturerImportModal
					courseId={d.courseId}
					courseName={courseName}
					programName={
						(programFilter
							? d.programLinks.find((p) => p.program_id === programFilter)
							: d.programLinks.length === 1
							? d.programLinks[0]
							: undefined
						)?.program_name
					}
					programId={programFilter}
					onClose={() => {
						setImporting(false);
						if (imported) void openCme(true);
						setImported(false);
					}}
					onImported={() => {
						setImported(true);
						void d.reload();
						d.reloadLecturers();
					}}
				/>
			)}

			{form && (
				<SessionFormModal
					d={d}
					state={form}
					lessonOptions={lessonOptions}
					allLessonOptions={allLessonOptions}
					sessionLecturers={sessionLecturers}
					mainLecturerOf={mainLecturerOf}
					onAdded={() => void openCme(true)}
					onClose={(result) => {
						setForm(null);
						if (result) setBulkResult(result);
					}}
				/>
			)}

			{cmePlan && (
				<LecturerCmeModal
					courseId={d.courseId}
					courseName={courseName}
					plan={cmePlan}
					onClose={() => setCmePlan(null)}
				/>
			)}
		</>
	);
}

