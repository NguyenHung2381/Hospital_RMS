import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { CheckSvg, EditSvg, EyeOffSvg, EyeSvg, PlusSvg, QrSvg } from '@/assets/icons';
import AdminLayout from '@/layouts/AdminLayout';
import { useRealtimeUpdate } from '@/layouts/hooks/useRealtime';
import { getCourses } from '@/features/course/api/courseApi';
import { CourseRegisterLinkModal } from '@/features/course/components/CourseRegisterLinkModal';
import { TRAINING_TYPE, type Course } from '@/features/course/types/course.type';
import { Badge, Button, InlineLoading, RowAction, RowActions } from '@/shared/components';
import type { BadgeTone } from '@/shared/components';
import tbl from '@/shared/components/Table/Table.module.css';
import { usePermission } from '@/shared/hooks/usePermission';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN, toIsoDate } from '@/shared/utils/formatDate';
import { getAllPracticeRecords, getPracticePrograms, saveRegistrationRound } from '../api/practiceApi';
import { OpenProgramsCell } from '../components/OpenProgramsCell';
import { RoundFormModal } from '../components/RoundFormModal';
import type { PracticeProgram, PracticeRecordWithSegments } from '../types/practice.type';
import s from './RegistrationRounds.module.css';

type RoundState = { label: string; tone: BadgeTone; order: number };
/** Trạng thái nhận đăng ký của đợt hôm nay. */
const stateOf = (c: Course): RoundState => {
	if (!c.is_public_registration) return { label: 'Ngừng nhận', tone: 'gray', order: 3 };
	if (c.is_rolling) return { label: 'Đang nhận · liên tục', tone: 'green', order: 0 };
	if (c.enrollment_open) return { label: 'Đang nhận', tone: 'green', order: 0 };
	const today = toIsoDate(new Date());
	if (c.enrollment_start_date && c.enrollment_start_date.slice(0, 10) > today)
		return { label: 'Sắp mở', tone: 'blue', order: 1 };
	return { label: 'Đã đóng', tone: 'gray', order: 2 };
};

/**
 * Đợt đăng ký thực hành GPHN: mỗi đợt mở 1 số chương trình trong 1 khoảng thời gian (hoặc liên
 * tục), có link + mã QR riêng — học viên quét mã chỉ thấy các chương trình của đợt. Đợt là khóa
 * GPHN nên hồ sơ đăng ký vào thẳng màn "Thực hành" như mọi hồ sơ khác.
 */
export default function RegistrationRounds() {
	const navigate = useNavigate();
	const perm = usePermission();
	const canCreate = perm.has('courses:create');
	const canEdit = perm.has('courses:update');

	const [rounds, setRounds] = useState<Course[] | null>(null);
	const [programs, setPrograms] = useState<PracticeProgram[]>([]);
	const [records, setRecords] = useState<PracticeRecordWithSegments[]>([]);
	const [error, setError] = useState('');
	const [refreshKey, setRefreshKey] = useState(0);
	const [editing, setEditing] = useState<Course | 'new' | null>(null);
	const [qr, setQr] = useState<Course | null>(null);
	const [busy, setBusy] = useState<string | null>(null);

	const refresh = useCallback(() => setRefreshKey((k) => k + 1), []);
	useRealtimeUpdate(['course', 'course_enrollment'], refresh);

	useEffect(() => {
		let cancelled = false;
		Promise.all([getCourses({ training_type_id: TRAINING_TYPE.GPHN }), getPracticePrograms(), getAllPracticeRecords()])
			.then(([c, p, r]) => {
				if (cancelled) return;
				setRounds(c.data.filter((x) => x.status !== 'cancelled'));
				setPrograms(p);
				setRecords(r);
				setError('');
			})
			.catch((e: Error) => !cancelled && setError(e.message || 'Không tải được đợt đăng ký'));
		return () => {
			cancelled = true;
		};
	}, [refreshKey]);

	const programName = useMemo(() => new Map(programs.map((p) => [p.id, p])), [programs]);
	// Số hồ sơ theo đợt → chương trình (khóa bỏ chọn chương trình đã có người đăng ký)
	const used = useMemo(() => {
		const m = new Map<string, Map<string, number>>();
		records.forEach((r) => {
			if (!r.program_id) return;
			if (!m.has(r.course_id)) m.set(r.course_id, new Map());
			const inner = m.get(r.course_id)!;
			inner.set(r.program_id, (inner.get(r.program_id) ?? 0) + 1);
		});
		return m;
	}, [records]);
	const sorted = useMemo(
		() =>
			[...(rounds ?? [])].sort((a, b) => {
				const sa = stateOf(a);
				const diff = sa.order - stateOf(b).order;
				if (diff) return diff;
				// Đợt theo tháng: sắp mở xếp tháng gần trước, còn lại xếp tháng mới trước
				const da = a.enrollment_start_date?.slice(0, 10) ?? '';
				const db = b.enrollment_start_date?.slice(0, 10) ?? '';
				if (da !== db) return sa.order === 1 ? da.localeCompare(db) : db.localeCompare(da);
				return b.created_at.localeCompare(a.created_at);
			}),
		[rounds],
	);

	const togglePublic = async (c: Course) => {
		setBusy(c.id);
		try {
			await saveRegistrationRound(c.id, { is_public_registration: !c.is_public_registration });
			showToast('success', c.is_public_registration ? `Đã ngừng nhận đăng ký: ${c.name}` : `Đã mở lại: ${c.name}`);
			refresh();
		} catch (e) {
			showToast('error', (e as Error).message || 'Cập nhật thất bại');
		} finally {
			setBusy(null);
		}
	};

	const period = (c: Course) =>
		c.is_rolling
			? 'Liên tục'
			: c.enrollment_start_date || c.enrollment_end_date
				? `${formatDateVN(c.enrollment_start_date) || '…'} – ${formatDateVN(c.enrollment_end_date) || '…'}`
				: 'Chưa đặt ngày';

	return (
		<AdminLayout
			pageTitle='Đợt đăng ký thực hành GPHN'
			pageSubtitle='Mỗi đợt mở một số chương trình theo tháng hoặc một khoảng thời gian, có mã QR riêng để học viên đăng ký'
			breadcrumbs={[{ label: 'Đào tạo' }]}
			headerActions={
				canCreate && (
					<Button
						icon={<PlusSvg />}
						onClick={() => setEditing('new')}
					>
						Tạo đợt đăng ký
					</Button>
				)
			}
		>
			{error && <div className={s.error}>{error}</div>}
			{!rounds ? (
				!error && <InlineLoading />
			) : sorted.length === 0 ? (
				<div className={s.empty}>
					<b>Chưa có đợt đăng ký nào</b>
					<p>Tạo đợt, chọn các chương trình mở rồi in mã QR để học viên quét và đăng ký.</p>
				</div>
			) : (
				<div className={s.card}>
					<div className={s.tableScroll}>
						<table className={`${tbl.table} ${s.table}`}>
							<thead>
								<tr>
									<th className={`${tbl.th} ${s.colName}`}>Đợt</th>
									<th className={`${tbl.th} ${s.colState}`}>Trạng thái</th>
									<th className={`${tbl.th} ${s.colPrograms}`}>Chương trình mở</th>
									<th className={`${tbl.th} ${s.colCount}`}>Đăng ký</th>
									<th className={`${tbl.th} ${tbl.tdActions}`}>Thao tác</th>
								</tr>
							</thead>
							<tbody>
								{sorted.map((c) => {
									const st = stateOf(c);
									return (
										<tr
											key={c.id}
											className={tbl.tr}
										>
											<td className={tbl.td}>
												<span className={s.name}>{c.name}</span>
												<span className={s.period}>Nhận đăng ký: {period(c)}</span>
											</td>
											<td className={tbl.td}>
												<Badge tone={st.tone}>{st.label}</Badge>
											</td>
											<td className={tbl.td}>
												<OpenProgramsCell
													programs={c.program_ids.map((id) => programName.get(id) ?? { id, code: null, name: id })}
												/>
											</td>
											<td className={`${tbl.td} ${s.nowrap}`}>
												<b>{c.enrollment_count}</b>
												{c.pending_count > 0 && (
													<span
														className={s.pending}
														title='Hồ sơ chờ duyệt'
													>
														{c.pending_count} chờ duyệt
													</span>
												)}
											</td>
											<td className={`${tbl.td} ${tbl.tdActions}`}>
												<RowActions>
													<RowAction
														title='Chia sẻ đợt này'
														onClick={() => setQr(c)}
													>
														<QrSvg />
													</RowAction>
													{canEdit && (
														<RowAction
															title='Sửa đợt'
															onClick={() => setEditing(c)}
														>
															<EditSvg />
														</RowAction>
													)}
													<RowAction
														title='Xem hồ sơ của đợt'
														onClick={() => navigate(`/admin/gphn?round=${encodeURIComponent(c.id)}&show=all`)}
													>
														<EyeSvg />
													</RowAction>
													{canEdit && (
														<RowAction
															title={c.is_public_registration ? 'Ngừng nhận đăng ký' : 'Mở lại nhận đăng ký'}
															disabled={busy === c.id}
															onClick={() => void togglePublic(c)}
														>
															{c.is_public_registration ? <EyeOffSvg /> : <CheckSvg />}
														</RowAction>
													)}
												</RowActions>
											</td>
										</tr>
									);
								})}
							</tbody>
						</table>
					</div>
				</div>
			)}

			{editing && (
				<RoundFormModal
					round={editing === 'new' ? null : editing}
					programs={programs}
					usedPrograms={editing === 'new' ? new Map() : (used.get(editing.id) ?? new Map())}
					existing={rounds ?? []}
					onClose={() => setEditing(null)}
					onSaved={(saved, isNew) => {
						setEditing(null);
						refresh();
						// 1 đợt mới ⇒ mở luôn mã QR để in / gửi (tạo nhiều tháng: mỗi đợt có QR riêng ở bảng)
						if (isNew && saved.length === 1) setQr(saved[0]);
					}}
				/>
			)}
			{qr && (
				<CourseRegisterLinkModal
					course={qr}
					noun='đợt'
					onClose={() => setQr(null)}
				/>
			)}
		</AdminLayout>
	);
}
