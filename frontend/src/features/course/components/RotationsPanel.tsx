import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Badge, confirmDialog, DatePicker, InlineLoading, SearchableSelect, type BadgeTone } from '@/shared/components';
import { ChevDSvg, DownloadSvg, PlusSvg, TrashSvg, WarnSvg } from '@/assets/icons';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN } from '@/shared/utils/formatDate';
import {
	addRotationSegment,
	autoArrangeRotations,
	getRotations,
	moveRotation,
	refreshRotationMentor,
	removeRotation,
	retakeRotation,
	scheduleRotations,
	updateRotation,
} from '../api/courseApi';
import {
	ROTATION_PHASE_LABEL,
	ROTATION_RESULT_LABEL,
	type EnrollmentRotation,
	type RotationList,
	type RotationPhase,
	type RotationResult,
	type RotationUpdate,
} from '../types/course.type';
import { MentorPicker } from './MentorPicker';
import { RotationDateRange } from './RotationDateRange';
import { rotationNo, savePracticeDocument } from '../utils/practiceDocuments';
import { useSignPreference } from '../../signing/hooks/useSignPreference';
import styles from '../pages/Courses.module.css';
import { getDepartmentOptions } from '@/features/department/api/departmentApi';

interface Department {
	id: string;
	name: string;
}

const day = (v: string | null) => (v ? v.slice(0, 10) : '');
const DURATION_UNIT = { day: 'ngày', week: 'tuần', month: 'tháng' } as const;

// Màu nhãn trạng thái vòng hôm nay — "sắp chuyển khoa" / "chờ đánh giá" là việc cần làm (vàng)
const PHASE_TONE: Record<RotationPhase, BadgeTone> = {
	unscheduled: 'gray',
	upcoming: 'gray',
	active: 'blue',
	ending: 'amber',
	awaiting: 'amber',
	passed: 'green',
	failed: 'red',
};

/** Nút có menu ("Xếp lịch ▾", "Thêm vòng ▾"): mỗi mục kèm 1 dòng giải thích. Bấm ra ngoài / Esc thì đóng. */
function ToolbarMenu({
	label,
	title,
	items,
	disabled,
}: {
	label: ReactNode;
	title?: string;
	items: { key?: string; label: string; desc: string; onClick: () => void }[];
	disabled: boolean;
}) {
	const [open, setOpen] = useState(false);
	// Nút sát mép phải (không đủ chỗ cho menu rộng 360px) ⇒ menu canh phải theo nút
	const [alignEnd, setAlignEnd] = useState(false);
	const ref = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (!open) return;
		const onDown = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
		const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
		document.addEventListener('mousedown', onDown);
		document.addEventListener('keydown', onKey);
		return () => {
			document.removeEventListener('mousedown', onDown);
			document.removeEventListener('keydown', onKey);
		};
	}, [open]);
	return (
		<div
			className={styles.menuWrap}
			ref={ref}
		>
			<button
				type='button'
				className={styles.btnSmall}
				disabled={disabled}
				title={title}
				aria-haspopup='menu'
				aria-expanded={open}
				onClick={() => {
					const box = ref.current?.getBoundingClientRect();
					setAlignEnd(!!box && box.left + 360 > window.innerWidth - 16);
					setOpen((v) => !v);
				}}
			>
				{label} <ChevDSvg />
			</button>
			{open && (
				<div
					className={`${styles.menu} ${alignEnd ? styles.menuEnd : ''}`}
					role='menu'
				>
					{items.map((it) => (
						<button
							key={it.key ?? it.label}
							type='button'
							role='menuitem'
							className={styles.menuItem}
							onClick={() => {
								setOpen(false);
								it.onClick();
							}}
						>
							<span className={styles.menuLabel}>{it.label}</span>
							<span className={styles.menuDesc}>{it.desc}</span>
						</button>
					))}
				</div>
			)}
		</div>
	);
}

// Vòng thực hành GPHN của 1 hồ sơ: "Tự động xếp" sinh vòng theo chương trình,
// xếp lịch so le, chọn khoa / người hướng dẫn đang ít người nhất; sau đó sửa tay
// từng vòng (khoa / ngày / NHD / kết quả) — mỗi thay đổi lưu ngay; cảnh báo (đỏ)
// chỉ để lưu ý, không chặn (riêng chọn NHD ngoài danh sách / đã đủ học viên bị chặn).
// Mỗi vòng có nhãn trạng thái hôm nay và nút tải Phiếu nhận xét / Giấy giới thiệu.
export function RotationsPanel({
	enrollmentId,
	who,
	hasProgram,
	approved,
	enrollmentStart,
	focusRotationId = null,
	focusSchedule = false,
	onChanged,
}: {
	enrollmentId: string;
	/** Vòng vừa bấm trên thanh tiến độ đầu hồ sơ — cuộn tới và làm nổi bật. */
	focusRotationId?: string | null;
	/** Mở từ nút "Xếp vòng thực hành đầu tiên" — cuộn tới ô ngày bắt đầu và đặt con trỏ vào đó. */
	focusSchedule?: boolean;
	/** Mã thực hành / tên học viên — đặt tên file phiếu nhận xét. */
	who: string;
	hasProgram: boolean;
	/** Duyệt xong mới xếp lịch — hồ sơ chưa duyệt chưa có vòng thì chỉ báo. */
	approved: boolean;
	enrollmentStart: string | null;
	onChanged: () => void;
}) {
	const [data, setData] = useState<RotationList | null>(null);
	const [departments, setDepartments] = useState<Department[]>([]);
	const [busy, setBusy] = useState(false);
	const [startDate, setStartDate] = useState(day(enrollmentStart));
	const [firstLesson, setFirstLesson] = useState('');
	// Công tắc "Ký số" ở thanh giấy tờ thực hành (PracticeDocumentsBar)
	const [signDocs] = useSignPreference('practice-documents');

	const load = useCallback(
		() =>
			getRotations(enrollmentId)
				.then(setData)
				.catch((err) => showToast('error', err instanceof Error ? err.message : 'Không tải được vòng thực hành')),
		[enrollmentId],
	);
	useEffect(() => {
		load();
		getDepartmentOptions<Department>().then(setDepartments)
			.catch(() => {});
	}, [load]);

	const run = async (action: () => Promise<unknown>, okMsg?: string) => {
		setBusy(true);
		try {
			await action();
			if (okMsg) showToast('success', okMsg);
			await load();
			onChanged();
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Thao tác thất bại');
		} finally {
			setBusy(false);
		}
	};
	const save = (id: string, patch: RotationUpdate) => run(() => updateRotation(id, patch));

	const rows = useMemo(() => data?.rows ?? [], [data]);
	const deptName = useMemo(() => new Map(departments.map((d) => [d.id, d.name])), [departments]);
	// Dòng cuối của mỗi vòng — đặt nút "Thêm khoa" ở đó (vòng nào cũng thêm được)
	const lastOfRound = useMemo(() => {
		const m = new Map<string, string>();
		for (const r of rows) if (r.lesson_id) m.set(r.lesson_id, r.id);
		return new Set(m.values());
	}, [rows]);
	// Số dòng của từng vòng chương trình trong hồ sơ — menu "Thêm vòng" báo vòng nào chưa có
	const roundCount = useMemo(() => {
		const m = new Map<string, number>();
		for (const r of rows) if (r.lesson_id) m.set(r.lesson_id, (m.get(r.lesson_id) ?? 0) + 1);
		return m;
	}, [rows]);
	const missing = (data?.rounds ?? []).filter((x) => !roundCount.has(x.id));
	const missingRounds = missing.length;
	// Vòng học ở nhiều khoa: dòng thứ mấy / tổng số khoa của cùng vòng (cùng lượt học) — hiện "khoa 2/3"
	const segmentOf = useMemo(() => {
		const key = (r: EnrollmentRotation) => `${r.lesson_id}:${r.attempt_no}`;
		const total = new Map<string, number>();
		for (const r of rows) if (r.lesson_id) total.set(key(r), (total.get(key(r)) ?? 0) + 1);
		const seen = new Map<string, number>();
		const out = new Map<string, { n: number; of: number }>();
		for (const r of rows) {
			if (!r.lesson_id) continue;
			const n = (seen.get(key(r)) ?? 0) + 1;
			seen.set(key(r), n);
			out.set(r.id, { n, of: total.get(key(r)) ?? 1 });
		}
		return out;
	}, [rows]);
	const addRound = (lessonId: string, existing: boolean) =>
		run(
			() => addRotationSegment(enrollmentId, lessonId),
			existing ? 'Đã thêm khoa cho vòng — chọn khoa, ngày' : 'Đã thêm vòng — chọn khoa, ngày (hoặc "Xếp lịch › Tính lại ngày")',
		);

	// Cuộn tới vòng được chọn / ô xếp lịch đúng 1 lần cho mỗi lần chọn (dữ liệu tải lại thì không cuộn nữa)
	const toolbarRef = useRef<HTMLDivElement>(null);
	const cardRefs = useRef(new Map<string, HTMLDivElement>());
	const scrolledFor = useRef<string | null>(null);
	useEffect(() => {
		if (!data) return;
		const key = focusRotationId ? `rot:${focusRotationId}` : focusSchedule ? 'schedule' : null;
		if (!key || scrolledFor.current === key) return;
		const el = focusRotationId ? cardRefs.current.get(focusRotationId) : toolbarRef.current;
		if (!el) return;
		scrolledFor.current = key;
		const smooth = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
		el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: focusRotationId ? 'start' : 'center' });
		// Đặt con trỏ: ô ngày bắt đầu (xếp lịch) hoặc chính thẻ vòng (đọc màn hình đọc được vòng nào)
		const target = focusRotationId ? el : el.querySelector<HTMLElement>('input, button');
		target?.focus({ preventScroll: true });
	}, [data, focusRotationId, focusSchedule]);

	if (!hasProgram)
		return <div className={styles.subEmpty}>Chọn chương trình (và lưu hồ sơ) để sinh các vòng thực hành.</div>;
	if (!data) return <InlineLoading label='Đang tải vòng thực hành…' />;
	if (!approved && data.rows.length === 0)
		return (
			<div className={styles.subEmpty}>
				Hồ sơ chưa được duyệt — duyệt hồ sơ trước rồi mới xếp lịch thực hành.
			</div>
		);

	const autoArrange = async (replace: boolean, carryOver = false) => {
		if (
			replace &&
			!(await confirmDialog({
				title: 'Xếp lại các vòng?',
				message:
					'Xếp lại sẽ XÓA các vòng chưa có kết quả (kể cả người hướng dẫn) rồi xếp mới; vòng đã Đạt / Không đạt được giữ nguyên. Tiếp tục?',
				confirmLabel: 'Xếp lại',
				tone: 'danger',
			}))
		)
			return;
		run(
			() => autoArrangeRotations(enrollmentId, startDate || null, { replace, firstLessonId: firstLesson, carryOver }),
			carryOver ? 'Đã công nhận vòng đã học và xếp phần còn lại' : 'Đã tự xếp khoa, lịch và người hướng dẫn',
		);
	};

	const schedule = async () => {
		if (!startDate) return showToast('error', 'Chọn ngày bắt đầu thực hành trước');
		if (
			rows.some((r) => r.start_date && r.result === 'pending') &&
			!(await confirmDialog({
				title: 'Tính lại ngày?',
				message: 'Tính lại sẽ ghi đè ngày của các vòng chưa có kết quả (theo thứ tự hiện tại). Tiếp tục?',
				confirmLabel: 'Tính lại',
				tone: 'danger',
			}))
		)
			return;
		run(async () => {
			const out = await scheduleRotations(enrollmentId, startDate);
			showToast(
				out.skipped ? 'error' : 'success',
				out.skipped
					? `Đã xếp ${out.scheduled} vòng; dừng ở vòng chưa có thời lượng (nhập thời lượng rồi xếp lại).`
					: `Đã xếp lịch ${out.scheduled} vòng`,
			);
		});
	};

	const deptOptions = (r: EnrollmentRotation) => {
		const allowed = r.allowed_department_ids.length ? r.allowed_department_ids : departments.map((d) => d.id);
		const ids = r.department_id && !allowed.includes(r.department_id) ? [r.department_id, ...allowed] : allowed;
		return ids.map((id) => ({ id, name: deptName.get(id) ?? r.department_name ?? id }));
	};

	return (
		<div>
			<div
				ref={toolbarRef}
				className={`${styles.subToolbar} ${focusSchedule && rows.length === 0 ? styles.scheduleFocus : ''}`}
			>
				<span className={styles.hint}>Bắt đầu thực hành</span>
				<DatePicker
					aria-label='Ngày bắt đầu thực hành'
					value={startDate}
					onChange={setStartDate}
					style={{ width: 170, flex: '0 0 auto' }}
				/>
				{data.rounds.length > 1 && (
					<select
						aria-label='Vòng thực hành đầu tiên'
						className={styles.subSelect}
						style={{ flex: '0 1 220px' }}
						value={firstLesson}
						disabled={busy}
						onChange={(e) => setFirstLesson(e.target.value)}
						title='Học viên phải vào vòng này trước (VD học khoa khác rồi mới sang Cấp cứu) — áp dụng khi tự động xếp'
					>
						<option value=''>Vòng đầu: tự chọn theo tải khoa</option>
						{data.rounds.map((x) => (
							<option
								key={x.id}
								value={x.id}
							>
								Vòng đầu: {x.title}
							</option>
						))}
					</select>
				)}
				{rows.length === 0 && (
					<button
						type='button'
						className={styles.btnPrimary}
						disabled={busy}
						onClick={() => autoArrange(false)}
						title='Sinh vòng theo chương trình, xếp lịch so le, chọn khoa và người hướng dẫn đang kèm ít người nhất (trống ngày ⇒ hôm nay)'
					>
						<PlusSvg /> Tự động xếp khoa · lịch · người hướng dẫn
					</button>
				)}
				{/* Các cách xếp còn lại gom vào 1 menu — tránh hàng nút dài, mỗi mục có giải thích */}
				{(rows.length > 0 || data.previous_passed > 0) && (
					<ToolbarMenu
						label='Xếp lịch'
						disabled={busy}
						items={[
							...(rows.length > 0
								? [
										{
											label: 'Tính lại ngày',
											desc: 'Các vòng chưa có kết quả nối tiếp nhau từ ngày bắt đầu theo thứ tự hiện tại; giữ khoa và người hướng dẫn',
											onClick: schedule,
										},
										{
											label: 'Tự động xếp lại',
											desc: 'Xóa vòng chưa có kết quả rồi xếp lại khoa, lịch, người hướng dẫn; vòng đã Đạt / Không đạt giữ nguyên',
											onClick: () => autoArrange(true),
										},
									]
								: []),
							...(data.previous_passed > 0
								? [
										{
											label: `Công nhận ${data.previous_passed} vòng đã học ở hồ sơ trước`,
											desc: 'Chép các vòng đã Đạt ở hồ sơ khác của học viên (giữ ngày, khoa, người hướng dẫn), rồi xếp phần còn lại',
											onClick: () => autoArrange(rows.length > 0, true),
										},
									]
								: []),
						]}
					/>
				)}
				{/* Thêm tay 1 vòng của chương trình: vòng chưa có (xóa nhầm / chương trình mới thêm) vào cuối,
				    vòng đã có thì thêm 1 khoa nữa ngay sau vòng đó */}
				{data.rounds.length > 0 && (
					<ToolbarMenu
						label={
							<>
								<PlusSvg aria-hidden='true' /> Thêm vòng
							</>
						}
						title={
							missingRounds
								? `Còn ${missingRounds} vòng của chương trình đào tạo chưa có trong hồ sơ`
								: 'Thêm 1 vòng theo chương trình đào tạo'
						}
						disabled={busy}
						items={data.rounds.map((x) => {
							const count = roundCount.get(x.id) ?? 0;
							const dur = x.duration_value && x.duration_unit ? `${x.duration_value.toLocaleString('vi-VN')} ${DURATION_UNIT[x.duration_unit]}` : '';
							return {
								key: x.id,
								label: x.title,
								desc: count
									? `Đã có trong hồ sơ — thêm 1 khoa nữa ngay sau vòng này`
									: `Chưa có trong hồ sơ — thêm vào cuối danh sách${dur ? ` · ${dur}` : ''}`,
								onClick: () => addRound(x.id, count > 0),
							};
						})}
					/>
				)}
			</div>
			{focusSchedule && rows.length === 0 && data.rounds.length > 0 && (
				<div className={styles.hint}>
					Chọn ngày bắt đầu (và vòng đầu nếu cần) rồi bấm “Tự động xếp khoa · lịch · người hướng dẫn”; sau đó sửa từng
					vòng ở danh sách bên dưới.
				</div>
			)}
			{data.rounds.length === 0 && (
				<div className={styles.hint}>
					Chương trình chưa có vòng thực hành — nhập sổ thực hành cũ để hệ thống tự tạo mẫu vòng, hoặc thêm bài học loại
					"Vòng thực hành" ở màn Chương trình đào tạo.
				</div>
			)}

			<div className={styles.subList}>
				{rows.map((r, i) => {
					const prevEnd = i > 0 ? day(rows[i - 1].end_date) || null : null;
					return (
						<div
							key={r.id}
							ref={(el) => {
								if (el) cardRefs.current.set(r.id, el);
								else cardRefs.current.delete(r.id);
							}}
							tabIndex={r.id === focusRotationId ? -1 : undefined}
							aria-current={r.id === focusRotationId ? 'true' : undefined}
							className={`${styles.rotCard} ${r.id === focusRotationId ? styles.rotFocus : ''}`}
						>
							<div className={styles.rotHead}>
								<div className={styles.rotTitle}>
									<span className={styles.rotIdx}>{i + 1}</span>
									<span className={styles.rotName}>{r.round_title ?? 'Vòng'}</span>
									{(segmentOf.get(r.id)?.of ?? 1) > 1 && (
										<span
											className={styles.hint}
											title='Vòng này học ở nhiều khoa — mỗi khoa 1 dòng'
										>
											khoa {segmentOf.get(r.id)?.n}/{segmentOf.get(r.id)?.of}
										</span>
									)}
									<Badge
										tone={PHASE_TONE[r.phase]}
										title={
											r.phase === 'ending' && r.notice_date
												? `Báo trước ${data.notice_days} ngày làm việc — từ ${formatDateVN(r.notice_date)}`
												: undefined
										}
									>
										{ROTATION_PHASE_LABEL[r.phase]}
									</Badge>
									{r.attempt_no > 1 && <span className={styles.hint}>Học lại lần {r.attempt_no}</span>}
									{r.note?.startsWith('Công nhận') && <span className={styles.hint}>{r.note}</span>}
								</div>
								<div className={styles.rotTools}>
									{r.result === 'fail' && !rows.some((x) => x.lesson_id === r.lesson_id && x.attempt_no > r.attempt_no) && (
										<button
											type='button'
											className={styles.btnSmall}
											disabled={busy}
											onClick={() => run(() => retakeRotation(r.id), 'Đã thêm lượt học lại')}
											title='Thêm 1 lượt học lại vòng này ngay sau dòng hiện tại'
										>
											Học lại
										</button>
									)}
									<button
										type='button'
										className={styles.btnSmall}
										disabled={busy}
										title={
											signDocs
												? 'Tải phiếu nhận xét của vòng này (.docx) có chữ ký số của bạn'
												: 'Tải phiếu nhận xét quá trình thực hành của vòng này (.docx)'
										}
										onClick={() =>
											savePracticeDocument(
												enrollmentId,
												'phieu-nhan-xet',
												who,
												{
													id: r.id,
													label: r.department_name || r.round_title || 'vong',
													no: rotationNo(rows, i),
												},
												signDocs,
											)
										}
									>
										<span className='icon-label'>
											<DownloadSvg aria-hidden='true' />
											Phiếu nhận xét
										</span>
									</button>
									<button
										type='button'
										className={styles.btnSmall}
										disabled={busy}
										title={
											signDocs
												? 'Tải giấy giới thiệu học viên tới khoa của vòng này (.docx) có chữ ký số của bạn'
												: 'Tải giấy giới thiệu học viên tới khoa của vòng này (.docx)'
										}
										onClick={() =>
											savePracticeDocument(
												enrollmentId,
												'giay-gioi-thieu',
												who,
												{
													id: r.id,
													label: r.department_name || r.round_title || 'vong',
													no: rotationNo(rows, i),
												},
												signDocs,
											)
										}
									>
										<span className='icon-label'>
											<DownloadSvg aria-hidden='true' />
											Giấy giới thiệu
										</span>
									</button>
									<span
										className={styles.rotOrder}
										role='group'
										aria-label={`Thứ tự vòng ${i + 1}`}
									>
										<button
											type='button'
											disabled={busy || i === 0}
											aria-label={`Đưa vòng ${i + 1} lên trước`}
											title='Đưa vòng này lên trước — xong bấm "Tính lại ngày"'
											onClick={() => run(() => moveRotation(r.id, 'up'))}
										>
											<ChevDSvg className='icon-glyph' aria-hidden='true' style={{ transform: 'rotate(180deg)' }} />
										</button>
										<button
											type='button'
											disabled={busy || i === rows.length - 1}
											aria-label={`Đưa vòng ${i + 1} xuống sau`}
											title='Đưa vòng này xuống sau — xong bấm "Tính lại ngày"'
											onClick={() => run(() => moveRotation(r.id, 'down'))}
										>
											<ChevDSvg className='icon-glyph' aria-hidden='true' />
										</button>
									</span>
									<button
										type='button'
										className={`${styles.actionBtn} ${styles.danger}`}
										title='Xóa vòng này khỏi hồ sơ'
										aria-label={`Xóa vòng ${i + 1} khỏi hồ sơ`}
										disabled={busy}
										onClick={async () => {
											const ok = await confirmDialog({
												title: 'Xóa vòng thực hành?',
												message: 'Xóa vòng này khỏi hồ sơ?',
												confirmLabel: 'Xóa',
												tone: 'danger',
											});
											if (ok) run(() => removeRotation(r.id));
										}}
									>
										<TrashSvg className='icon-glyph' aria-hidden='true' />
									</button>
								</div>
							</div>

							{r.warnings.length > 0 && (
								<div
									className={styles.rotAlert}
									role='note'
								>
									<WarnSvg aria-hidden='true' />
									<span>{r.warnings.join(' · ')}</span>
								</div>
							)}

							{/* 2 cột thẳng hàng: Khoa | Người hướng dẫn, rồi Thời gian | Thời lượng + Kết quả */}
							<div className={styles.rotBody}>
								<div className={styles.rotField}>
									<span className={styles.rotLabel}>Khoa</span>
									<SearchableSelect
										aria-label={`Khoa của vòng ${i + 1}`}
										options={[{ id: '', name: '-- Chọn khoa --' }, ...deptOptions(r)]}
										value={r.department_id ?? ''}
										disabled={busy}
										onChange={(id) => id !== (r.department_id ?? '') && save(r.id, { department_id: id || null })}
										placeholder='-- Chọn khoa --'
										searchPlaceholder='Tìm khoa...'
									/>
								</div>
								<div className={styles.rotField}>
									<span className={styles.rotLabel}>Người hướng dẫn</span>
									<MentorPicker
										rotation={r}
										disabled={busy}
										onSelect={(userId) => save(r.id, { mentor_user_id: userId })}
										onRefresh={() => run(() => refreshRotationMentor(r.id), 'Đã cập nhật thông tin người hướng dẫn')}
										onSalutation={(v) => save(r.id, { mentor_salutation: v || null })}
									/>
								</div>
								<div className={styles.rotField}>
									<span className={styles.rotLabel}>Thời gian</span>
									<RotationDateRange
										start={day(r.start_date)}
										end={day(r.end_date)}
										duration={r.duration_text}
										prevEnd={prevEnd}
										disabled={busy}
										onChange={(s, e) => save(r.id, { start_date: s || null, end_date: e || null })}
									/>
								</div>
								<div className={styles.rotPair}>
									<div className={styles.rotField}>
										<span className={styles.rotLabel}>Thời lượng</span>
										<input
											aria-label={`Thời lượng vòng ${i + 1}`}
											className={styles.rotInput}
											defaultValue={r.duration_text ?? ''}
											key={`${r.id}-${r.duration_text}`}
											placeholder={r.allow_split ? 'chia đều' : 'VD: 03 tháng'}
											disabled={busy}
											onBlur={(e) =>
												e.target.value !== (r.duration_text ?? '') && save(r.id, { duration_text: e.target.value || null })
											}
										/>
									</div>
									<div className={styles.rotField}>
										<span className={styles.rotLabel}>Kết quả</span>
										<select
											aria-label={`Kết quả vòng ${i + 1}`}
											className={styles.subSelect}
											value={r.result}
											disabled={busy}
											onChange={(e) => save(r.id, { result: e.target.value as RotationResult })}
										>
											{Object.entries(ROTATION_RESULT_LABEL).map(([v, label]) => (
												<option
													key={v}
													value={v}
												>
													{label}
												</option>
											))}
										</select>
										{r.result !== 'pending' && r.result_source && (
											<span
												className={styles.rotResultBy}
												title={r.result_comment ? `Nhận xét: ${r.result_comment}` : undefined}
											>
												{r.result_source === 'mentor' ? 'NHD tự đánh giá' : `PĐT nhập${r.result_by_name ? ` · ${r.result_by_name}` : ''}`}
												{r.result_at && ` · ${formatDateVN(r.result_at)}`}
												{r.result_comment && <em className={styles.rotResultComment}>“{r.result_comment}”</em>}
											</span>
										)}
									</div>
								</div>
							</div>
							{lastOfRound.has(r.id) && r.lesson_id && (
								<button
									type='button'
									className={styles.addLink}
									disabled={busy}
									onClick={() => addRound(r.lesson_id as string, true)}
									title={
										r.allow_split
											? 'Vòng chia nhiều khoa: thêm 1 khoa nữa (dòng mới cùng vòng), thời gian vòng chia đều khi tự xếp lịch'
											: 'Thêm 1 khoa nữa cho cùng vòng này (không phải vòng mới) — mỗi khoa tính đủ thời lượng vòng; muốn chia thì ghi thời lượng riêng từng dòng'
									}
								>
									<PlusSvg aria-hidden='true' />
									Thêm 1 khoa nữa cho «{r.round_title ?? 'vòng này'}»
								</button>
							)}
						</div>
					);
				})}
			</div>
			{/* Chương trình còn vòng chưa có trong hồ sơ ⇒ nút thêm vòng kế tiếp (theo thứ tự chương trình) ở cuối danh sách */}
			{rows.length > 0 && missing[0] && (
				<button
					type='button'
					className={`${styles.btnSmall} ${styles.nextRound}`}
					disabled={busy}
					onClick={() => addRound(missing[0].id, false)}
					title={
						missingRounds > 1
							? `Còn ${missingRounds} vòng của chương trình chưa có trong hồ sơ — các vòng khác chọn ở menu "Thêm vòng"`
							: 'Thêm vòng còn thiếu của chương trình vào cuối danh sách'
					}
				>
					<PlusSvg aria-hidden='true' /> Thêm vòng tiếp theo: {missing[0].title}
				</button>
			)}
			{rows.length > 0 && (
				<div className={styles.hint}>
					Mỗi người hướng dẫn kèm tối đa {data.max_mentor_load} học viên cùng lúc (người đã đủ không chọn được); vòng hiện
					"Sắp chuyển khoa" từ {data.notice_days} ngày làm việc trước ngày kết thúc — đổi ở Cài đặt hệ thống › Đào tạo.
				</div>
			)}
		</div>
	);
}
