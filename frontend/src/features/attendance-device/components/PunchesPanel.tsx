import { RefreshSvg } from '@/assets/icons';
import { Badge, Button, DatePicker, TableEmpty } from '@/shared/components';
import { ActionMenu } from '@/shared/components/ActionMenu';
import { SkeletonTable } from '@/shared/components/Loading';
import base from '@/shared/components/Table/CrudPage.module.css';
import { Pagination } from '@/shared/components/Table/Pagination';
import tbl from '@/shared/components/Table/Table.module.css';
import { useClientPaging } from '@/shared/hooks/useClientPaging';
import { useRealtimeUpdate } from '@/layouts/hooks/useRealtime';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN } from '@/shared/utils/formatDate';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { attendanceDeviceApi } from '../api/attendanceDeviceApi';
import type { AttendanceDevice, DevicePunch, PunchFilter } from '../types/attendanceDevice.type';
import { groupPunches, punchTimes } from '../utils/dayGroups';
import { PUNCH_RESULT, deviceLabel } from '../utils/labels';
import styles from '../pages/AttendanceDevices.module.css';
import { DayRow } from './DayRow';

const FILTERS: { key: PunchFilter; label: string }[] = [
	{ key: 'unmatched', label: 'Chưa khớp' },
	{ key: 'matched', label: 'Đã tính' },
	{ key: 'skipped', label: 'Bỏ qua' },
	{ key: 'all', label: 'Tất cả' },
];

// Ghép lại: máy chủ nhận tối đa 90 ngày; 7 ngày gần nhất vốn đã tự ghép 5 phút/lần
const REMATCH_DAYS = [7, 30, 90];
const COLS = 4;

export function PunchesPanel({
	devices,
	canManage,
}: {
	devices: AttendanceDevice[];
	canManage: boolean;
}) {
	const [status, setStatus] = useState<PunchFilter>('unmatched');
	const [deviceId, setDeviceId] = useState<number | ''>('');
	const [from, setFrom] = useState('');
	const [to, setTo] = useState('');
	const [refreshKey, setRefreshKey] = useState(0);
	// Kết quả gắn với bộ lọc đã tải — đổi bộ lọc là "đang tải" cho tới khi có kết quả mới
	const loadKey = JSON.stringify([status, deviceId, from, to]);
	const [data, setData] = useState<{ key: string; rows: DevicePunch[] } | null>(null);
	const loading = data?.key !== loadKey;
	const [rematching, setRematching] = useState(false);

	const groups = useMemo(() => groupPunches(data?.rows ?? []), [data]);
	const pg = useClientPaging(groups, 50);
	const dayMeta = (day: string) => {
		const ofDay = groups.filter((g) => g.day === day);
		const people = new Set(ofDay.map((g) => g.items[0].trainee_id ?? `${g.items[0].device_id}|${g.items[0].pin}`));
		return `${people.size} người · ${ofDay.reduce((n, g) => n + g.items.length, 0)} lượt`;
	};
	// Đổi bộ lọc thì về trang 1
	const filter =
		<T,>(set: (v: T) => void) =>
		(v: T) => {
			set(v);
			pg.setPage(1);
		};

	useRealtimeUpdate('attendance_punch', () => setRefreshKey((k) => k + 1));

	useEffect(() => {
		let alive = true;
		attendanceDeviceApi
			.punches({ status, device_id: deviceId, from, to })
			.then((r) => alive && setData({ key: loadKey, rows: r }))
			.catch(() => {
				if (!alive) return;
				showToast('error', 'Không tải được lượt chấm');
				setData({ key: loadKey, rows: [] });
			});
		return () => {
			alive = false;
		};
	}, [status, deviceId, from, to, refreshKey, loadKey]);

	const rematch = async (days: number) => {
		setRematching(true);
		try {
			const r = await attendanceDeviceApi.rematch(days);
			const done = [
				r.matched ? `nhận ra học viên của ${r.matched}/${r.total} lượt chưa khớp` : '',
				r.seminar_matched ? `ghép ${r.seminar_matched} lượt vào hội nghị` : '',
				r.shift_changed ? `cập nhật ${r.shift_changed} ca` : '',
			].filter(Boolean);
			if (r.running) showToast('info', `Đang ghép lại ${days} ngày — máy chủ chạy tiếp, bảng tự cập nhật`);
			else if (done.length) showToast('success', `Đã ${done.join(', ')}`);
			else showToast('info', `Không có gì thay đổi (${r.total} lượt chưa khớp học viên trong ${days} ngày)`);
			setRefreshKey((k) => k + 1);
		} catch (e) {
			showToast('error', e instanceof Error ? e.message : 'Ghép lại thất bại');
		} finally {
			setRematching(false);
		}
	};

	return (
		<>
			<div className={styles.filterBar}>
				<div
					className={styles.segment}
					role='tablist'
					aria-label='Lọc theo kết quả ghép'
				>
					{FILTERS.map((f) => (
						<button
							key={f.key}
							role='tab'
							aria-selected={status === f.key}
							className={status === f.key ? styles.segmentActive : styles.segmentBtn}
							onClick={() => filter(setStatus)(f.key)}
						>
							{f.label}
						</button>
					))}
				</div>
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
				<DatePicker
					value={from}
					max={to || undefined}
					onChange={filter(setFrom)}
					placeholder='Từ ngày'
					className={styles.dateFilter}
				/>
				<DatePicker
					value={to}
					min={from || undefined}
					onChange={filter(setTo)}
					placeholder='Đến ngày'
					className={styles.dateFilter}
				/>
				{canManage && (
					<ActionMenu
						label='Ghép lại lượt chấm trong khoảng'
						items={REMATCH_DAYS.map((d) => ({ key: String(d), label: `${d} ngày gần nhất` }))}
						onSelect={(k) => void rematch(Number(k))}
					>
						<Button
							variant='secondary'
							size='sm'
							icon={<RefreshSvg />}
							loading={rematching}
							className={styles.pushRight}
							title='Khớp lại học viên và tính lại công theo ca (sau khi duyệt ghi danh, mở lớp hoặc đổi mẫu ca tuần)'
						>
							Ghép lại…
						</Button>
					</ActionMenu>
				)}
			</div>

			<div className={base.tableWrap}>
				<table className={base.table}>
					<thead>
						<tr>
							<th className={base.th}>Người chấm</th>
							<th className={base.th}>Giờ chấm</th>
							<th className={base.th}>Kết quả</th>
							<th className={base.th}>Máy</th>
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
								title={status === 'unmatched' ? 'Không có lượt chấm nào chưa khớp' : 'Không có lượt chấm'}
								desc={
									status === 'unmatched'
										? 'Mọi lượt chấm đều đã tính công hoặc ghép vào hội nghị.'
										: 'Thử đổi bộ lọc hoặc khoảng ngày.'
								}
							/>
						) : (
							pg.paged.map((g, i) => {
								const p = g.items[0];
								// Ghép được hội nghị mà không vào ca nào ⇒ hiện là đã ghép (hội nghị)
								const st =
									p.seminar_id && p.result !== 'counted'
										? { label: 'Đã ghép hội nghị', tone: 'green' as const, hint: undefined }
										: PUNCH_RESULT[p.result];
								const name = p.trainee_name ?? p.participant_name;
								return (
									<Fragment key={g.key}>
										{pg.paged[i - 1]?.day !== g.day && (
											<DayRow
												day={g.day}
												meta={dayMeta(g.day)}
												colSpan={COLS}
											/>
										)}
										<tr className={base.tr}>
											<td className={base.td}>
												<div className={tbl.cellTitle}>{name ?? `Mã ${p.pin}`}</div>
												<div className={tbl.cellSub}>
													{[
														p.trainee_id ?? (name ? 'Người tham dự hội nghị' : 'Chưa biết là ai'),
														// Mã thường = mã học viên bỏ chữ HV; chỉ ghi ra khi khác (mã cũ đã ghép, hội nghị)
														name && p.trainee_id !== `HV${p.pin}` && `mã trên máy ${p.pin}`,
													]
														.filter(Boolean)
														.join(' · ')}
												</div>
											</td>
											<td className={base.td}>
												<div className={styles.punchTimes}>
													{punchTimes(g.items).map(([time, count]) => (
														<span key={time}>
															{time}
															{count > 1 && <span className={styles.punchRepeat}> ({count} lần)</span>}
														</span>
													))}
												</div>
											</td>
											<td className={base.td}>
												<Badge
													tone={st.tone}
													title={st.hint}
												>
													{st.label}
												</Badge>
												{p.shift_date && p.course_id && (
													<div className={styles.resultRef}>
														<Link
															to={`/admin/courses/${encodeURIComponent(p.course_id)}?tab=timesheet`}
															className={styles.link}
														>
															{p.course_name}
														</Link>
														<div className={tbl.cellSub}>
															{p.shift_name ?? 'Tự do'}
															{/* Ca đêm: lượt chấm sau nửa đêm thuộc ca của ngày trước */}
															{p.shift_date.slice(0, 10) !== g.day && ` · ca ngày ${formatDateVN(p.shift_date)}`}
														</div>
													</div>
												)}
												{p.seminar_id && (
													<div className={styles.resultRef}>
														<Link
															to={`/admin/seminars/${encodeURIComponent(p.seminar_id)}?tab=checkin`}
															className={styles.link}
														>
															{p.seminar_title ?? p.seminar_id}
														</Link>
														<div className={tbl.cellSub}>Hội nghị</div>
													</div>
												)}
											</td>
											<td className={base.td}>
												<span className={base.descText}>{p.device_name}</span>
											</td>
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
			{(data?.rows.length ?? 0) >= 500 && (
				<p className={styles.footNote}>Chỉ hiện 500 lượt gần nhất — thu hẹp khoảng ngày để xem thêm.</p>
			)}
		</>
	);
}
