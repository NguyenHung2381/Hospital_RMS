import { useCallback, useEffect, useMemo, useState } from 'react';
import { InfoSvg, RefreshSvg, SearchSvg, TrashSvg, UsersSvg } from '@/assets/icons';
import { Badge, Button, Modal, confirmDialog } from '@/shared/components';
import { Toggle } from '@/shared/components/Input/Toggle';
import { FormField } from '@/shared/components/Input/FormField';
import { SkeletonTable } from '@/shared/components/Loading';
import { Pagination } from '@/shared/components/Table/Pagination';
import { BulkButton, SelectCheckbox, SelectionBar } from '@/shared/components/Table/RowSelect';
import { RowAction, RowActions } from '@/shared/components/Table/TableToolbar';
import base from '@/shared/components/Table/CrudPage.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { useRealtimeUpdate } from '@/layouts/hooks/useRealtime';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { showToast } from '@/shared/utils/feedback';
import { formatDateTimeVN, relativeTime } from '@/shared/utils/formatDate';
import { attendanceDeviceApi } from '../api/attendanceDeviceApi';
import type { AttendanceDevice, DevicePeopleList, DevicePerson } from '../types/attendanceDevice.type';
import { deviceLabel } from '../utils/labels';
import styles from '../pages/AttendanceDevices.module.css';
import own from './DevicePeopleModal.module.css';

const errMsg = (e: unknown, fallback: string) => (e instanceof Error ? e.message : fallback);
/** Nội dung hộp xác nhận: mỗi chuỗi 1 đoạn */
const paras = (lines: string[]) => (
	<>
		{lines.map((t) => (
			<p
				key={t}
				className={base.deleteDesc}
			>
				{t}
			</p>
		))}
	</>
);
const num = (n: number | null | undefined) => (n === null || n === undefined ? '—' : n.toLocaleString('vi-VN'));

const norm = (s: string) =>
	s
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/đ/gi, 'd')
		.toLowerCase();

type Filter = '' | 'trainee' | 'staff' | 'unknown' | 'blocked' | 'admin';
const FILTERS: { key: Filter; label: string; test: (p: DevicePerson) => boolean }[] = [
	{ key: '', label: 'Tất cả', test: () => true },
	{ key: 'trainee', label: 'Học viên', test: (p) => !!p.match },
	{ key: 'staff', label: 'Trùng mã cán bộ', test: (p) => !p.match && !!p.staff_name },
	{ key: 'unknown', label: 'Chưa khớp ai', test: (p) => !p.match && !p.staff_name },
	{ key: 'blocked', label: 'Đã ngưng đồng bộ', test: (p) => p.blocked },
	{ key: 'admin', label: 'Quản trị máy', test: (p) => p.is_admin },
];

/** Còn trên máy (chọn để xoá được) */
const deletable = (p: DevicePerson) => !p.deleting && (p.on_device || p.managed);

/**
 * Toàn bộ người dùng đang có trên 1 máy chấm công: lấy lại danh sách từ máy, xoá người dùng,
 * xoá lượt chấm trong bộ nhớ máy, xoá sạch máy — backend deviceDataService.
 */
export function DevicePeopleModal({
	device,
	canManage,
	onClose,
}: {
	device: AttendanceDevice;
	canManage: boolean;
	onClose: () => void;
}) {
	const [data, setData] = useState<DevicePeopleList | null>(null);
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);
	const [q, setQ] = useState('');
	const [filter, setFilter] = useState<Filter>('');
	const [picked, setSelected] = useState<Set<string>>(new Set());
	const [clearing, setClearing] = useState(false);

	const [refreshKey, setRefreshKey] = useState(0);
	const load = useCallback(() => setRefreshKey((k) => k + 1), []);
	useEffect(() => {
		attendanceDeviceApi
			.people(device.id)
			.then((r) => {
				setData(r);
				setError('');
			})
			.catch((e: unknown) => setError(errMsg(e, 'Không đọc được danh sách người dùng trên máy')));
	}, [device.id, refreshKey]);
	// Máy gửi danh sách / báo xong lệnh xoá ⇒ cập nhật
	useRealtimeUpdate(['attendance_device', 'attendance_punch'], load);

	const people = useMemo(() => data?.people ?? [], [data]);
	const rows = useMemo(() => {
		const f = FILTERS.find((x) => x.key === filter) ?? FILTERS[0];
		const term = norm(q.trim());
		return people.filter(
			(p) =>
				f.test(p) &&
				(!term ||
					norm(`${p.pin} ${p.device_name ?? ''} ${p.trainee_name ?? ''} ${p.trainee_id ?? ''} ${p.staff_name ?? ''}`).includes(
						term,
					)),
		);
	}, [people, filter, q]);
	const pg = useClientPaging(rows, 50);

	// Chỉ tính mã còn xoá được (mã đã biến mất / đang chờ xoá sau khi tải lại thì thôi)
	const selected = useMemo(() => {
		const ok = new Set(people.filter(deletable).map((p) => p.pin));
		return new Set([...picked].filter((pin) => ok.has(pin)));
	}, [people, picked]);

	const dev = data?.device;
	const usable = !!dev && dev.status === 'active' && dev.online;
	const pagePins = pg.paged.filter(deletable).map((p) => p.pin);
	const allOnPage = pagePins.length > 0 && pagePins.every((pin) => selected.has(pin));
	const someOnPage = pagePins.some((pin) => selected.has(pin));
	const toggle = (pin: string) =>
		setSelected((prev) => {
			const next = new Set(prev);
			if (next.has(pin)) next.delete(pin);
			else next.add(pin);
			return next;
		});
	const togglePage = () =>
		setSelected((prev) => {
			const next = new Set(prev);
			for (const pin of pagePins) {
				if (allOnPage) next.delete(pin);
				else next.add(pin);
			}
			return next;
		});

	const refresh = async () => {
		setBusy(true);
		try {
			await attendanceDeviceApi.refreshPeople(device.id);
			showToast('success', 'Đã gửi lệnh — máy sẽ gửi lại danh sách người dùng trong ít phút');
			load();
		} catch (e) {
			showToast('error', errMsg(e, 'Không gửi được lệnh'));
		} finally {
			setBusy(false);
		}
	};

	const remove = async (list: DevicePerson[]) => {
		if (!list.length) return;
		// Mã học viên (không tính mã cũ đã ghép) ⇒ backend chặn đồng bộ học viên đó trên máy này
		const trainees = list.filter((p) => p.match === 'trainee').length;
		const wanted = list.filter((p) => p.wanted).length;
		const admins = list.filter((p) => p.is_admin).length;
		const single = list.length === 1;
		const who = single ? `${list[0].trainee_name ?? list[0].device_name ?? 'mã'} (${list[0].pin})` : `${list.length} người`;
		const notes = [
			`Mã và vân tay của ${who} bị xoá khỏi ${deviceLabel(device)}. Lượt chấm đã nhận về hệ thống giữ nguyên.`,
			trainees
				? `${single ? 'Đây là học viên' : trainees === list.length ? 'Đây đều là học viên' : `${trainees} người là học viên`}${
						wanted ? (single || wanted === trainees ? ' đang học' : ` (${wanted} người đang học)`) : ''
					}: hệ thống sẽ không đẩy lại xuống máy này cho tới khi bấm "Đẩy lại".`
				: '',
			admins
				? `${admins === 1 && list.length === 1 ? 'Người này' : `${admins} người`} là quản trị máy — xoá hết quản trị thì ai cũng vào được menu cài đặt của máy.`
				: '',
		].filter(Boolean);
		const ok = await confirmDialog({
			title: list.length === 1 ? `Xoá ${list[0].pin} khỏi máy?` : `Xoá ${list.length} người khỏi máy?`,
			message: paras(notes),
			tone: 'danger',
			icon: <TrashSvg />,
			confirmLabel: 'Xoá khỏi máy',
			errorFallback: 'Không gửi được lệnh xoá',
			onConfirm: async () => {
				const r = await attendanceDeviceApi.deletePeople(
					device.id,
					list.map((p) => p.pin),
				);
				showToast(
					'success',
					`Đã gửi lệnh xoá ${r.queued} người — máy làm trong ít phút${r.skipped ? ` (${r.skipped} người đang chờ xoá sẵn)` : ''}`,
				);
			},
		});
		if (!ok) return;
		setSelected(new Set());
		load();
	};

	const unblock = async (p: DevicePerson) => {
		if (!p.trainee_id) return;
		setBusy(true);
		try {
			await attendanceDeviceApi.unblockPeople(device.id, [p.trainee_id]);
			showToast(
				'success',
				p.wanted
					? `Đã bỏ chặn — ${p.trainee_name} sẽ được đẩy lại xuống máy trong ít phút`
					: `Đã bỏ chặn ${p.trainee_name} (học viên không còn khóa đang học nên chưa đẩy xuống)`,
			);
			load();
		} catch (e) {
			showToast('error', errMsg(e, 'Không bỏ chặn được'));
		} finally {
			setBusy(false);
		}
	};

	const clearLog = async () => {
		if (!data) return;
		const ok = await confirmDialog({
			title: 'Xoá lượt chấm trong máy?',
			message: paras([
				`Máy đang giữ ${num(data.device.att_count)} lượt chấm. Hệ thống đã nhận ${num(data.received_punches)} lượt từ máy này${
					data.last_received_at ? `, lượt mới nhất nhận lúc ${formatDateTimeVN(data.last_received_at)}` : ''
				}.`,
				'Lệnh xoá lượt chấm trong bộ nhớ máy để giải phóng chỗ. Lượt đã về hệ thống, bảng công và điểm danh giữ nguyên. Người dùng và vân tay trên máy không bị xoá.',
				'Nghi máy còn lượt chưa gửi lên (máy từng mất mạng lâu) thì "Kéo lượt chấm cũ" trước rồi mới xoá — lượt chưa gửi sẽ mất hẳn.',
			]),
			tone: 'danger',
			icon: <TrashSvg />,
			confirmLabel: 'Xoá lượt chấm trong máy',
			errorFallback: 'Không gửi được lệnh',
			onConfirm: () => attendanceDeviceApi.clearLog(device.id),
		});
		if (!ok) return;
		showToast('success', 'Đã gửi lệnh — máy sẽ xoá lượt chấm trong ít phút');
		load();
	};

	const fingersTotal = people.reduce((s, p) => s + p.fingers, 0);
	const pendingNote = data?.clear_data_pending
		? 'Đang chờ máy xoá sạch dữ liệu…'
		: data?.clear_log_pending
			? 'Đang chờ máy xoá lượt chấm…'
			: null;
	const colCount = canManage ? 6 : 5;

	return (
		<>
			<Modal
				open
				onClose={onClose}
				size='xl'
				icon={<UsersSvg />}
				title='Người dùng trên máy'
				subtitle={deviceLabel(device)}
				footer={
					<Button
						variant='secondary'
						onClick={onClose}
					>
						Đóng
					</Button>
				}
			>
				<div className={own.stats}>
					<div className={own.stat}>
						<span className={own.statLabel}>Người dùng</span>
						<span className={own.statValue}>{num(dev?.user_count)}</span>
						<span className={own.statSub}>{people.filter((p) => p.on_device || p.managed).length} người trong danh sách</span>
					</div>
					<div className={own.stat}>
						<span className={own.statLabel}>Vân tay</span>
						<span className={own.statValue}>{num(dev?.fp_count)}</span>
						<span className={own.statSub}>{fingersTotal} đã ghi nhận theo người</span>
					</div>
					<div className={own.stat}>
						<span className={own.statLabel}>Lượt chấm trong máy</span>
						<span className={own.statValue}>{num(dev?.att_count)}</span>
						<span className={own.statSub}>hệ thống đã nhận {num(data?.received_punches)}</span>
					</div>
				</div>

				{dev && !usable && (
					<div className={own.notice}>
						<InfoSvg />
						<span>
							{dev.status !== 'active'
								? 'Máy chưa được duyệt hoặc đang tắt — chỉ xem được, không gửi lệnh được.'
								: `Máy đang mất kết nối${dev.last_seen_at ? ` (liên lạc lần cuối ${relativeTime(dev.last_seen_at)})` : ''} — chưa xoá được vì lệnh không tới máy.`}
						</span>
					</div>
				)}

				<div className={own.toolbar}>
					<span className={own.source}>
						{data?.check_pending
							? 'Đang chờ máy gửi lại danh sách người dùng…'
							: data?.people_updated_at
								? `Máy gửi danh sách lúc ${formatDateTimeVN(data.people_updated_at)}`
								: 'Máy chưa gửi danh sách người dùng — bấm "Lấy lại từ máy"'}
						{pendingNote && <> · {pendingNote}</>}
					</span>
					{canManage && (
						<Button
							variant='secondary'
							size='sm'
							icon={<RefreshSvg />}
							onClick={refresh}
							disabled={busy || !!data?.check_pending || dev?.status !== 'active'}
						>
							Lấy lại từ máy
						</Button>
					)}
				</div>

				<div className={own.filters}>
					<div className={own.search}>
						<SearchSvg />
						<input
							className={own.searchInput}
							value={q}
							onChange={(e) => {
								setQ(e.target.value);
								pg.setPage(1);
							}}
							placeholder='Mã, tên trên máy, tên học viên…'
							aria-label='Tìm người dùng trên máy'
						/>
					</div>
					<select
						className={tbl.filterSelect}
						value={filter}
						onChange={(e) => {
							setFilter(e.target.value as Filter);
							pg.setPage(1);
						}}
						aria-label='Lọc người dùng'
					>
						{FILTERS.map((f) => (
							<option
								key={f.key}
								value={f.key}
							>
								{f.label} ({people.filter(f.test).length})
							</option>
						))}
					</select>
				</div>

				{error && <div className={own.error}>{error}</div>}

				{canManage && (
					<SelectionBar
						count={selected.size}
						itemLabel='người'
						onClear={() => setSelected(new Set())}
						actions={
							<BulkButton
								danger
								disabled={!usable}
								onClick={() => remove(people.filter((p) => selected.has(p.pin)))}
							>
								<TrashSvg /> Xoá khỏi máy
							</BulkButton>
						}
					/>
				)}

				<div className={`${base.tableWrap} ${own.tableWrap}`}>
					<table className={`${base.table} ${own.peopleTable}`}>
						<thead>
							<tr>
								{canManage && (
									<th className={`${base.th} ${own.thCheck}`}>
										<SelectCheckbox
											checked={allOnPage}
											indeterminate={someOnPage}
											onChange={togglePage}
											title='Chọn cả trang'
										/>
									</th>
								)}
								<th className={base.th}>Mã trên máy</th>
								<th className={base.th}>Là ai</th>
								<th className={`${base.th} ${base.thRight}`}>Vân tay</th>
								<th className={base.th}>Tình trạng</th>
								{canManage && <th className={`${base.th} ${base.thRight}`}>Thao tác</th>}
							</tr>
						</thead>
						<tbody>
							{!data && !error ? (
								<SkeletonTable
									rows={4}
									cols={colCount}
								/>
							) : rows.length === 0 ? (
								<tr>
									<td
										colSpan={colCount}
										className={`${base.td} ${own.empty}`}
									>
										{people.length === 0
											? 'Chưa có ai trên máy, hoặc máy chưa gửi danh sách người dùng.'
											: 'Không có người nào khớp bộ lọc.'}
									</td>
								</tr>
							) : (
								pg.paged.map((p) => (
									<tr
										key={p.pin}
										className={base.tr}
									>
										{canManage && (
											<td className={`${base.td} ${own.tdCheck}`}>
												{deletable(p) && (
													<SelectCheckbox
														checked={selected.has(p.pin)}
														onChange={() => toggle(p.pin)}
														title={`Chọn ${p.pin}`}
													/>
												)}
											</td>
										)}
										<td className={`${base.td} ${own.tdPin}`}>
											<div className={`${base.itemName} ${styles.mono}`}>{p.pin}</div>
											<div className={tbl.cellSub}>
												{p.device_name ? `Tên trên máy: ${p.device_name}` : p.on_device ? 'Không có tên trên máy' : 'Máy chưa gửi'}
											</div>
										</td>
										<td className={`${base.td} ${own.tdWho}`}>
											<Who p={p} />
										</td>
										<td
											className={`${base.td} ${styles.tdNum} ${own.tdFp}`}
											data-zero={p.fingers ? undefined : ''}
										>
											{p.fingers || '—'}
										</td>
										<td className={`${base.td} ${own.tdStatus}`}>
											<Status p={p} />
										</td>
										{canManage && (
											<td className={`${base.td} ${base.tdActions} ${own.tdAct}`}>
												<RowActions>
													{p.blocked && p.trainee_id ? (
														<RowAction
															title='Đẩy lại'
															aria-label={`Bỏ chặn — đẩy lại ${p.trainee_name ?? p.pin} xuống máy`}
															tone='success'
															disabled={busy}
															onClick={() => unblock(p)}
														>
															<RefreshSvg />
														</RowAction>
													) : null}
													{deletable(p) ? (
														<RowAction
															title='Xoá khỏi máy'
															aria-label={`Xoá ${p.pin} khỏi máy`}
															danger
															disabled={!usable}
															onClick={() => remove([p])}
														>
															<TrashSvg />
														</RowAction>
													) : null}
												</RowActions>
											</td>
										)}
									</tr>
								))
							)}
						</tbody>
					</table>
				</div>
				{rows.length > 0 && (
					<Pagination
						{...pg.pagination}
						itemLabel='người'
					/>
				)}

				{canManage && (
					<section
						className={own.danger}
						aria-labelledby='device-danger-title'
					>
						<h3
							id='device-danger-title'
							className={own.dangerTitle}
						>
							Xoá dữ liệu trên máy
						</h3>
						<div className={own.dangerRow}>
							<div>
								<div className={own.dangerName}>Xoá lượt chấm trong máy</div>
								<div className={own.dangerDesc}>
									Giải phóng bộ nhớ máy. Lượt đã về hệ thống giữ nguyên; người dùng, vân tay không bị xoá.
									{dev?.log_cleared_at && ` Lần gần nhất: ${formatDateTimeVN(dev.log_cleared_at)}.`}
								</div>
							</div>
							<Button
								variant='secondary'
								size='sm'
								icon={<TrashSvg />}
								disabled={!usable || busy || !!data?.clear_log_pending || !!data?.clear_data_pending}
								onClick={clearLog}
							>
								Xoá lượt chấm
							</Button>
						</div>
						<div className={own.dangerRow}>
							<div>
								<div className={own.dangerName}>Xoá sạch máy</div>
								<div className={own.dangerDesc}>
									Xoá hết người dùng, vân tay, lượt chấm trên máy — kể cả người do phần mềm khác thêm.
									{dev?.data_cleared_at && ` Lần gần nhất: ${formatDateTimeVN(dev.data_cleared_at)}.`}
								</div>
							</div>
							<Button
								variant='danger'
								size='sm'
								icon={<TrashSvg />}
								disabled={!usable || busy || !!data?.clear_data_pending}
								onClick={() => setClearing(true)}
							>
								Xoá sạch máy
							</Button>
						</div>
					</section>
				)}
			</Modal>

			{clearing && data && (
				<ClearDataModal
					device={device}
					wantedCount={people.filter((p) => p.wanted && !p.blocked).length}
					onClose={() => setClearing(false)}
					onDone={() => {
						setClearing(false);
						load();
					}}
				/>
			)}
		</>
	);
}

/** Cột "Là ai" */
function Who({ p }: { p: DevicePerson }) {
	if (p.match === 'trainee' && p.trainee_id)
		return (
			<>
				<div className={base.itemName}>{p.trainee_name ?? p.trainee_id}</div>
				<div className={tbl.cellSub}>
					Học viên {p.trainee_id}
					{p.wanted ? ' · đang học' : ''}
				</div>
			</>
		);
	if (p.match === 'linked' && p.trainee_id)
		return (
			<>
				<div className={base.itemName}>{p.trainee_name ?? p.trainee_id}</div>
				<div className={tbl.cellSub}>Mã cũ đã ghép với học viên {p.trainee_id}</div>
			</>
		);
	if (p.staff_name)
		return (
			<>
				<div className={base.itemName}>{p.staff_name}</div>
				<div className={tbl.cellSub}>Trùng mã nhân viên</div>
			</>
		);
	return <span className={base.descText}>Chưa khớp ai trên hệ thống</span>;
}

/** Cột "Tình trạng" */
function Status({ p }: { p: DevicePerson }) {
	const badges: { label: string; tone: 'blue' | 'gray' | 'amber' | 'red' | 'green' }[] = [];
	if (p.deleting) badges.push({ label: 'Đang xoá khỏi máy', tone: 'blue' });
	else if (p.state === 'blocked') badges.push({ label: 'Đã xoá · ngưng đồng bộ', tone: 'red' });
	else if (p.blocked) badges.push({ label: 'Ngưng đồng bộ', tone: 'red' });
	if (p.pushing) badges.push({ label: 'Đang đẩy xuống máy', tone: 'blue' });
	if (p.is_admin) badges.push({ label: 'Quản trị máy', tone: 'amber' });
	if (p.stale && !p.deleting) badges.push({ label: 'Không thấy ở lần lấy gần nhất', tone: 'gray' });
	const sub = p.last_punch_at
		? `Chấm gần nhất ${relativeTime(p.last_punch_at)}`
		: p.managed
			? 'Hệ thống đẩy xuống, chưa chấm'
			: 'Chưa có lượt chấm';
	return (
		<>
			{badges.length > 0 && (
				<span className={styles.badgeRow}>
					{badges.map((b) => (
						<Badge
							key={b.label}
							tone={b.tone}
						>
							{b.label}
						</Badge>
					))}
				</span>
			)}
			<div className={tbl.cellSub}>
				{p.managed && !p.deleting ? 'Do hệ thống đẩy · ' : ''}
				{sub}
			</div>
		</>
	);
}

/** Xoá sạch máy — phải gõ đúng tên máy */
function ClearDataModal({
	device,
	wantedCount,
	onClose,
	onDone,
}: {
	device: AttendanceDevice;
	wantedCount: number;
	onClose: () => void;
	onDone: () => void;
}) {
	const label = device.name || device.serial_no;
	const [typed, setTyped] = useState('');
	const [block, setBlock] = useState(false);
	const [busy, setBusy] = useState(false);
	const match = typed.trim() === label;

	const submit = async () => {
		if (!match) return;
		setBusy(true);
		try {
			const r = await attendanceDeviceApi.clearData(device.id, typed.trim(), block);
			showToast(
				'success',
				r.blocked
					? `Đã gửi lệnh xoá sạch máy — ngưng đồng bộ ${r.blocked} học viên trên máy này`
					: 'Đã gửi lệnh xoá sạch máy — xoá xong hệ thống tự đẩy lại học viên đang học',
			);
			onDone();
		} catch (e) {
			showToast('error', errMsg(e, 'Không gửi được lệnh'));
		} finally {
			setBusy(false);
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			tone='danger'
			icon={<TrashSvg />}
			title='Xoá sạch máy chấm công'
			subtitle={deviceLabel(device)}
			className={`${base.modal} ${base.modalSm}`}
			bodyClassName={base.modalBody}
			footer={
				<>
					<button
						className={base.btnCancel}
						onClick={onClose}
						disabled={busy}
					>
						Hủy
					</button>
					<button
						className={base.btnDanger}
						disabled={busy || !match}
						onClick={submit}
					>
						<TrashSvg /> Xoá sạch máy
					</button>
				</>
			}
		>
			<p className={base.deleteDesc}>
				Máy sẽ xoá <strong>toàn bộ người dùng, vân tay và lượt chấm</strong> đang giữ — kể cả người do phần mềm khác thêm
				(vd chấm công nhân viên). Không hoàn tác được trên máy. Lượt chấm đã về hệ thống, bảng công và điểm danh giữ
				nguyên.
			</p>
			<div className={styles.toggleRow}>
				<div>
					<div className={styles.toggleTitle}>Không đẩy lại học viên đang học</div>
					<div className={styles.toggleDesc}>
						{block
							? `Máy để trống hẳn: học viên đang học${wantedCount ? ` (${wantedCount} người)` : ''} bị ngưng đồng bộ trên máy này — bấm "Đẩy lại" từng người ở màn Người dùng trên máy.`
							: `Tắt: xoá xong hệ thống tự đẩy lại học viên đang học${wantedCount ? ` (${wantedCount} người)` : ''} kèm vân tay đã lưu xuống máy.`}
					</div>
				</div>
				<Toggle
					on={block}
					onChange={() => setBlock((v) => !v)}
					title='Không đẩy lại học viên đang học'
				/>
			</div>
			<FormField label={`Gõ "${label}" để xác nhận`}>
				<input
					className={base.formInput}
					value={typed}
					onChange={(e) => setTyped(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === 'Enter') submit();
					}}
					autoComplete='off'
					spellCheck={false}
				/>
			</FormField>
		</Modal>
	);
}
