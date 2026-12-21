import { RefreshSvg } from '@/assets/icons';
import { Badge, Button, DatePicker, TableEmpty } from '@/shared/components';
import { ActionMenu } from '@/shared/components/ActionMenu';
import { SkeletonTable } from '@/shared/components/Loading';
import base from '@/shared/components/Table/CrudPage.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { useRealtimeUpdate } from '@/layouts/hooks/useRealtime';
import { showToast } from '@/shared/utils/feedback';
import { formatDateTimeVN, formatDateVN } from '@/shared/utils/formatDate';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { attendanceDeviceApi } from '../api/attendanceDeviceApi';
import type { AttendanceDevice, DevicePunch, PunchFilter } from '../types/attendanceDevice.type';
import { PUNCH_STATUS, deviceLabel } from '../utils/labels';
import styles from '../pages/AttendanceDevices.module.css';

const FILTERS: { key: PunchFilter; label: string }[] = [
	{ key: 'unmatched', label: 'Chưa khớp' },
	{ key: 'matched', label: 'Đã ghép' },
	{ key: 'skipped', label: 'Bỏ qua' },
	{ key: 'all', label: 'Tất cả' },
];

// Ghép lại: máy chủ nhận tối đa 90 ngày; 7 ngày gần nhất vốn đã tự ghép 5 phút/lần
const REMATCH_DAYS = [7, 30, 90];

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
	const rows = data?.rows ?? [];
	const loading = data?.key !== loadKey;
	const [rematching, setRematching] = useState(false);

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
			// Khóa chấm theo ca không có buổi để ghép ⇒ báo riêng, kẻo tưởng không ghép được gì
			const done = [
				r.matched ? `ghép ${r.matched}/${r.total} lượt vào buổi học` : '',
				r.seminar_matched ? `ghép ${r.seminar_matched} lượt vào hội nghị` : '',
				r.shift_changed ? 'cập nhật điểm danh theo ca' : '',
			].filter(Boolean);
			if (r.running) showToast('info', `Đang ghép lại ${days} ngày — máy chủ chạy tiếp, bảng tự cập nhật`);
			else if (done.length) showToast('success', `Đã ${done.join(', ')}`);
			else showToast('info', `Chưa ghép thêm được lượt nào (${r.total} lượt chưa khớp trong ${days} ngày)`);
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
							onClick={() => setStatus(f.key)}
						>
							{f.label}
						</button>
					))}
				</div>
				<select
					// Ô lọc của thanh công cụ (36px) — pageSizeSelect là kiểu ô "20 / trang" (32px), đứng cạnh ô ngày bị thấp lệch
					className={tbl.filterSelect}
					value={deviceId}
					onChange={(e) => setDeviceId(e.target.value ? Number(e.target.value) : '')}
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
					onChange={setFrom}
					placeholder='Từ ngày'
					className={styles.dateFilter}
				/>
				<DatePicker
					value={to}
					min={from || undefined}
					onChange={setTo}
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
							title='Ghép lại các lượt chưa khớp và tính lại điểm danh theo ca (sau khi thêm buổi học, duyệt ghi danh hoặc đổi kiểu chấm công)'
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
							<th className={base.th}>Giờ chấm</th>
							<th className={base.th}>Mã trên máy</th>
							<th className={base.th}>Người chấm</th>
							<th className={base.th}>Buổi học / hội nghị</th>
							<th className={base.th}>Kết quả</th>
							<th className={base.th}>Máy</th>
						</tr>
					</thead>
					<tbody>
						{loading ? (
							<SkeletonTable
								rows={6}
								cols={6}
							/>
						) : rows.length === 0 ? (
							<TableEmpty
								colSpan={6}
								title={status === 'unmatched' ? 'Không có lượt chấm nào chưa khớp' : 'Không có lượt chấm'}
								desc={
									status === 'unmatched'
										? 'Mọi lượt chấm đều đã được ghép vào buổi học.'
										: 'Thử đổi bộ lọc hoặc khoảng ngày.'
								}
							/>
						) : (
							rows.map((p) => {
								// Ghép được hội nghị mà không ghép buổi học ⇒ hiện là đã ghép (hội nghị)
								const st =
									p.seminar_id && p.match_status !== 'matched'
										? { label: 'Đã ghép hội nghị', tone: 'green' as const, hint: undefined }
										: PUNCH_STATUS[p.match_status];
								return (
									<tr
										key={p.id}
										className={base.tr}
									>
										<td className={`${base.td} ${styles.nowrap}`}>{formatDateTimeVN(p.punched_at)}</td>
										<td className={`${base.td} ${styles.mono}`}>{p.pin}</td>
										<td className={base.td}>
											{p.trainee_name ?? p.participant_name ?? <span className={base.descText}>—</span>}
											{p.trainee_id && <div className={tbl.cellSub}>{p.trainee_id}</div>}
											{!p.trainee_name && p.participant_name && <div className={tbl.cellSub}>Người tham dự hội nghị</div>}
										</td>
										<td className={base.td}>
											{p.session_id && p.course_id ? (
												<>
													<Link
														to={`/admin/courses/${encodeURIComponent(p.course_id)}?tab=sessions`}
														className={styles.link}
													>
														{p.course_name}
													</Link>
													<div className={tbl.cellSub}>
														{formatDateVN(p.session_date)} · {p.start_time}
														{p.end_time ? `–${p.end_time}` : ''}
													</div>
												</>
											) : null}
											{p.seminar_id && (
												<div>
													<Link
														to={`/admin/seminars/${encodeURIComponent(p.seminar_id)}?tab=checkin`}
														className={styles.link}
													>
														{p.seminar_title ?? p.seminar_id}
													</Link>
													<div className={tbl.cellSub}>Hội nghị</div>
												</div>
											)}
											{!(p.session_id && p.course_id) && !p.seminar_id && <span className={base.descText}>—</span>}
										</td>
										<td className={base.td}>
											<Badge
												tone={st.tone}
												title={st.hint}
											>
												{st.label}
											</Badge>
										</td>
										<td className={base.td}>
											<span className={base.descText}>{p.device_name}</span>
										</td>
									</tr>
								);
							})
						)}
					</tbody>
				</table>
			</div>
			{rows.length >= 500 && (
				<p className={styles.footNote}>Chỉ hiện 500 lượt gần nhất — thu hẹp khoảng ngày để xem thêm.</p>
			)}
		</>
	);
}
