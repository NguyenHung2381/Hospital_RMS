import { useMemo, useState } from 'react';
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
import { formatDateTimeVN } from '@/shared/utils/formatDate';
import { foldText } from '@/shared/utils/helper';
import { cx } from '@/shared/utils/cx';
import { RequiredAbsenteesCard } from '../RequiredAbsenteesCard';
import { bulkCheckIn, bulkMarkTestDone } from '../../api/seminarApi';
import sem from '../../pages/Seminar.module.css';
import {
	PARTICIPATION_LABELS,
	type ParticipantSource,
	type ParticipationType,
	type SeminarParticipant,
	type SeminarTest,
	type SeminarTestResult,
} from '../../types/seminar.type';
import s from './Detail.module.css';
import { TestDoneAction } from './CheckinAction';
import { CmeStatusBadge } from './ParticipantDrawer';
import {
	activeTests,
	cmeEligible,
	fullName,
	hasTicket,
	resultOf,
	submittedOnline,
	testMax,
	testPassed,
	testScore,
	unitOf,
} from './detailUtils';
import type { TabProps } from './types';
import { SEMINAR_CHECKIN_LABEL } from '@/shared/utils/attendanceMethods';

const ROLES: { key: 'all' | ParticipationType; label: string }[] = [
	{ key: 'all', label: 'Tất cả' },
	{ key: 'attendee', label: 'Đại biểu' },
	{ key: 'speaker', label: 'Báo cáo viên' },
	{ key: 'trainee', label: 'Học viên' },
];

const SOURCES: { key: 'all' | ParticipantSource; label: string }[] = [
	{ key: 'all', label: 'Nội + ngoại' },
	{ key: 'internal', label: 'Nội viện' },
	{ key: 'external', label: 'Ngoại viện' },
];

/** Giá trị lọc cho người chưa có khoa/đơn vị */
const NO_UNIT = '__none__';


/**
 * Tab "Người tham gia": bảng gọn (họ tên + khoa/phòng, điểm danh, bài kiểm tra, CME);
 * bấm 1 dòng mở drawer đầy đủ thông tin + thao tác. Chọn nhiều dòng để cấp CME / xóa hàng loạt.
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
	const [role, setRole] = useState<'all' | ParticipationType>('all');
	const [source, setSource] = useState<'all' | ParticipantSource>('all');
	const [unit, setUnit] = useState('');
	const [q, setQ] = useState('');
	const hosted = sm.scope === 'hosted';
	const tests = activeTests(sm);
	const hasTest = tests.length > 0;

	const roleCount = useMemo(() => {
		const m: Record<string, number> = { all: participants.length };
		for (const p of participants) m[p.participation_type] = (m[p.participation_type] ?? 0) + 1;
		return m;
	}, [participants]);

	const sourceCount = useMemo(() => {
		const m: Record<string, number> = { all: participants.length };
		for (const p of participants) m[p.source] = (m[p.source] ?? 0) + 1;
		return m;
	}, [participants]);

	/** Khoa/phòng (nội viện) hoặc đơn vị (ngoại viện) có trong danh sách — theo nhóm nội/ngoại đang chọn */
	const unitOptions = useMemo(() => {
		const m = new Map<string, number>();
		for (const p of participants) {
			if (source !== 'all' && p.source !== source) continue;
			const u = unitOf(p) || NO_UNIT;
			m.set(u, (m.get(u) ?? 0) + 1);
		}
		return [...m.entries()].sort(([a], [b]) =>
			a === NO_UNIT ? 1 : b === NO_UNIT ? -1 : a.localeCompare(b, 'vi'),
		);
	}, [participants, source]);

	const filtered = useMemo(() => {
		const needle = foldText(q.trim());
		return participants.filter((p) => {
			if (role !== 'all' && p.participation_type !== role) return false;
			if (source !== 'all' && p.source !== source) return false;
			if (unit && (unitOf(p) || NO_UNIT) !== unit) return false;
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
	}, [participants, role, source, unit, q]);

	const pg = useClientPaging(filtered);
	const rowSel = useRowSelection(pg.paged.map((p) => p.id));
	const selected = filtered.filter((p) => rowSel.isSelected(p.id));
	const issuable = selected.filter((p) => p.cme_seq == null && cmeEligible(p, sm));
	const notEligible = selected.filter((p) => p.cme_seq == null).length - issuable.length;
	const signable = selected.filter((p) => p.cme_seq != null && p.cme_status !== 'signed');
	const certTargets = selected.filter((p) => !!p.cme_certificate_no);
	// Điểm danh / tích làm bài hàng loạt: chỉ những dòng đang chọn còn thiếu
	const toCheckIn = selected.filter((p) => !p.checked_in_at);
	const toTestDone = selected.filter((p) => !p.test_done_at && !submittedOnline(p));
	const [marking, setMarking] = useState(false);
	const runBulk = async (kind: 'checkin' | 'test_done') => {
		const targets = kind === 'checkin' ? toCheckIn : toTestDone;
		if (!targets.length) return;
		setMarking(true);
		try {
			const ids = targets.map((p) => p.id);
			const r = kind === 'checkin' ? await bulkCheckIn(sm.id, ids) : await bulkMarkTestDone(sm.id, ids);
			const what = kind === 'checkin' ? 'điểm danh' : 'tích làm bài';
			showToast('success', `Đã ${what} ${r.updated} người${r.skipped ? ` (${r.skipped} người đã có từ trước)` : ''}`);
			rowSel.clearSelection();
			onRefresh();
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Thao tác hàng loạt thất bại');
		} finally {
			setMarking(false);
		}
	};

	const changeRole = (r: typeof role) => {
		setRole(r);
		pg.setPage(1);
		rowSel.clearSelection();
	};
	const changeSource = (v: typeof source) => {
		setSource(v);
		setUnit('');
		pg.setPage(1);
		rowSel.clearSelection();
	};

	return (
		<>
			<div className={sem.tableCard}>
				<div className={cx(sem.tableHeader, s.headerJoined)}>
					<div className={sem.tableHeaderLeft}>
						<span className={sem.tableTitle}>Người tham gia</span>
						<span className={sem.tableCount}>
							{filtered.length !== participants.length
								? `${filtered.length}/${participants.length} người`
								: `${participants.length} người`}
						</span>
					</div>
					<div className={sem.tableControls}>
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
				</div>

				<div className={cx(s.filterRow, s.filterRowJoined)}>
					<div className={cx(s.filterGroup, s.chipGroups)}>
						<div
							className={s.segment}
							role='group'
							aria-label='Lọc theo vai trò'
						>
							{ROLES.map((r) => (
								<button
									key={r.key}
									type='button'
									aria-pressed={role === r.key}
									data-empty={!roleCount[r.key] || undefined}
									className={role === r.key ? s.segActive : undefined}
									onClick={() => changeRole(r.key)}
								>
									{r.label}
									<small>{roleCount[r.key] ?? 0}</small>
								</button>
							))}
						</div>
						<div
							className={s.segment}
							role='group'
							aria-label='Lọc nội viện / ngoại viện'
						>
							{SOURCES.map((r) => (
								<button
									key={r.key}
									type='button'
									aria-pressed={source === r.key}
									data-empty={!sourceCount[r.key] || undefined}
									className={source === r.key ? s.segActive : undefined}
									onClick={() => changeSource(r.key)}
								>
									{r.label}
									<small>{sourceCount[r.key] ?? 0}</small>
								</button>
							))}
						</div>
					</div>
					<div className={cx(s.filterGroup, sem.tableControls)}>
						<select
							className={cx(sem.filterSelect, s.unitSelect)}
							aria-label={source === 'external' ? 'Lọc theo đơn vị' : 'Lọc theo khoa/phòng'}
							value={unit}
							onChange={(e) => {
								setUnit(e.target.value);
								pg.setPage(1);
								rowSel.clearSelection();
							}}
						>
							<option value=''>
								{source === 'internal'
									? 'Tất cả khoa/phòng'
									: source === 'external'
										? 'Tất cả đơn vị'
										: 'Tất cả khoa/phòng, đơn vị'}
							</option>
							{unitOptions.map(([u, n]) => (
								<option
									key={u}
									value={u}
								>
									{u === NO_UNIT ? 'Chưa ghi khoa/đơn vị' : u} ({n})
								</option>
							))}
						</select>
						<SearchInput
							value={q}
							onChange={(v) => {
								setQ(v);
								pg.setPage(1);
							}}
							placeholder='Tìm tên, khoa, SĐT…'
						/>
					</div>
				</div>

				<div className={sem.tableWrap}>
					<BulkBar
						rowSel={rowSel}
						itemLabel='người'
						loading={busy}
						onBulkDelete={async (ids) => {
							await onBulkDelete(ids);
							rowSel.clearSelection();
						}}
						extraActions={
							<>
								{hosted && perms.canUpdate && (
									<>
										<BulkButton
											onClick={() => void runBulk('checkin')}
											disabled={marking || !toCheckIn.length}
										>
											<UserCheckSvg /> Điểm danh ({toCheckIn.length})
										</BulkButton>
										<BulkButton
											onClick={() => void runBulk('test_done')}
											disabled={marking || !toTestDone.length}
										>
											<CheckSvg /> Tích làm bài ({toTestDone.length})
										</BulkButton>
									</>
								)}
								{perms.canCme && sm.grants_cme && (
									<>
										<BulkButton
											onClick={() => actions.issueCme(issuable, notEligible, rowSel.clearSelection)}
											disabled={!issuable.length}
										>
											<BadgeSvg /> Cấp CME ({issuable.length})
										</BulkButton>
										<BulkButton
											onClick={() => actions.markSigned(signable.map((p) => p.id))}
											disabled={!signable.length}
										>
											<CheckSvg /> Đã ký ({signable.length})
										</BulkButton>
										<BulkButton
											onClick={() => actions.openCertificates(certTargets, selected.length)}
											disabled={!certTargets.length}
										>
											<FilePdfSvg /> Giấy chứng nhận ({certTargets.length})
										</BulkButton>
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
										title='Chọn tất cả'
										checked={rowSel.allPageSelected}
										indeterminate={rowSel.somePageSelected && !rowSel.allPageSelected}
										onChange={rowSel.toggleSelectAll}
									/>
								</th>
								<th className={cx(tbl.thIdx, s.hideSm)}>STT</th>
								<th>Họ tên</th>
								{hosted && <th>Điểm danh</th>}
								{hosted && <th>Làm bài KT</th>}
								{hosted && hasTest && <th>Bài kiểm tra</th>}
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
												{participants.length ? 'Không có người phù hợp bộ lọc' : 'Chưa có người nào'}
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
											{p.is_foreign && (
												<Badge
													tone='amber'
													style={{ marginLeft: 6 }}
												>
													NN
												</Badge>
											)}
											<div className={s.sub}>
												{[unitOf(p), role === 'all' ? PARTICIPATION_LABELS[p.participation_type] : null]
													.filter(Boolean)
													.join(' · ') || '—'}
											</div>
										</td>
										{hosted && (
											<td className={s.nowrap}>
												<CheckinCell p={p} />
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
											<td className={s.nowrap}>
												<CmeStatusBadge p={p} />
												{p.cme_certificate_no && <div className={s.sub}>Số {p.cme_certificate_no}</div>}
											</td>
										)}
										<td className={sem.tdRight}>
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

/** Trạng thái đăng ký / điểm danh trên 1 ô */
function CheckinCell({ p }: { p: SeminarParticipant }) {
	if (p.checked_in_at)
		return (
			<span
				title={`Điểm danh lúc ${formatDateTimeVN(p.checked_in_at)}${
					p.checkin_method ? ` — ${SEMINAR_CHECKIN_LABEL[p.checkin_method]}` : ''
				}`}
			>
				<Badge
					tone='green'
					dot
				>
					Đã điểm danh
				</Badge>
			</span>
		);
	// Hệ thống tự thêm khi làm bài qua QR chung: có vé nhưng không có trong danh sách đăng ký
	if (p.joined_via_test)
		return (
			<span title='Không khớp ai trong danh sách đăng ký — tự thêm khi làm bài kiểm tra qua mã QR chung'>
				<Badge
					tone='amber'
					dot
				>
					Chưa đăng ký
				</Badge>
			</span>
		);
	if (hasTicket(p))
		return (
			<Badge
				tone='blue'
				dot
			>
				Đã đăng ký
			</Badge>
		);
	return <span className={sem.muted}>Chưa điểm danh</span>;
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
