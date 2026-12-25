import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
	BarChartSvg,
	CalendarSvg,
	CheckSvg,
	ClipboardCheckSvg,
	DownloadSvg,
	EyeSvg,
	FilterSvg,
	PlusSvg,
	UploadSvg,
	XSvg,
} from '@/assets/icons';
import AdminLayout from '@/layouts/AdminLayout';
import { useRealtimeUpdate } from '@/layouts/hooks/useRealtime';
import { autoArrangeRotations, decideEnrollment, getCourses } from '@/features/course/api/courseApi';
import { AddPracticeRecordModal } from '@/features/course/components/AddPracticeRecordModal';
import { PracticeBookImportModal } from '@/features/course/components/PracticeBookImportModal';
import { TRAINING_TYPE, type Course } from '@/features/course/types/course.type';
import {
	Button,
	confirmDialog,
	InlineLoading,
	Pagination,
	RowAction,
	RowActions,
	SearchInput,
} from '@/shared/components';
import { ToolButton } from '@/shared/components/Table/TableTools';
import tbl from '@/shared/components/Table/Table.module.css';
import { rotationNo } from '@/features/course/utils/practiceDocuments';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { usePermission } from '@/shared/hooks/usePermission';
import { showToast } from '@/shared/utils/feedback';
import { daysUntil, formatDateVN } from '@/shared/utils/formatDate';
import { foldText } from '@/shared/utils/helper';
import { saveBlob } from '@/shared/utils/saveBlob';
import {
	exportPracticeRecords,
	getAllPracticeRecords,
	getPracticeFingerprints,
	getPracticePrograms,
} from '../api/practiceApi';
import { ProgressBar, ProgressLegend } from '../components/ProgressBar';
import { SegmentDrawer } from '../components/SegmentDrawer';
import {
	NO_PROGRAM,
	type PracticeProgram,
	type PracticeRecordWithSegments,
	type PracticeSegment,
} from '../types/practice.type';
import { durationText, programShortName, roundsText } from '../utils/programText';
import { canCompleteEarly, completeEarly } from '../utils/completeEarly';
import { segmentName } from '../utils/segment';
import s from './PracticeHome.module.css';

// ─── Bộ lọc "Hiển thị" (?show=): phạm vi + từng loại việc cần làm ──────────────
type Show =
	| 'open'
	| 'pending'
	| 'unscheduled'
	| 'switch'
	| 'awaiting'
	| 'ending'
	| 'overdue'
	| 'practicing'
	| 'done'
	| 'completed'
	| 'all';
const OPEN = new Set(['pending', 'unscheduled', 'practicing']);
const SHOWS: { key: Show; label: string; todo?: boolean; match: (r: PracticeRecordWithSegments) => boolean }[] = [
	{ key: 'open', label: 'Đang theo dõi', match: (r) => OPEN.has(r.stage) },
	{ key: 'pending', label: 'Chờ duyệt', todo: true, match: (r) => r.stage === 'pending' },
	{ key: 'unscheduled', label: 'Chưa xếp lịch', todo: true, match: (r) => r.stage === 'unscheduled' },
	{ key: 'switch', label: 'Sắp chuyển khoa', todo: true, match: (r) => r.switch_soon },
	{
		key: 'awaiting',
		label: 'Chờ đánh giá vòng',
		todo: true,
		match: (r) => r.stage === 'practicing' && r.rotation_awaiting > 0,
	},
	{
		key: 'ending',
		label: 'Sắp kết thúc khóa',
		todo: true,
		match: (r) => r.stage === 'practicing' && r.phase === 'ending',
	},
	{
		key: 'overdue',
		label: 'Quá ngày kết thúc',
		todo: true,
		match: (r) => r.stage === 'practicing' && r.phase === 'overdue',
	},
	{ key: 'practicing', label: 'Đang thực hành', match: (r) => r.stage === 'practicing' },
	{ key: 'done', label: 'Đã kết thúc', match: (r) => !OPEN.has(r.stage) },
	{ key: 'completed', label: 'Hoàn thành', match: (r) => r.stage === 'completed' },
	{ key: 'all', label: 'Tất cả hồ sơ', match: () => true },
];
const isShow = (v: string | null): v is Show => SHOWS.some((x) => x.key === v);
// Link cũ: ?view= (ô việc cần làm) / ?scope= (phạm vi)
const legacyShow = (p: URLSearchParams): string | null => p.get('show') ?? p.get('view') ?? p.get('scope');

// Bộ lọc khác (?dept= / ?mentor= / ?unit=): khoa đang ở, người hướng dẫn hiện tại, đơn vị cử đi
const REFINE = [
	{
		key: 'dept',
		label: 'Khoa hiện tại',
		of: (r: PracticeRecordWithSegments): [string, string] | null =>
			r.current_department_id ? [r.current_department_id, r.current_department || r.current_department_id] : null,
	},
	{
		key: 'mentor',
		label: 'Người hướng dẫn',
		of: (r: PracticeRecordWithSegments): [string, string] | null =>
			r.current_mentor_user_id ? [r.current_mentor_user_id, r.current_mentor || '—'] : null,
	},
	{
		key: 'unit',
		label: 'Đơn vị cử đi',
		of: (r: PracticeRecordWithSegments): [string, string] | null =>
			r.sending_unit ? [r.sending_unit, r.sending_unit] : null,
	},
] as const;

const programOf = (r: PracticeRecordWithSegments) => r.program_id || NO_PROGRAM;
/** dd/mm/yy — gọn cho bảng (đủ năm ở tooltip / trang hồ sơ). */
const shortDate = (iso: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(2, 4)}` : '…');
const monthKey = (iso: string | null) => (iso ? iso.slice(0, 7) : '');

/** 1 câu trạng thái ngắn của hồ sơ (1 dòng trong bảng) — điều cần biết nhất hôm nay. */
const statusOf = (
	r: PracticeRecordWithSegments,
): { text: string; tone: 'pink' | 'amber' | 'red' | 'green' | 'muted' | 'plain' } => {
	if (r.stage === 'pending') return { text: 'Chờ duyệt hồ sơ', tone: 'pink' };
	if (r.stage === 'unscheduled') return { text: 'Chưa xếp lịch', tone: 'amber' };
	if (r.stage === 'completed')
		return { text: `Hoàn thành${r.progress_date ? ` ${shortDate(r.progress_date)}` : ''}`, tone: 'green' };
	if (r.stage === 'dropped') return { text: 'Nghỉ học', tone: 'muted' };
	if (r.stage === 'other') return { text: r.status === 'rejected' ? 'Từ chối' : 'Danh sách chờ', tone: 'muted' };
	if (r.switch_soon)
		return {
			text: `Sang ${segmentName({ department_name: r.next_department, round_title: r.next_round })} ${shortDate(r.next_start_date).slice(0, 5)}`,
			tone: 'amber',
		};
	if (r.phase === 'overdue') return { text: `Quá hạn từ ${shortDate(r.end_date)}`, tone: 'red' };
	if (r.rotation_awaiting > 0) return { text: `${r.rotation_awaiting} vòng chờ đánh giá`, tone: 'amber' };
	if (r.phase === 'ending') return { text: `Kết thúc ${shortDate(r.end_date)}`, tone: 'amber' };
	if (r.phase === 'not_started') return { text: `Bắt đầu ${shortDate(r.start_date)}`, tone: 'plain' };
	const left = daysUntil(r.current_end_date);
	const idx = r.segments.findIndex((g) => g.phase === 'active' || g.phase === 'ending');
	if (idx >= 0 && left != null)
		return { text: `Vòng ${idx + 1}/${r.segments.length} · còn ${left} ngày`, tone: 'plain' };
	if (r.next_start_date) return { text: `Vòng kế từ ${shortDate(r.next_start_date)}`, tone: 'plain' };
	return { text: 'Đang thực hành', tone: 'plain' };
};

/** Đợt (khóa GPHN) mặc định khi thêm học viên: khóa mở liên tục mới nhất. */
const defaultCourseOf = (courses: Course[]) =>
	[...courses].sort(
		(a, b) => Number(b.is_rolling) - Number(a.is_rolling) || b.created_at.localeCompare(a.created_at),
	)[0]?.id;

/**
 * Thực hành cấp GPHN — màn chính: MỘT BẢNG chung mọi học viên (có cột Chương trình), lọc trên 1
 * hàng: chương trình · hiển thị (đang theo dõi / từng loại việc cần làm / đã kết thúc) · tháng bắt
 * đầu · tìm kiếm. Mỗi người 1 hàng có thanh tiến độ các vòng khoa (bấm đoạn khoa ⇒ chi tiết vòng +
 * giấy tờ). Học viên đăng ký rải rác cả năm, không có sĩ số ⇒ không còn khái niệm "đợt" ở đây.
 */
export default function PracticeHome() {
	const navigate = useNavigate();
	const [params, setParams] = useSearchParams();
	const perm = usePermission();
	const canEdit = perm.has('courses:update');
	const canApprove = perm.has('courses:approve');
	const canCreate = perm.has('courses:create');
	// Nhập sổ: tạo hồ sơ học viên (trainees:import) + khớp theo CCCD (trainees:read_sensitive)
	const canImportBook = canEdit && perm.has('trainees:import') && perm.has('trainees:read_sensitive');

	// Toàn bộ hồ sơ (bộ lọc/đếm theo nhiều chiều tính ở trình duyệt). Giữ trong cache
	// TanStack Query: rời màn rồi quay lại trong staleTime thì hiện ngay, không tải lại
	// ~1MB; có sự kiện ghi danh / khóa thì tải lại (tab đang ẩn: đợi quay lại — useRealtime).
	const homeQuery = useQuery({
		queryKey: ['practice', 'home'],
		queryFn: () => Promise.all([getPracticePrograms(), getAllPracticeRecords()]),
	});
	const programs: PracticeProgram[] | null = homeQuery.data?.[0] ?? null;
	const rows: PracticeRecordWithSegments[] | null = homeQuery.data?.[1] ?? null;
	const error =
		homeQuery.error && !homeQuery.data ? homeQuery.error.message || 'Không tải được hồ sơ thực hành' : '';
	const { refetch: refetchHome } = homeQuery;
	const [search, setSearch] = useState('');
	const [busy, setBusy] = useState(false);
	const [courses, setCourses] = useState<Course[] | null>(null);
	const [adding, setAdding] = useState(false);
	const [exporting, setExporting] = useState(false);
	const [picked, setPicked] = useState<{ record: PracticeRecordWithSegments; index: number } | null>(null);
	const [importCourse, setImportCourse] = useState<string | null>(null);
	const [refineOpen, setRefineOpen] = useState(false);

	const refresh = useCallback(() => void refetchHome(), [refetchHome]);
	useRealtimeUpdate(['course_enrollment', 'course'], refresh);

	// Vân tay tải riêng: máy chấm công báo thay đổi liên tục, không kéo theo cả danh sách hồ sơ
	const fpQuery = useQuery({ queryKey: ['practice', 'fingerprints'], queryFn: getPracticeFingerprints });
	const { refetch: refetchFp } = fpQuery;
	useRealtimeUpdate(['attendance_device', 'course_enrollment'], () => void refetchFp());
	const fpByTrainee = useMemo(
		() => fpQuery.data && new Map(fpQuery.data.map((f) => [f.trainee_id, f])),
		[fpQuery.data],
	);
	/** 'yes' đã lấy · 'no' chưa lấy · null: chưa tải được, hoặc hồ sơ đã kết thúc (máy đã xóa vân tay sau khóa) */
	const fpOf = useCallback(
		(r: PracticeRecordWithSegments): 'yes' | 'no' | null => {
			if (!fpByTrainee) return null;
			if (fpByTrainee.get(r.trainee_id)?.fingers) return 'yes';
			return OPEN.has(r.stage) ? 'no' : null;
		},
		[fpByTrainee],
	);

	// ─── Bộ lọc (giữ trên URL: thông báo / trang hồ sơ mở thẳng vào đúng bộ lọc) ───
	const programParam = params.get('program') ?? '';
	const showParam = legacyShow(params);
	const show: Show = isShow(showParam) ? showParam : 'open';
	const month = params.get('month') ?? '';
	const roundParam = params.get('round') ?? '';
	const fpParam = params.get('fp');
	const fp = fpByTrainee && (fpParam === 'yes' || fpParam === 'no') ? fpParam : '';
	const setParam = (patch: Record<string, string | null>) =>
		setParams(
			(p) => {
				const next = new URLSearchParams(p);
				next.delete('view');
				next.delete('scope');
				Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
				return next;
			},
			{ replace: true },
		);

	const all = useMemo(() => rows ?? [], [rows]);

	// Chương trình: chỉ những chương trình đang có hồ sơ, đông người đang theo dõi lên đầu
	const programOptions = useMemo(() => {
		const open = new Map<string, number>();
		const total = new Map<string, number>();
		all.forEach((r) => {
			const id = programOf(r);
			total.set(id, (total.get(id) ?? 0) + 1);
			if (OPEN.has(r.stage)) open.set(id, (open.get(id) ?? 0) + 1);
		});
		return (programs ?? [])
			.filter((p) => total.has(p.id))
			.map((p) => ({ p, open: open.get(p.id) ?? 0 }))
			.sort((a, b) => b.open - a.open || a.p.display_order - b.p.display_order);
	}, [programs, all]);
	const program = programOptions.find((o) => o.p.id === programParam)?.p ?? null;
	// Đợt đăng ký (khóa GPHN) đang có hồ sơ
	const roundOptions = useMemo(() => {
		const m = new Map<string, { name: string; n: number }>();
		all.forEach((r) => {
			const cur = m.get(r.course_id);
			m.set(r.course_id, { name: r.course_name, n: (cur?.n ?? 0) + 1 });
		});
		return [...m.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name, 'vi'));
	}, [all]);
	const round = roundOptions.some(([id]) => id === roundParam) ? roundParam : '';
	// Bộ lọc khác: chỉ hiện giá trị đang có hồ sơ
	const refineOptions = useMemo(
		() =>
			REFINE.map((f) => {
				const m = new Map<string, string>();
				all.forEach((r) => {
					const kv = f.of(r);
					if (kv && !m.has(kv[0])) m.set(kv[0], kv[1]);
				});
				return { ...f, value: params.get(f.key) ?? '', options: [...m].sort((a, b) => a[1].localeCompare(b[1], 'vi')) };
			}),
		[all, params],
	);
	const refineCount = refineOptions.filter((f) => f.value).length;
	const showRefine = refineOptions.some((f) => f.options.length > 0) && (refineOpen || refineCount > 0);

	const inProgram = useMemo(
		() =>
			all.filter(
				(r) =>
					(!program || programOf(r) === program.id) &&
					(!round || r.course_id === round) &&
					refineOptions.every((f) => !f.value || f.of(r)?.[0] === f.value),
			),
		[all, program, round, refineOptions],
	);
	// Số hồ sơ của từng lựa chọn "Hiển thị" (theo chương trình đang lọc)
	const showCounts = useMemo(() => {
		const c = {} as Record<Show, number>;
		SHOWS.forEach((x) => (c[x.key] = inProgram.filter(x.match).length));
		return c;
	}, [inProgram]);
	const byShow = useMemo(() => {
		const m = SHOWS.find((x) => x.key === show)!.match;
		return inProgram.filter(m);
	}, [inProgram, show]);
	// Tháng bắt đầu đang có (để chọn) kèm số người — đợt mới nhất lên đầu, chưa có ngày ở cuối
	const months = useMemo(() => {
		const m = new Map<string, number>();
		byShow.forEach((r) => m.set(monthKey(r.start_date), (m.get(monthKey(r.start_date)) ?? 0) + 1));
		return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
	}, [byShow]);
	const monthOk = month && months.some(([k]) => k === month) ? month : '';

	const fpCounts = useMemo(() => {
		const c = { yes: 0, no: 0 };
		byShow.forEach((r) => {
			const v = fpOf(r);
			if (v && (!monthOk || monthKey(r.start_date) === monthOk)) c[v]++;
		});
		return c;
	}, [byShow, monthOk, fpOf]);

	const q = foldText(search.trim());
	// Thứ tự: theo ngày bắt đầu (sắp xong lên đầu); xem hồ sơ đã kết thúc ⇒ mới trước
	const listed = useMemo(() => {
		const list = byShow
			.filter(
				(r) =>
					(!monthOk || monthKey(r.start_date) === monthOk) &&
					(!fp || fpOf(r) === fp) &&
					(!q ||
						foldText(
							[
								r.trainee_name,
								r.practice_code,
								r.trainee_phone,
								r.program_code,
								r.current_department,
								r.current_mentor,
								r.sending_unit,
							]
								.filter(Boolean)
								.join(' '),
						).includes(q)),
			)
			.sort(
				(a, b) =>
					(a.start_date ?? '9999').localeCompare(b.start_date ?? '9999') ||
					a.trainee_name.localeCompare(b.trainee_name, 'vi'),
			);
		return show === 'done' ? list.reverse() : list;
	}, [byShow, monthOk, fp, fpOf, q, show]);
	const pg = useClientPaging(listed, 20);
	const { setPage } = pg;
	// Đổi bộ lọc / từ khóa ⇒ về trang 1
	const refineKey = refineOptions.map((f) => f.value).join('|');
	useEffect(() => setPage(1), [programParam, round, show, monthOk, fp, q, refineKey, setPage]);
	const filterActive = !!program || !!round || show !== 'open' || !!monthOk || !!fp || !!q || refineCount > 0;

	const ensureCourses = useCallback(async () => {
		if (courses) return courses;
		const r = await getCourses({ training_type_id: TRAINING_TYPE.GPHN });
		const list = r.data.filter((c) => c.status !== 'cancelled');
		setCourses(list);
		return list;
	}, [courses]);

	const decide = async (r: PracticeRecordWithSegments, status: 'approved' | 'rejected') => {
		if (
			status === 'rejected' &&
			!(await confirmDialog({
				title: 'Từ chối hồ sơ?',
				message: `Từ chối hồ sơ của ${r.trainee_name}?`,
				confirmLabel: 'Từ chối',
				tone: 'danger',
			}))
		)
			return;
		setBusy(true);
		try {
			await decideEnrollment(r.id, status);
			showToast(
				'success',
				status === 'approved' ? `Đã duyệt ${r.trainee_name} — bước tiếp: xếp lịch` : 'Đã từ chối hồ sơ',
			);
		} catch (e) {
			showToast('error', (e as Error).message || 'Cập nhật thất bại');
		} finally {
			setBusy(false);
			refresh();
		}
	};

	// Tự xếp khoa · ngày · NHD (theo ngày bắt đầu đã nhập của hồ sơ)
	const arrange = async (list: PracticeRecordWithSegments[]) => {
		setBusy(true);
		let ok = 0;
		const failed: string[] = [];
		for (const r of list) {
			try {
				await autoArrangeRotations(r.id, r.start_date ? r.start_date.slice(0, 10) : null);
				ok++;
			} catch (e) {
				failed.push(`${r.trainee_name}: ${(e as Error).message}`);
			}
		}
		setBusy(false);
		showToast(
			failed.length ? (ok ? 'info' : 'error') : 'success',
			failed.length
				? `Đã xếp lịch ${ok} hồ sơ · ${failed.length} không xếp được — ${failed[0]}`
				: `Đã xếp lịch ${ok} hồ sơ`,
		);
		refresh();
	};

	const finishEarly = async (r: PracticeRecordWithSegments) => {
		setBusy(true);
		const done = await completeEarly(r.id, r.trainee_name, r.segments);
		setBusy(false);
		if (done) refresh();
	};

	const openAdd = async () => {
		try {
			const list = await ensureCourses();
			if (!list.length) {
				showToast('info', 'Chưa có sổ thực hành (khóa GPHN) nào — tạo ở mục "Sổ theo năm" trước');
				return;
			}
			setAdding(true);
		} catch (e) {
			showToast('error', (e as Error).message || 'Không tải được sổ thực hành');
		}
	};

	// Nhập Excel vào 1 đợt: đợt đang lọc, đợt duy nhất có hồ sơ, hoặc đợt GPHN duy nhất
	const openImport = async () => {
		if (round || roundOptions.length === 1) {
			setImportCourse(round || roundOptions[0][0]);
			return;
		}
		try {
			const list = await ensureCourses();
			if (list.length === 1) setImportCourse(list[0].id);
			else
				showToast(
					'info',
					list.length ? 'Chọn đợt ở bộ lọc "Đợt" trước khi nhập Excel' : 'Chưa có đợt thực hành nào — tạo đợt trước',
				);
		} catch (e) {
			showToast('error', (e as Error).message || 'Không tải được đợt thực hành');
		}
	};

	// Xuất đúng danh sách đang lọc (mọi trang, giữ thứ tự trên bảng)
	const doExport = async () => {
		setExporting(true);
		try {
			saveBlob(
				await exportPracticeRecords(listed.map((r) => r.id)),
				`danh-sach-thuc-hanh-gphn_${formatDateVN(new Date()).replace(/\//g, '-')}.xlsx`,
			);
		} catch (e) {
			showToast('error', (e as Error).message || 'Không xuất được Excel');
		} finally {
			setExporting(false);
		}
	};

	const unscheduledRows = show === 'unscheduled' ? listed : [];

	const headerActions = (
		<>
			{canEdit && (
				<ToolButton
					label='Nhập kết quả vòng'
					hint='Vòng đã kết thúc chưa có kết quả — nhập hộ hàng loạt từ phiếu của người hướng dẫn'
					icon={<ClipboardCheckSvg />}
					onClick={() => navigate('/admin/practice-results')}
				/>
			)}
			<ToolButton
				label='Báo cáo năm'
				hint='Số thực hành / hoàn thành theo chương trình, 01/10 → 30/09, xuất Excel'
				icon={<BarChartSvg />}
				onClick={() => navigate('/admin/gphn/bao-cao')}
			/>
			<ToolButton
				label='Xuất Excel'
				hint='Danh sách đang lọc theo mẫu chuyển cổng: thông tin học viên + từng khoa thực hành, người hướng dẫn'
				icon={<DownloadSvg />}
				disabled={exporting || !listed.length}
				onClick={() => void doExport()}
			/>
			{canImportBook && (
				<ToolButton
					label='Nhập Excel'
					hint='Nhập thông tin học viên hoặc sổ thực hành từ Excel vào đợt đang chọn ở bộ lọc "Đợt"'
					icon={<UploadSvg />}
					onClick={() => void openImport()}
				/>
			)}
			{canCreate && (
				<Button
					icon={<PlusSvg />}
					onClick={() => void openAdd()}
				>
					Thêm học viên
				</Button>
			)}
		</>
	);

	const showLabel = (x: (typeof SHOWS)[number]) => `${x.todo ? '· ' : ''}${x.label} (${showCounts[x.key] ?? 0})`;

	return (
		<AdminLayout
			pageTitle='Thực hành cấp GPHN'
			pageSubtitle='Mọi học viên trong một bảng — lọc theo chương trình, việc cần làm, tháng bắt đầu'
			breadcrumbs={[{ label: 'Đào tạo' }]}
			headerActions={headerActions}
		>
			{error && <div className={s.error}>{error}</div>}
			<div className={s.card}>
				{/* Hàng bộ lọc — tất cả ở 1 chỗ, ngay trên bảng */}
				<div className={s.filters}>
					<select
						className={`${s.filter} ${s.filterWide} ${program ? s.filterOn : ''}`}
						data-active={!!program || undefined}
						aria-label='Chương trình'
						value={program?.id ?? ''}
						onChange={(e) => setParam({ program: e.target.value || null, month: null })}
					>
						<option value=''>Chương trình: tất cả</option>
						{programOptions.map(({ p, open }) => (
							<option
								key={p.id}
								value={p.id}
							>
								{programShortName(p.name)}
								{p.code ? ` — ${p.code}` : ''} ({open})
							</option>
						))}
					</select>
					{roundOptions.length > 1 && (
						<select
							className={`${s.filter} ${round ? s.filterOn : ''}`}
							data-active={!!round || undefined}
							aria-label='Đợt đăng ký'
							value={round}
							onChange={(e) => setParam({ round: e.target.value || null, month: null })}
						>
							<option value=''>Đợt: tất cả</option>
							{roundOptions.map(([id, o]) => (
								<option
									key={id}
									value={id}
								>
									{o.name} ({o.n})
								</option>
							))}
						</select>
					)}
					<select
						className={`${s.filter} ${show !== 'open' ? s.filterOn : ''}`}
						data-active={show !== 'open' || undefined}
						aria-label='Hiển thị'
						value={show}
						onChange={(e) => setParam({ show: e.target.value === 'open' ? null : e.target.value, month: null })}
					>
						{SHOWS.filter((x) => !x.todo || showCounts[x.key] > 0 || x.key === show).map((x) => (
							<option
								key={x.key}
								value={x.key}
							>
								{showLabel(x)}
							</option>
						))}
					</select>
					{months.length > 1 && (
						<select
							className={`${s.filter} ${monthOk ? s.filterOn : ''}`}
							data-active={!!monthOk || undefined}
							aria-label='Tháng bắt đầu'
							value={monthOk}
							onChange={(e) => setParam({ month: e.target.value || null })}
						>
							<option value=''>Tháng bắt đầu: tất cả</option>
							{months.map(([k, n]) => (
								<option
									key={k || 'none'}
									value={k}
								>
									{k ? `Tháng ${k.slice(5, 7)}/${k.slice(0, 4)}` : 'Chưa có ngày'} ({n})
								</option>
							))}
						</select>
					)}
					{fpByTrainee && (
						<select
							className={`${s.filter} ${fp ? s.filterOn : ''}`}
							data-active={!!fp || undefined}
							aria-label='Vân tay'
							value={fp}
							onChange={(e) => setParam({ fp: e.target.value || null })}
						>
							<option value=''>Vân tay: tất cả</option>
							<option value='yes'>Đã lấy vân tay ({fpCounts.yes})</option>
							<option value='no'>Chưa lấy vân tay ({fpCounts.no})</option>
						</select>
					)}
					<div className={s.search}>
						<SearchInput
							value={search}
							onChange={setSearch}
							placeholder='Tìm tên, mã, SĐT…'
							aria-label='Tìm theo tên, mã thực hành, SĐT, khoa, người hướng dẫn'
						/>
					</div>
					{refineOptions.some((f) => f.options.length > 0) && (
						<Button
							variant='secondary'
							size='sm'
							icon={<FilterSvg />}
							aria-expanded={showRefine}
							aria-controls='practice-refine-filters'
							onClick={() => setRefineOpen((v) => !v)}
						>
							Bộ lọc khác{refineCount > 0 ? ` (${refineCount})` : ''}
						</Button>
					)}
					{filterActive && (
						<button
							type='button'
							className={s.linkBtn}
							onClick={() => {
								setSearch('');
								setParam({ program: null, round: null, show: null, month: null, fp: null, dept: null, mentor: null, unit: null });
							}}
						>
							<span className='icon-label'><XSvg aria-hidden='true' />Xóa bộ lọc</span></button>
					)}
					{canEdit && unscheduledRows.length > 0 && (
						<Button
							size='sm'
							icon={<CalendarSvg />}
							loading={busy}
							onClick={() => void arrange(unscheduledRows)}
						>
							Xếp lịch {unscheduledRows.length} hồ sơ
						</Button>
					)}
				</div>
				{showRefine && (
					<div
						id='practice-refine-filters'
						className={s.filters}
					>
						{refineOptions.map(
							(f) =>
								f.options.length > 0 && (
									<select
										key={f.key}
										className={`${s.filter} ${f.value ? s.filterOn : ''}`}
										data-active={!!f.value || undefined}
										aria-label={f.label}
										value={f.value}
										onChange={(e) => setParam({ [f.key]: e.target.value || null, month: null })}
									>
										<option value=''>{f.label}: tất cả</option>
										{f.options.map(([v, name]) => (
											<option
												key={v}
												value={v}
											>
												{name}
											</option>
										))}
									</select>
								),
						)}
					</div>
				)}
				{program && (
					<div className={s.programInfo}>
						<b>{program.code || programShortName(program.name)}</b>
						{[
							durationText(program.duration_value, program.duration_unit),
							program.rounds.length ? `${program.rounds.length} vòng` : null,
						]
							.filter(Boolean)
							.map((t) => ` · ${t}`)}
						{program.rounds.length > 0 && <span className={s.rounds}>{roundsText(program.rounds)}</span>}
					</div>
				)}

				{!rows ? (
					!error && <InlineLoading />
				) : pg.paged.length === 0 ? (
					<div className={s.empty}>
						{filterActive ? 'Không có học viên khớp bộ lọc.' : 'Chưa có học viên đang thực hành.'}
					</div>
				) : (
					<>
						<div className={s.tableScroll}>
							<table className={`${tbl.table} ${s.table}`}>
								<thead>
									<tr>
										<th className={`${tbl.th} ${tbl.tdIdx}`}>STT</th>
										<th className={`${tbl.th} ${s.colWho}`}>Học viên</th>
										<th className={`${tbl.th} ${s.colProgram}`}>Chương trình</th>
										<th className={`${tbl.th} ${s.colTime}`}>Thời gian</th>
										<th className={`${tbl.th} ${s.colBar}`}>Tiến độ các vòng khoa</th>
										<th className={`${tbl.th} ${s.colFp}`}>Vân tay</th>
										<th className={`${tbl.th} ${s.colStatus}`}>Trạng thái</th>
										<th className={`${tbl.th} ${tbl.tdActions}`}>Thao tác</th>
									</tr>
								</thead>
								<tbody>
									{pg.paged.map((r, i) => {
										const st = statusOf(r);
										const fpState = fpOf(r);
										const fpInfo = fpByTrainee?.get(r.trainee_id);
										const doneCount = r.segments.filter((g) => g.phase === 'passed').length;
										return (
											<tr
												key={r.id}
												className={tbl.tr}
											>
												<td className={`${tbl.td} ${tbl.tdIdx}`}>{pg.offset + i + 1}</td>
												<td className={`${tbl.td} ${s.one}`}>
													<Link
														className={tbl.cellLink}
														to={`/admin/practice-records/${r.id}`}
														title={[r.trainee_name, r.practice_code, r.trainee_phone].filter(Boolean).join(' · ')}
													>
														{r.trainee_name}
													</Link>
													{r.practice_code && <span className={s.code}>{r.practice_code}</span>}
												</td>
												<td
													className={`${tbl.td} ${s.one}`}
													title={r.program_name ?? undefined}
												>
													{r.program_name ? (
														programShortName(r.program_name)
													) : (
														<span className={s.muted}>Chưa chọn</span>
													)}
												</td>
												<td
													className={`${tbl.td} ${s.nowrap}`}
													title={`${formatDateVN(r.start_date) || '…'} – ${formatDateVN(r.end_date) || '…'}`}
												>
													{shortDate(r.start_date)} – {shortDate(r.end_date)}
												</td>
												<td className={tbl.td}>
													<div className={s.barLine}>
														<div className={s.barGrow}>
															<ProgressBar
																segments={r.segments}
																from={r.start_date}
																to={r.end_date}
																ariaLabel={`Các vòng khoa của ${r.trainee_name}`}
																onSelect={(g) =>
																	setPicked({ record: r, index: r.segments.findIndex((x) => x.id === g.id) })
																}
															/>
														</div>
														{r.segments.length > 0 && (
															<span
																className={s.barCount}
																title='Số vòng đạt / tổng số vòng'
															>
																{doneCount}/{r.segments.length}
															</span>
														)}
													</div>
												</td>
												<td
													className={`${tbl.td} ${s.status} ${s.nowrap} ${s[fpState === 'yes' ? 'st_green' : fpState === 'no' ? 'st_amber' : 'st_muted']}`}
													title={
														fpState === 'yes'
															? fpInfo?.devices.join(', ') || undefined
															: fpState === 'no'
																? fpInfo?.on_device
																	? 'Đã có tên trên máy chấm công, chưa lấy vân tay'
																	: 'Chưa có tên trên máy chấm công'
																: undefined
													}
												>
													{fpState === 'yes' ? `Đã lấy · ${fpInfo?.fingers} ngón` : fpState === 'no' ? 'Chưa lấy' : '—'}
												</td>
												<td
													className={`${tbl.td} ${s.status} ${s[`st_${st.tone}`]}`}
													title={st.text}
												>
													<span className={s.two}>{st.text}</span>
												</td>
												<td className={`${tbl.td} ${tbl.tdActions}`}>
													<RowActions>
														{canApprove && r.stage === 'pending' && (
															<>
																<RowAction
																	title='Duyệt hồ sơ'
																	disabled={busy}
																	onClick={() => void decide(r, 'approved')}
																>
																	<CheckSvg />
																</RowAction>
																<RowAction
																	title='Từ chối'
																	danger
																	disabled={busy}
																	onClick={() => void decide(r, 'rejected')}
																>
																	<XSvg />
																</RowAction>
															</>
														)}
														{canEdit && r.stage === 'unscheduled' && (
															<RowAction
																title='Tự xếp lịch'
																disabled={busy}
																onClick={() => void arrange([r])}
															>
																<CalendarSvg />
															</RowAction>
														)}
														{canEdit && r.stage === 'practicing' && canCompleteEarly(r.segments) && (
															<RowAction
																title='Hoàn thành sớm'
																disabled={busy}
																onClick={() => void finishEarly(r)}
															>
																<CheckSvg />
															</RowAction>
														)}
														<RowAction
															title='Mở hồ sơ'
															onClick={() => navigate(`/admin/practice-records/${r.id}`)}
														>
															<EyeSvg />
														</RowAction>
													</RowActions>
												</td>
											</tr>
										);
									})}
								</tbody>
							</table>
						</div>
						<Pagination
							{...pg.pagination}
							itemLabel='học viên'
						/>
					</>
				)}
			</div>
			<div className={s.legendWrap}>
				<ProgressLegend />
			</div>

			<SegmentDrawer
				open={!!picked}
				onClose={() => setPicked(null)}
				enrollmentId={picked?.record.id ?? ''}
				traineeName={picked?.record.trainee_name ?? ''}
				who={picked ? picked.record.practice_code || picked.record.trainee_name : ''}
				segment={(picked && (picked.record.segments[picked.index] as PracticeSegment | undefined)) ?? null}
				index={picked?.index ?? 0}
				no={picked ? rotationNo(picked.record.segments, picked.index) : 1}
				total={picked?.record.segments.length ?? 0}
			/>

			{adding && courses && (
				<AddPracticeRecordModal
					courses={courses}
					defaultCourseId={defaultCourseOf(courses)}
					defaultProgramId={program && program.id !== NO_PROGRAM ? program.id : undefined}
					programs={programs ?? []}
					onClose={() => setAdding(false)}
					onAdded={(id) => {
						setAdding(false);
						refresh();
						navigate(`/admin/practice-records/${id}`);
					}}
				/>
			)}
			{importCourse && (
				<PracticeBookImportModal
					courseId={importCourse}
					onClose={() => setImportCourse(null)}
					onImported={refresh}
				/>
			)}
		</AdminLayout>
	);
}
