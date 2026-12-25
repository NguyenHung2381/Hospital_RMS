import { Badge, TableEmpty } from '@/shared/components';
import { SkeletonTable } from '@/shared/components/Loading';
import base from '@/shared/components/Table/CrudPage.module.css';
import { Pagination } from '@/shared/components/Table/Pagination';
import tbl from '@/shared/components/Table/Table.module.css';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { useRealtimeUpdate } from '@/layouts/hooks/useRealtime';
import { showToast } from '@/shared/utils/feedback';
import { formatDateTimeVN, formatTimeVN, toIsoDate } from '@/shared/utils/formatDate';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { attendanceDeviceApi } from '../api/attendanceDeviceApi';
import type { AttendanceDevice, CommandStatus, DeviceCommand } from '../types/attendanceDevice.type';
import { commandText, groupCommands, type DayGroup } from '../utils/dayGroups';
import { COMMAND_STATUS, deviceLabel, timesheetHref } from '../utils/labels';
import styles from '../pages/AttendanceDevices.module.css';
import { DayRow } from './DayRow';

const COLS = 6;

/** "96 lệnh · 90 xong · 2 lỗi · 4 đang chờ" */
function dayMeta(groups: DayGroup<DeviceCommand>[], day: string) {
	const cmds = groups.filter((g) => g.day === day).flatMap((g) => g.items);
	const count = (...s: CommandStatus[]) => cmds.filter((c) => s.includes(c.status)).length;
	const parts: [number, string][] = [
		[cmds.length, 'lệnh'],
		[count('done'), 'xong'],
		[count('failed'), 'lỗi'],
		[count('pending', 'sent'), 'đang chờ'],
		[count('cancelled'), 'đã hủy'],
	];
	return parts
		.filter(([n]) => n > 0)
		.map(([n, label]) => `${n} ${label}`)
		.join(' · ');
}

/** Máy báo xong lệnh cuối cùng của dòng lúc nào — cùng ngày thì chỉ cần giờ */
function doneLabel({ day, items }: DayGroup<DeviceCommand>) {
	const last = items.map((c) => c.done_at ?? '').sort().pop();
	if (!last) return '—';
	return toIsoDate(last) === day ? formatTimeVN(last) : formatDateTimeVN(last);
}

/** Kết quả lệnh "Kéo lại lượt chấm": máy đã gửi về bao nhiêu lượt + mở bảng công đúng khoảng ngày */
function AttlogResultLine({ cmd }: { cmd: DeviceCommand }) {
	const a = cmd.attlog!;
	const text =
		cmd.status === 'pending' || cmd.status === 'sent'
			? `Hệ thống đang có ${a.in_range} lượt của máy trong khoảng này`
			: cmd.status === 'done'
				? a.received
					? `Máy đã gửi về ${a.received} lượt mới · tổng ${a.in_range} lượt trong khoảng`
					: a.in_range
						? `Không có lượt mới (máy gửi lại lượt đã có) · tổng ${a.in_range} lượt trong khoảng`
						: 'Máy báo xong nhưng chưa gửi lượt nào — khoảng ngày không có lượt chấm, hoặc máy chưa gửi xong'
				: null;
	if (!text) return null;
	return (
		<div className={tbl.cellSub}>
			{text}
			{a.in_range > 0 && (
				<>
					{' · '}
					<Link
						to={timesheetHref(a.from, a.to, cmd.device_id)}
						className={styles.link}
					>
						Xem bảng công
					</Link>
				</>
			)}
		</div>
	);
}

export function CommandsPanel({ devices }: { devices: AttendanceDevice[] }) {
	const [deviceId, setDeviceId] = useState<number | ''>('');
	const [status, setStatus] = useState<CommandStatus | ''>('');
	const [refreshKey, setRefreshKey] = useState(0);
	const loadKey = JSON.stringify([deviceId, status]);
	const [data, setData] = useState<{ key: string; rows: DeviceCommand[] } | null>(null);
	const loading = data?.key !== loadKey;

	const groups = useMemo(() => groupCommands(data?.rows ?? []), [data]);
	const pg = useClientPaging(groups, 50);
	// Đổi bộ lọc thì về trang 1
	const filter =
		<T,>(set: (v: T) => void) =>
		(v: T) => {
			set(v);
			pg.setPage(1);
		};

	useRealtimeUpdate('attendance_device', () => setRefreshKey((k) => k + 1));

	useEffect(() => {
		let alive = true;
		attendanceDeviceApi
			.commands({ device_id: deviceId, status })
			.then((r) => alive && setData({ key: loadKey, rows: r }))
			.catch(() => {
				if (!alive) return;
				showToast('error', 'Không tải được lệnh đồng bộ');
				setData({ key: loadKey, rows: [] });
			});
		return () => {
			alive = false;
		};
	}, [deviceId, status, refreshKey, loadKey]);

	return (
		<>
			<div className={styles.filterBar}>
				<select
					// Ô lọc của thanh công cụ (36px) — pageSizeSelect là kiểu ô "20 / trang" (32px), đứng cạnh ô ngày bị thấp lệch
					className={tbl.filterSelect}
					value={deviceId}
					onChange={(e) => filter(setDeviceId)(e.target.value ? Number(e.target.value) : '')}
					aria-label='Lọc theo máy'
				>
					<option value=''>Tất cả máy</option>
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
					className={tbl.filterSelect}
					value={status}
					onChange={(e) => filter(setStatus)(e.target.value as CommandStatus | '')}
					aria-label='Lọc theo trạng thái'
				>
					<option value=''>Mọi trạng thái</option>
					{(Object.keys(COMMAND_STATUS) as CommandStatus[]).map((s) => (
						<option
							key={s}
							value={s}
						>
							{COMMAND_STATUS[s].label}
						</option>
					))}
				</select>
				<span className={`${base.descText} ${styles.pushRight}`}>
					Máy tự hỏi lệnh khoảng 10–30 giây một lần khi đang kết nối.
				</span>
			</div>
			<div className={base.tableWrap}>
				<table className={base.table}>
					<thead>
						<tr>
							<th className={base.th}>Học viên</th>
							<th className={base.th}>Lệnh</th>
							<th className={base.th}>Trạng thái</th>
							<th className={base.th}>Máy</th>
							<th className={base.th}>Tạo lúc</th>
							<th className={base.th}>Máy báo xong</th>
						</tr>
					</thead>
					<tbody>
						{loading ? (
							<SkeletonTable
								rows={6}
								cols={COLS}
							/>
						) : groups.length === 0 ? (
							<TableEmpty
								colSpan={COLS}
								title='Chưa có lệnh nào'
								desc='Lệnh được tạo khi duyệt máy, khi học viên vào/ra khóa học hoặc khi có vân tay mới.'
							/>
						) : (
							pg.paged.map((g, i) => {
								const c = g.items[0];
								const st = COMMAND_STATUS[c.status];
								return (
									<Fragment key={g.key}>
										{pg.paged[i - 1]?.day !== g.day && (
											<DayRow
												day={g.day}
												meta={dayMeta(groups, g.day)}
												colSpan={COLS}
											/>
										)}
										<tr className={base.tr}>
											<td className={base.td}>
												<div className={tbl.cellTitle}>{c.trainee_name ?? (c.pin ? `Mã ${c.pin}` : 'Cả máy')}</div>
												{c.trainee_name && <div className={tbl.cellSub}>{c.pin ?? c.trainee_id}</div>}
											</td>
											<td className={base.td}>
												{commandText(g.items)}
												{c.attlog && <AttlogResultLine cmd={c} />}
											</td>
											<td className={base.td}>
												<Badge tone={st.tone}>{st.label}</Badge>
												{c.status === 'failed' && c.return_code !== null && (
													<div className={tbl.cellSub}>
														Mã lỗi {c.return_code} · thử {Math.max(...g.items.map((x) => x.attempts))} lần
													</div>
												)}
											</td>
											<td className={base.td}>
												<span className={base.descText}>{c.device_name}</span>
											</td>
											<td className={`${base.td} ${styles.nowrap}`}>{formatTimeVN(c.created_at)}</td>
											<td className={`${base.td} ${styles.nowrap}`}>{doneLabel(g)}</td>
										</tr>
									</Fragment>
								);
							})
						)}
					</tbody>
				</table>
			</div>
			{!loading && groups.length > 0 && (
				<Pagination
					{...pg.pagination}
					itemLabel='dòng'
				/>
			)}
			{(data?.rows.length ?? 0) >= 300 && (
				<p className={styles.footNote}>Chỉ hiện 300 lệnh gần nhất — chọn một máy hoặc trạng thái để xem thêm.</p>
			)}
		</>
	);
}
