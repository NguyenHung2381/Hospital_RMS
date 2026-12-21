import { useCallback, useEffect, useMemo, useState } from 'react';
import { DndContext, type DragEndEvent, PointerSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { EditSvg, LinkSvg, MoreVSvg, PlusSvg, TrashSvg, UploadSvg, WarnSvg } from '@/assets/icons';
import { useRowSelection } from '@/shared/hooks/useRowSelection';
import { BulkButton, SelectCheckbox } from '@/shared/components/Table/RowSelect';
import { getLessonOptions, getLessons, linkLessons, reorderLessons, unlinkLesson, type LessonOption } from '../api/trainingProgramApi';
import {
	durationDays,
	formatDuration,
	LESSON_KIND_LABEL,
	type ProgramLessonLecturer,
	type ProgramLessonLink,
	type TrainingProgram,
} from '../types/trainingProgram.type';
import { LessonLecturerImportModal } from './LessonLecturerImportModal';
import { LessonFormModal } from './LessonFormModal';
import { getLessonIssues, LESSON_ISSUE_LABEL, lessonNumbers, type LessonIssue, parseObjectives } from '../utils/lessonReview';
import styles from '../pages/TrainingPrograms.module.css';
import css from './ProgramLessonsPanel.module.css';

// "Giảng viên: A" / "GV phụ: B, C" — nhóm nào không có người thì bỏ
const lecturerGroups = (lecturers: ProgramLessonLecturer[]) =>
	[
		{ label: 'Giảng viên', role: 'main' },
		{ label: 'GV phụ', role: 'assistant' },
	]
		.map((g) => ({
			label: g.label,
			names: lecturers
				.filter((l) => l.role === g.role)
				.map((l) => l.full_name)
				.join(', '),
		}))
		.filter((g) => g.names);

// Tổng số tiết riêng của từng giảng viên trong chương trình: cộng tổng tiết mọi bài người đó
// dạy, dù là giảng viên chính hay phụ (mỗi người tính đủ tiết của bài). Vòng thực hành không
// có tiết nên bỏ qua.
const lecturerHourTotals = (links: ProgramLessonLink[]) => {
	const totals = new Map<string, { id: string; name: string; hours: number; lessons: number }>();
	for (const link of links) {
		if (link.lesson_kind === 'rotation') continue;
		// 1 người ghi 2 lần ở cùng bài (chính lẫn phụ) vẫn chỉ tính 1 lần
		const seen = new Set<string>();
		for (const l of link.lecturers ?? []) {
			if (seen.has(l.lecturer_id)) continue;
			seen.add(l.lecturer_id);
			const t = totals.get(l.lecturer_id) ?? { id: l.lecturer_id, name: l.full_name, hours: 0, lessons: 0 };
			t.hours += Number(link.total_hours) || 0;
			t.lessons += 1;
			totals.set(l.lecturer_id, t);
		}
	}
	return [...totals.values()].sort((a, b) => b.hours - a.hours || a.name.localeCompare(b.name, 'vi'));
};

function LessonObjectives({ text }: { text: string }) {
	const [open, setOpen] = useState(false);
	const parsed = useMemo(() => parseObjectives(text), [text]);
	const { intro, items } = parsed;
	if (!intro && !items.length) return null;

	// Danh sách dài: hiện 2 ý đầu; đoạn văn dài: kẹp 3 dòng
	const COLLAPSED_ITEMS = 2;
	const longList = items.length > COLLAPSED_ITEMS + 1;
	const longText = !items.length && intro.length > 220;
	const collapsible = longList || longText;
	const shown = longList && !open ? items.slice(0, COLLAPSED_ITEMS) : items;

	return (
		<div className={css.objectives}>
			{intro && <p className={`${css.objIntro} ${longText && !open ? css.objClamp : ''}`}>{intro}</p>}
			{shown.length > 0 && (
				<ol className={css.objList}>
					{shown.map((it, i) => (
						<li key={i}>
							<span className={css.objNum}>{it.label}</span>
							<span>{it.text}</span>
						</li>
					))}
				</ol>
			)}
			{collapsible && (
				<button
					type='button'
					className={css.more}
					aria-expanded={open}
					onClick={() => setOpen((v) => !v)}
				>
					{open ? 'Thu gọn' : longList ? `Xem thêm ${items.length - COLLAPSED_ITEMS} ý` : 'Xem thêm'}
				</button>
			)}
		</div>
	);
}

function Stat({ label, value, warn }: { label: string; value: number; warn?: boolean }) {
	return (
		<div className={`${css.stat} ${warn ? css.statWarn : value === 0 ? css.statZero : ''}`}>
			<dt>{label}</dt>
			<dd>{value.toLocaleString('vi-VN')}</dd>
		</div>
	);
}

function SortableLessonRow({
	link,
	position,
	busy,
	creditsInUse,
	onEdit,
	onUnlink,
}: {
	link: ProgramLessonLink;
	/** Thứ tự hiện tại trong chương trình, đếm từ 1 */
	position: number;
	busy: boolean;
	creditsInUse: boolean;
	onEdit: () => void;
	onUnlink: () => void;
}) {
	const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: link.id });
	const style = {
		transform: CSS.Transform.toString(transform),
		transition,
		opacity: isDragging ? 0.6 : 1,
	};
	const isRotation = link.lesson_kind === 'rotation';
	const n = lessonNumbers(link);
	const issues = getLessonIssues(link, { creditsInUse });
	const has = (i: LessonIssue) => issues.includes(i);

	return (
		<div
			ref={setNodeRef}
			style={style}
			className={`${css.row} ${issues.length ? css.rowWarn : ''}`}
		>
			<span
				className={css.handle}
				title='Kéo để sắp xếp'
				aria-label={`Kéo để sắp xếp bài học ${link.title}`}
				{...attributes}
				{...listeners}
			>
				<MoreVSvg />
			</span>
			<span
				className={css.position}
				title={`Bài thứ ${position}`}
				aria-label={`Bài thứ ${position}`}
			>
				{position}
			</span>
			<div className={css.main}>
				<div className={css.titleLine}>
					{link.code && <span className={css.code}>{link.code}</span>}
					<span className={css.title}>{link.title}</span>
					{!link.is_active && <span className={css.inactive}>Ngừng hoạt động</span>}
				</div>

				{isRotation ? (
					<div className={css.metaText}>
						{LESSON_KIND_LABEL.rotation}
						{link.duration_value != null && ` · ${formatDuration(link.duration_value, link.duration_unit)}`}
						{link.department_names &&
							` · ${link.allow_split ? 'chia thời gian cho các khoa' : 'chọn 1 khoa'}: ${link.department_names}`}
					</div>
				) : (
					<dl
						className={css.stats}
						aria-label='Số tiết và tín chỉ'
					>
						<Stat
							label='LT'
							value={n.theory}
							warn={has('no_hours')}
						/>
						<span
							className={css.op}
							aria-hidden
						>
							+
						</span>
						<Stat
							label='TH'
							value={n.practice}
							warn={has('no_hours')}
						/>
						<span
							className={css.op}
							aria-hidden
						>
							=
						</span>
						<Stat
							label='Tổng tiết'
							value={n.total}
							warn={has('total_mismatch') || has('no_hours')}
						/>
						<span
							className={css.statGap}
							aria-hidden
						/>
						<Stat
							label='Tín chỉ'
							value={n.credits}
							warn={has('no_credits')}
						/>
					</dl>
				)}

				{issues.length > 0 && (
					<div
						className={css.issues}
						role='note'
						aria-label='Cần xem lại'
					>
						{issues.map((i) => (
							<span
								key={i}
								className={css.issue}
							>
								<WarnSvg aria-hidden />
								{LESSON_ISSUE_LABEL[i]}
							</span>
						))}
					</div>
				)}

				{link.description && <LessonObjectives text={link.description} />}

				{!!link.lecturers?.length && (
					<div className={css.lecturers}>
						{lecturerGroups(link.lecturers).map((g) => (
							<span key={g.label}>
								{g.label}: <b>{g.names}</b>
							</span>
						))}
					</div>
				)}
			</div>
			<div className={css.actions}>
				<button
					type='button'
					className={styles.actionBtn}
					title='Sửa'
					aria-label={`Sửa bài học ${link.title}`}
					disabled={busy}
					onClick={onEdit}
				>
					<EditSvg />
				</button>
				<button
					type='button'
					className={styles.actionBtn}
					title='Gỡ khỏi chương trình này'
					aria-label={`Gỡ bài học ${link.title} khỏi chương trình này`}
					disabled={busy}
					onClick={onUnlink}
				>
					<TrashSvg />
				</button>
			</div>
		</div>
	);
}

export function ProgramLessonsPanel({ program, programs }: { program: TrainingProgram; programs: TrainingProgram[] }) {
	const [links, setLinks] = useState<ProgramLessonLink[]>([]);
	const [allLessons, setAllLessons] = useState<LessonOption[]>([]);
	const [loading, setLoading] = useState(true);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');
	const [formModal, setFormModal] = useState<{ mode: 'add' | 'edit'; lesson?: ProgramLessonLink } | null>(null);
	const [importingLecturers, setImportingLecturers] = useState(false);

	const load = useCallback(() => {
		return Promise.all([getLessons(program.id), getLessonOptions()])
			.then(([l, all]) => {
				setLinks(l);
				setAllLessons(all);
			})
			.catch((err) => setError(err instanceof Error ? err.message : 'Không thể tải bài học'))
			.finally(() => setLoading(false));
	}, [program.id]);

	useEffect(() => {
		load();
	}, [load]);

	const attachableLessons = useMemo(
		() => allLessons.filter((l) => !links.some((link) => link.lesson_id === l.id)),
		[allLessons, links],
	);
	const pickSel = useRowSelection(attachableLessons.map((l) => l.id));
	const hourTotals = useMemo(() => lecturerHourTotals(links), [links]);

	// Cộng số liệu các bài (trừ vòng thực hành) để so với số tiết khai ở chương trình
	const summary = useMemo(() => {
		const hourLessons = links.filter((l) => l.lesson_kind !== 'rotation');
		const sum = hourLessons.reduce(
			(s, l) => {
				const n = lessonNumbers(l);
				return { theory: s.theory + n.theory, practice: s.practice + n.practice, credits: s.credits + n.credits };
			},
			{ theory: 0, practice: 0, credits: 0 },
		);
		const creditsInUse = sum.credits > 0;
		const flagged = links.filter((l) => getLessonIssues(l, { creditsInUse }).length > 0).length;
		return { count: hourLessons.length, ...sum, creditsInUse, flagged };
	}, [links]);
	const declaredTheory = Number(program.theory_hours) || 0;
	const declaredPractice = Number(program.practice_hours) || 0;
	const byRotation = links.some((l) => l.lesson_kind === 'rotation');
	const theoryOff = declaredTheory > 0 && summary.theory !== declaredTheory;
	const practiceOff = !byRotation && declaredPractice > 0 && summary.practice !== declaredPractice;
	// "thiếu 2 tiết LT · vượt 36 tiết TH" — nói rõ chiều chênh thay vì chỉ "chưa khớp"
	const gapLabel = (actual: number, declared: number, unit: string) =>
		actual < declared ? `thiếu ${declared - actual} tiết ${unit}` : `vượt ${actual - declared} tiết ${unit}`;
	const hourGaps = [
		theoryOff && gapLabel(summary.theory, declaredTheory, 'LT'),
		practiceOff && gapLabel(summary.practice, declaredPractice, 'TH'),
	].filter(Boolean);

	// Tổng thời lượng các vòng thực hành so với thời lượng chương trình (≈ ngày, tháng = 30).
	const rotationCheck = useMemo(() => {
		const rotations = links.filter((l) => l.lesson_kind === 'rotation');
		const programDays = durationDays(program.duration_value, program.duration_unit);
		if (!rotations.length) return null;
		const sumDays = rotations.reduce((s, l) => s + (durationDays(l.duration_value, l.duration_unit) ?? 0), 0);
		const months = Math.round((sumDays / 30) * 10) / 10;
		return { count: rotations.length, months, mismatch: programDays != null && Math.abs(sumDays - programDays) > 1 };
	}, [links, program.duration_value, program.duration_unit]);

	const handleAttachSelected = async () => {
		if (!pickSel.selectedCount) return;
		setBusy(true);
		setError('');
		try {
			await linkLessons(program.id, [...pickSel.selectedIds]);
			pickSel.clearSelection();
			await load();
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Đính kèm bài học thất bại');
		} finally {
			setBusy(false);
		}
	};

	const handleUnlink = async (link: ProgramLessonLink) => {
		setBusy(true);
		try {
			await unlinkLesson(link.id);
			await load();
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Gỡ bài học thất bại');
		} finally {
			setBusy(false);
		}
	};

	const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

	const handleDragEnd = async (e: DragEndEvent) => {
		const { active, over } = e;
		if (!over || active.id === over.id) return;
		const oldIndex = links.findIndex((l) => l.id === active.id);
		const newIndex = links.findIndex((l) => l.id === over.id);
		if (oldIndex < 0 || newIndex < 0) return;
		const next = [...links];
		const [moved] = next.splice(oldIndex, 1);
		next.splice(newIndex, 0, moved);
		setLinks(next);
		try {
			await reorderLessons(
				program.id,
				next.map((l) => l.id),
			);
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Cập nhật thứ tự thất bại');
			await load();
		}
	};

	return (
		<div>
			{error && <div className={styles.errorBanner}>{error}</div>}

			<div
				className={styles.subRowMeta}
				style={{ marginBottom: 8 }}
			>
				Một bài học có thể được dùng chung ở nhiều chương trình đào tạo — sửa nội dung sẽ áp dụng cho mọi chương trình
				đang dùng bài học đó. Kéo biểu tượng ở đầu mỗi dòng để sắp xếp lại thứ tự.
			</div>

			{rotationCheck && (
				<div
					className={rotationCheck.mismatch ? styles.durationWarn : styles.subRowMeta}
					style={{ marginBottom: 8 }}
				>
					{rotationCheck.count} vòng thực hành, tổng ≈ {String(rotationCheck.months).replace('.', ',')} tháng
					{program.duration ? ` / chương trình ${program.duration}` : ''}
					{rotationCheck.mismatch && ' — tổng các vòng chưa khớp thời lượng chương trình.'}
				</div>
			)}

			<div className={styles.subToolbar}>
				<button type='button'
					className={styles.btnGhost}
					disabled={busy}
					onClick={() => setFormModal({ mode: 'add' })}
				>
					<PlusSvg /> Thêm bài học mới
				</button>
				{links.some((l) => l.lesson_kind !== 'rotation') && (
					<button
						className={styles.btnGhost}
						disabled={busy}
						onClick={() => setImportingLecturers(true)}
					>
						<UploadSvg /> Nhập giảng viên từ Excel
					</button>
				)}
			</div>

			{attachableLessons.length > 0 && (
				<>
					<div className={styles.checkList}>
						{attachableLessons.map((l) => (
							<label
								key={l.id}
								className={styles.checkItem}
							>
								<SelectCheckbox
									title={l.title}
									checked={pickSel.isSelected(l.id)}
									onChange={() => pickSel.toggleSelect(l.id)}
								/>
								{l.code ? `${l.code} - ${l.title}` : l.title}
							</label>
						))}
					</div>
					<div className={styles.subToolbar}>
						<BulkButton
							disabled={busy || !pickSel.selectedCount}
							onClick={handleAttachSelected}
						>
							<LinkSvg /> Đính kèm đã chọn ({pickSel.selectedCount})
						</BulkButton>
					</div>
				</>
			)}

			{loading ? (
				<div className={styles.subEmpty}>Đang tải...</div>
			) : links.length === 0 ? (
				<div className={styles.subEmpty}>Chưa có bài học nào.</div>
			) : (
				<>
					{summary.count > 0 && (
						<div className={css.summary}>
							<span>
								{summary.count} bài · Cộng:{' '}
								<span className={theoryOff ? css.summaryWarn : undefined}>
									<b>{summary.theory}</b>
									{declaredTheory > 0 && `/${declaredTheory}`} tiết LT
								</span>
								{' · '}
								<span className={practiceOff ? css.summaryWarn : undefined}>
									<b>{summary.practice}</b>
									{!byRotation && declaredPractice > 0 && `/${declaredPractice}`} tiết TH
								</span>
								{' · '}
								<b>{summary.theory + summary.practice}</b> tổng tiết · <b>{summary.credits}</b> tín chỉ
							</span>
							{(theoryOff || practiceOff) && (
								<span className={css.summaryNote}>
									<WarnSvg aria-hidden /> Tổng tiết các bài {hourGaps.join(' · ')} so với số khai ở chương trình
								</span>
							)}
							{!summary.creditsInUse && summary.theory + summary.practice > 0 && (
								<span className={css.summaryNote}>
									<WarnSvg aria-hidden /> Chưa bài nào nhập tín chỉ
								</span>
							)}
							{summary.flagged > 0 && (
								<span className={css.summaryNote}>
									<WarnSvg aria-hidden />
									<b>{summary.flagged}</b> bài cần xem lại (viền vàng)
								</span>
							)}
						</div>
					)}
					<DndContext
						sensors={sensors}
						collisionDetection={closestCenter}
						onDragEnd={handleDragEnd}
					>
						<SortableContext
							items={links.map((l) => l.id)}
							strategy={verticalListSortingStrategy}
						>
							<div className={styles.subList}>
								{links.map((link, i) => (
									<SortableLessonRow
										key={link.id}
										link={link}
										position={i + 1}
										busy={busy}
										creditsInUse={summary.creditsInUse}
										onEdit={() => setFormModal({ mode: 'edit', lesson: link })}
										onUnlink={() => handleUnlink(link)}
									/>
								))}
							</div>
						</SortableContext>
					</DndContext>
				</>
			)}

			{!loading && hourTotals.length > 0 && (
				<div className={styles.lecturerTotals}>
					<div className={styles.lecturerTotalsTitle}>Tổng số tiết theo giảng viên</div>
					<ul className={styles.lecturerTotalsList}>
						{hourTotals.map((t) => (
							<li key={t.id}>
								<b>{t.name}</b> — tổng số tiết: <b>{t.hours.toLocaleString('vi-VN')}</b> tiết
								<span className={styles.lecturerTotalsMeta}> ({t.lessons} bài)</span>
							</li>
						))}
					</ul>
				</div>
			)}

			{formModal && (
				<LessonFormModal
					mode={formModal.mode}
					lesson={formModal.lesson}
					programs={programs}
					defaultProgramId={program.id}
					onClose={() => setFormModal(null)}
					onSaved={load}
				/>
			)}

			{importingLecturers && (
				<LessonLecturerImportModal
					program={program}
					onClose={() => setImportingLecturers(false)}
					onImported={load}
				/>
			)}
		</div>
	);
}
