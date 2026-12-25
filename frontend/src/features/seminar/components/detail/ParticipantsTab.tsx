import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
	BadgeSvg,
	CheckSvg,
	ChevRSvg,
	FilePdfSvg,
	FingerprintSvg,
	PlusSvg,
	UploadSvg,
	UserCheckSvg,
	UsersSvg,
	XSvg,
} from '@/assets/icons';
import { Badge, TableTools } from '@/shared/components';
import { Pagination } from '@/shared/components/Table/Pagination';
import { BulkBar, BulkButton, SelectCheckbox } from '@/shared/components/Table/RowSelect';
import sel from '@/shared/components/Table/RowSelect.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { SearchInput } from '@/shared/components/Table/TableToolbar';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { useRowSelection } from '@/shared/hooks/useRowSelection';
import { showToast } from '@/shared/utils/feedback';
import { bulkToast, runBulk } from '@/shared/utils/runBulk';
import { foldText } from '@/shared/utils/helper';
import { cx } from '@/shared/utils/cx';
import { RequiredAbsenteesCard } from '../RequiredAbsenteesCard';
import { bulkCheckIn, bulkMarkTestDone, undoCheckInParticipant, unmarkTestDone } from '../../api/seminarApi';
import sem from '../../pages/Seminar.module.css';
import {
	PARTICIPATION_LABELS,
	SOURCE_LABELS,
	type ParticipantSource,
	type ParticipationType,
	type SeminarParticipant,
	type SeminarTest,
	type SeminarTestResult,
} from '../../types/seminar.type';
import s from './Detail.module.css';
import { CheckinAction, CmeAction, TestDoneAction } from './CheckinAction';
import {
	activeTests,
	cmeEligible,
	fullName,
	hasTicket,
	needsCheckIn,
	needsSign,
	needsTest,
	resultOf,
	testMax,
	testPassed,
	testScore,
	todoGroups,
	unitOf,
} from './detailUtils';
import type { TabProps } from './types';

const SOURCES: ParticipantSource[] = ['internal', 'external'];

/** Giá trị lọc cho người chưa có khoa/đơn vị */
const NO_UNIT = '__none__';


/**
 * Tab "Người tham gia": mỗi dòng có sẵn bước kế tiếp của từng việc (điểm danh, làm bài, CME) để
 * bấm thẳng; bấm vào dòng mở drawer đủ thông tin. Chọn nhiều dòng thì làm hàng loạt và lựa chọn
 * được giữ lại để làm tiếp bước sau (điểm danh → làm bài → cấp số → ký nhận).
 */
export function ParticipantsTab({
	seminar: sm,
	participants,
	perms,
	actions,
	ht,
	openId,
	onRefresh,
	onBulkDelete,
	busy,
}: TabProps & {
	openId: string | null;
	onRefresh: () => void;
	onBulkDelete: (ids: string[]) => Promise<void>;
	busy: boolean;
}) {
	// Lọc theo việc còn thiếu — nằm ở ?todo= để tab Tổng quan mở thẳng đúng nhóm người
	const [params, setParams] = useSearchParams();
	const todo = params.get('todo') ?? 'all';
	const setTodo = (key: string) =>
		setParams(
			(prev) => {
				const next = new URLSearchParams(prev);
				if (key === 'all') next.delete('todo');
				else next.set('todo', key);
				return next;
			},
			{ replace: true },
		);
	const [role, setRole] = useState<'all' | ParticipationType>('all');
	/** '' = tất cả · '<nguồn>|' = cả nội viện / ngoại viện · '<nguồn>|<khoa>' = một khoa / đơn vị */
	const [unit, setUnit] = useState('');
	const [q, setQ] = useState('');
	const hosted = sm.scope === 'hosted';
	const tests = activeTests(sm);
	const hasTest = tests.length > 0;

	const roleCount = useMemo(() => {
		const m: Partial<Record<ParticipationType, number>> = {};
		for (const p of participants) m[p.participation_type] = (m[p.participation_type] ?? 0) + 1;
		return m;
	}, [participants]);

	/** Khoa/phòng (nội viện) và đơn vị (ngoại viện) có trong danh sách, kèm số người */
	const unitGroups = useMemo(
		() =>
			SOURCES.map((source) => {
				const m = new Map<string, number>();
				let total = 0;
				for (const p of participants) {
					if (p.source !== source) continue;
					total++;
					const u = unitOf(p) || NO_UNIT;
					m.set(u, (m.get(u) ?? 0) + 1);
				}
				const units = [...m.entries()].sort(([a], [b]) =>
					a === NO_UNIT ? 1 : b === NO_UNIT ? -1 : a.localeCompare(b, 'vi'),
				);
				return { source, total, units };
			}).filter((g) => g.total),
		[participants],
	);

	/** Khớp vai trò + khoa/đơn vị + ô tìm; số trên các mục "việc còn thiếu" đếm trong nhóm này */
	const base = useMemo(() => {
		const needle = foldText(q.trim());
		return participants.filter((p) => {
			if (role !== 'all' && p.participation_type !== role) return false;
			if (unit && unit !== `${p.source}|` && unit !== `${p.source}|${unitOf(p) || NO_UNIT}`) return false;
			if (!needle) return true;
			const hay = [
				p.full_name,
				p.title_prefix,
				p.phone,
				p.email,
				p.organization,
				p.user_department_name,
				p.department_raw,
				p.cme_certificate_no,
				p.staff_number ?? p.user_staff_number,
			]
				.filter((x) => x != null && x !== '')
				.join(' ');
			return foldText(hay).includes(needle);
		});
	}, [participants, role, unit, q]);

	const todos = useMemo(
		() => [
			{ key: 'all', label: 'Tất cả', items: base },
			...todoGroups(base, sm).flatMap((g) =>
				// Người đã làm bài không phải việc còn thiếu nên không nằm trong todoGroups (tab Tổng quan dùng chung)
				g.key === 'test'
					? [g, { key: 'tested', label: 'Đã làm bài', items: base.filter((p) => !needsTest(p)) }]
					: [g],
			),
		],
		[base, sm],
	);
	const filtered = todos.find((t) => t.key === todo)?.items ?? base;

	const pg = useClientPaging(filtered);
	// Ô chọn ở tiêu đề chọn hết danh sách đang lọc, không chỉ trang đang xem
	const rowSel = useRowSelection(filtered.map((p) => p.id));
	// Người đã chọn vẫn tính cả khi vừa rời bộ lọc (điểm danh xong thì không còn "Chưa điểm danh")
	const selected = participants.filter((p) => rowSel.isSelected(p.id));
	const hiddenSelected = selected.length - filtered.filter((p) => rowSel.isSelected(p.id)).length;
	const numberedSelected = selected.filter((p) => p.cme_seq != null).length;
	const issuable = selected.filter((p) => p.cme_seq == null && cmeEligible(p, sm));
	const notEligible = selected.length - numberedSelected - issuable.length;
	const signable = selected.filter(needsSign);
	const certTargets = selected.filter((p) => !!p.cme_certificate_no);
	const toCheckIn = selected.filter(needsCheckIn);
	const toTestDone = selected.filter(needsTest);
	const [marking, setMarking] = useState(false);

	const undoBulk = async (kind: 'checkin' | 'test_done', ids: string[]) => {
		const undo = kind === 'checkin' ? undoCheckInParticipant : unmarkTestDone;
		const { okIds, failedCount, results } = await runBulk<unknown>(ids, (pid) => undo(sm.id, pid));
		// Vd đã cấp số CME sau khi điểm danh: máy chủ từ chối — nói rõ lý do, không chỉ "n lỗi"
		const why = results.find((r) => r.status === 'rejected')?.reason;
		showToast(
			failedCount ? 'error' : 'success',
			bulkToast('hoàn tác', okIds.size, failedCount, 'người') + (why instanceof Error ? `: ${why.message}` : ''),
		);
		onRefresh();
	};
	const markBulk = async (kind: 'checkin' | 'test_done') => {
		const targets = kind === 'checkin' ? toCheckIn : toTestDone;
		if (!targets.length) return;
		setMarking(true);
		try {
			const ids = targets.map((p) => p.id);
			const r = kind === 'checkin' ? await bulkCheckIn(sm.id, ids) : await bulkMarkTestDone(sm.id, ids);
			const what = kind === 'checkin' ? 'điểm danh' : 'tích làm bài';
			// Có người đã được ghi từ nơi khác, hoặc đã có số CME (server không cho huỷ điểm danh) → không hoàn tác cả lượt
			const canUndo = !r.skipped && (kind === 'test_done' || targets.every((p) => p.cme_seq == null));
			showToast(
				'success',
				`Đã ${what} ${r.updated} người${r.skipped ? ` (${r.skipped} người đã có từ trước)` : ''}`,
				canUndo ? { label: 'Hoàn tác', key: 'seminar-mark', onClick: () => void undoBulk(kind, ids) } : undefined,
			);
			onRefresh();
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Thao tác hàng loạt thất bại');
		} finally {
			setMarking(false);
		}
	};

	/** Đổi bộ lọc: về trang 1, bỏ chọn. Riêng ô tìm giữ lựa chọn để tìm – tích – tìm tiếp. */
	const resetView = () => {
		pg.setPage(1);
		rowSel.clearSelection();
	};
	const isFiltered = todo !== 'all' || role !== 'all' || !!unit || !!q.trim();
	const clearFilters = () => {
		setTodo('all');
		setRole('all');
		setUnit('');
		setQ('');
		resetView();
	};

	return (
		<>
			<div className={sem.tableCard}>
				<div className={cx(sem.tableHeader, s.headerJoined)}>
					<div className={s.searchSlot}>
						<SearchInput
							value={q}
							onChange={(v) => {
								setQ(v);
								pg.setPage(1);
							}}
							placeholder='Tìm tên, khoa, SĐT…'
						/>
					</div>
					<select
						className={cx(sem.filterSelect, s.unitSelect)}
						aria-label='Lọc theo khoa/phòng, đơn vị'
						value={unit}
						onChange={(e) => {
							setUnit(e.target.value);
							resetView();
						}}
					>
						<option value=''>Tất cả khoa, đơn vị</option>
						{unitGroups.map((g) => (
							<optgroup
								key={g.source}
								label={SOURCE_LABELS[g.source]}
							>
								<option value={`${g.source}|`}>
									Tất cả {SOURCE_LABELS[g.source].toLowerCase()} ({g.total})
								</option>
								{g.units.map(([u, n]) => (
									<option
										key={u}
										value={`${g.source}|${u}`}
									>
										{u === NO_UNIT ? 'Chưa ghi khoa/đơn vị' : u} ({n})
									</option>
								))}
							</optgroup>
						))}
					</select>
					{/* Ai cũng cùng một vai trò thì ô lọc này vô ích */}
					{(Object.keys(roleCount).length > 1 || role !== 'all') && (
						<select
							className={sem.filterSelect}
							aria-label='Lọc theo vai trò'
							value={role}
							onChange={(e) => {
								setRole(e.target.value as typeof role);
								resetView();
							}}
						>
							<option value='all'>Tất cả vai trò</option>
							{(Object.keys(PARTICIPATION_LABELS) as ParticipationType[])
								.filter((k) => roleCount[k] || k === role)
								.map((k) => (
									<option
										key={k}
										value={k}
									>
										{PARTICIPATION_LABELS[k]} ({roleCount[k] ?? 0})
									</option>
								))}
						</select>
					)}
					<TableTools
						items={[
							perms.canImport && {
								key: 'import',
								label: 'Nhập Excel',
								hint: 'Thêm người tham gia hàng loạt từ file Excel',
								icon: <UploadSvg />,
								onClick: actions.openImport,
							},
							perms.canImport &&
								sm.checkin_methods?.device !== false && {
									key: 'device',
									label: 'Lấy từ máy chấm công',
									hint: 'Lấy cán bộ nội viện đã chấm vân tay ở máy dành cho hội nghị',
									icon: <FingerprintSvg />,
									onClick: actions.openDeviceImport,
								},
							perms.canUpdate &&
								ht && {
									key: 'staff',
									label: 'Thêm theo khoa',
									hint: 'Chọn nhân viên nội viện theo khoa / phòng',
									icon: <UsersSvg />,
									onClick: actions.openStaff,
								},
						]}
						primary={
							perms.canUpdate && (
								<button
									type='button'
									className={sem.btnPrimary}
									onClick={actions.addParticipant}
								>
									<PlusSvg /> Thêm người
								</button>
							)
						}
					/>
				</div>

				<div className={cx(s.filterRow, s.filterRowJoined)}>
					<div className={s.filterGroup}>
						<div
							className={s.segment}
							role='group'
							aria-label='Lọc theo việc đã làm, còn thiếu'
						>
							{todos
								.filter((t) => t.key === 'all' || t.key === todo || t.items.length)
								.map((t) => (
									<button
										key={t.key}
										type='button'
										aria-pressed={todo === t.key}
										className={todo === t.key ? s.segActive : undefined}
										onClick={() => {
											setTodo(t.key);
											resetView();
										}}
									>
										{t.label}
										<small>{t.items.length}</small>
									</button>
								))}
						</div>
						{isFiltered && (
							<button
								type='button'
								className={s.btnUndo}
								onClick={clearFilters}
							>
								<XSvg aria-hidden='true' /> Xóa lọc
							</button>
						)}
					</div>
				</div>

				<div className={sem.tableWrap}>
					<BulkBar
						rowSel={{
							...rowSel,
							selectedIds: new Set(selected.map((p) => p.id)),
							selectedCount: selected.length,
						}}
						itemLabel='người'
						loading={busy}
						deleteNote={
							[
								numberedSelected && `${numberedSelected} người đã được cấp số CME — số sẽ bị bỏ trống, không tự dồn.`,
								hiddenSelected && `${hiddenSelected} người đã chọn không hiện trong danh sách đang lọc.`,
							]
								.filter(Boolean)
								.join(' ') || undefined
						}
						onBulkDelete={async (ids) => {
							await onBulkDelete(ids);
							rowSel.clearSelection();
						}}
						extraActions={
							<>
								{/* Chỉ hiện việc còn làm được với người đang chọn */}
								{hosted && perms.canUpdate && !!toCheckIn.length && (
									<BulkButton
										onClick={() => void markBulk('checkin')}
										disabled={marking}
									>
										<UserCheckSvg /> Điểm danh ({toCheckIn.length})
									</BulkButton>
								)}
								{hosted && perms.canUpdate && !!toTestDone.length && (
									<BulkButton
										onClick={() => void markBulk('test_done')}
										disabled={marking}
									>
										<CheckSvg /> Tích làm bài ({toTestDone.length})
									</BulkButton>
								)}
								{perms.canCme && sm.grants_cme && (
									<>
										{/* Còn người chưa đủ điều kiện thì vẫn mở được — hộp thoại ghi rõ lý do */}
										{issuable.length + notEligible > 0 && (
											<BulkButton
												onClick={() => actions.issueCme(issuable, notEligible)}
												disabled={busy}
											>
												<BadgeSvg /> Cấp số CME ({issuable.length})
											</BulkButton>
										)}
										{!!signable.length && (
											<BulkButton
												onClick={() => actions.markSigned(signable.map((p) => p.id))}
												disabled={busy}
											>
												<CheckSvg /> Ký nhận ({signable.length})
											</BulkButton>
										)}
										{!!certTargets.length && (
											<BulkButton onClick={() => actions.openCertificates(certTargets, selected.length)}>
												<FilePdfSvg /> Giấy chứng nhận ({certTargets.length})
											</BulkButton>
										)}
									</>
								)}
							</>
						}
					/>
					<table className={sem.table}>
						<thead>
							<tr>
								<th className={sel.checkCol}>
									<SelectCheckbox
										title={`Chọn tất cả ${filtered.length} người`}
										checked={rowSel.allPageSelected}
										indeterminate={rowSel.somePageSelected && !rowSel.allPageSelected}
										onChange={rowSel.toggleSelectAll}
									/>
								</th>
								<th className={cx(tbl.thIdx, s.hideSm)}>STT</th>
								<th>Họ tên</th>
								<th className={s.unitCol}>Khoa / đơn vị</th>
								{hosted && <th>Điểm danh</th>}
								{hosted && <th>Làm bài</th>}
								{hosted && hasTest && <th>Điểm kiểm tra</th>}
								{sm.grants_cme && <th>CME</th>}
								<th
									className={sem.thRight}
									aria-label='Mở chi tiết'
								/>
							</tr>
						</thead>
						<tbody>
							{filtered.length === 0 ? (
								<tr>
									<td colSpan={10}>
										<div className={sem.emptyState}>
											<div className={sem.emptyDesc}>
												{participants.length ? todo === 'all' ? 'Không có người phù hợp bộ lọc' : 'Không có ai ở mục này' : 'Chưa có người nào'}
											</div>
										</div>
									</td>
								</tr>
							) : (
								pg.paged.map((p, i) => (
									<tr
										key={p.id}
										className={cx(
											s.rowClick,
											rowSel.isSelected(p.id) && sel.rowSelected,
											openId === p.id && s.rowOpen,
										)}
										onClick={() => actions.openParticipant(p.id)}
									>
										<td
											className={sel.checkCol}
											onClick={(e) => e.stopPropagation()}
										>
											<SelectCheckbox
												title='Chọn'
												checked={rowSel.isSelected(p.id)}
												onChange={() => rowSel.toggleSelect(p.id)}
											/>
										</td>
										<td className={cx(sem.tdIdx, s.hideSm)}>{pg.offset + i + 1}</td>
										<td>
											<div className={s.nameRow}>
												<button
													type='button'
													className={s.nameBtn}
													onClick={(e) => {
														e.stopPropagation();
														actions.openParticipant(p.id);
													}}
												>
													{fullName(p)}
												</button>
												{/* Người tự đăng ký phải điểm danh mới được cấp CME — nhận ra ngay trên dòng */}
												{p.joined_via_test ? (
													<span title='Không khớp ai trong danh sách đăng ký — tự thêm khi làm bài kiểm tra qua mã QR chung'>
														<Badge tone='amber'>Chưa đăng ký</Badge>
													</span>
												) : (
													hasTicket(p) && <Badge tone='blue'>Tự đăng ký</Badge>
												)}
												{p.is_foreign && (
													<Badge tone='amber'>NN</Badge>
												)}
												{/* Đại biểu là mặc định — chỉ ghi vai trò khác */}
												{role === 'all' && p.participation_type !== 'attendee' && (
													<Badge tone='teal'>{PARTICIPATION_LABELS[p.participation_type]}</Badge>
												)}
											</div>
											<div className={cx(s.sub, s.unitSub)}>{unitOf(p) || '—'}</div>
										</td>
										<td className={s.unitCol}>{unitOf(p) || '—'}</td>
										{hosted && (
											<td
												className={s.nowrap}
												onClick={(e) => e.stopPropagation()}
											>
												<CheckinAction
													p={p}
													actions={actions}
													canUpdate={perms.canUpdate}
												/>
											</td>
										)}
										{hosted && (
											<td
												className={s.nowrap}
												onClick={(e) => e.stopPropagation()}
											>
												<TestDoneAction
													p={p}
													actions={actions}
													canUpdate={perms.canUpdate}
												/>
											</td>
										)}
										{hosted && hasTest && (
											<td className={s.nowrap}>
												<TestCell
													tests={tests}
													p={p}
												/>
											</td>
										)}
										{sm.grants_cme && (
											<td
												className={s.nowrap}
												onClick={(e) => e.stopPropagation()}
											>
												<CmeAction
													p={p}
													seminar={sm}
													actions={actions}
													perms={perms}
													busy={busy}
												/>
											</td>
										)}
										<td className={cx(sem.tdRight, s.hideSm)}>
											<span className={s.chev}>
												<ChevRSvg />
											</span>
										</td>
									</tr>
								))
							)}
						</tbody>
					</table>
				</div>
				<Pagination
					{...pg.pagination}
					itemLabel='người'
				/>
			</div>

			{ht && !!sm.required_departments?.length && (
				<RequiredAbsenteesCard
					seminarId={sm.id}
					version={sm}
					canAdd={perms.canUpdate}
					onAdded={onRefresh}
				/>
			)}
		</>
	);
}

/** Kết quả 1 đề của 1 người (r trống = chưa làm) */
export function TestResultCell({ t, r }: { t: SeminarTest; r: SeminarTestResult | undefined }) {
	if (r?.test_submitted_at) {
		const ok = testPassed(t, r);
		return (
			<span
				className={s.score}
				title={`Đúng ${r.test_correct}/${r.test_total} câu${r.via === 'qr' ? ' · nộp qua QR chung (nhập họ tên)' : ''}`}
			>
				<b>{testScore(t, r)}</b>/{testMax(t, r)}
				{r.via === 'qr' && (
					<span
						className={sem.muted}
						style={{ marginLeft: 6 }}
					>
						QR chung
					</span>
				)}
				{t.test_pass_score != null && (
					<span
						className={ok ? sem.okText : sem.badText}
						style={{ marginLeft: 6 }}
					>
						{ok ? 'Đạt' : 'Chưa đạt'}
					</span>
				)}
			</span>
		);
	}
	if (r?.test_started_at) return <span className={sem.muted}>Đang làm</span>;
	return <span className={sem.muted}>—</span>;
}

/** Ô "Bài kiểm tra": mỗi đề một dòng (nhiều đề thì kèm tên đề) */
function TestCell({ tests, p }: { tests: SeminarTest[]; p: SeminarParticipant }) {
	if (tests.length === 1) return <TestResultCell t={tests[0]} r={resultOf(p, tests[0])} />;
	return (
		<div style={{ display: 'grid', gap: 2 }}>
			{tests.map((t) => (
				<div key={t.id}>
					<span className={s.sub}>{t.title}: </span>
					<TestResultCell t={t} r={resultOf(p, t)} />
				</div>
			))}
		</div>
	);
}
