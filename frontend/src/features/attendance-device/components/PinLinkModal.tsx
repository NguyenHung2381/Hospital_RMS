import { useCallback, useEffect, useRef, useState } from 'react';
import { EditSvg, InfoSvg, LinkSvg, RefreshSvg, SearchSvg, UserPlusSvg, XSvg } from '@/assets/icons';
import { Badge, Button, HelpTip, Modal, ToggleField, confirmDialog } from '@/shared/components';
import type { BadgeTone } from '@/shared/components';
import { RowAction, RowActions } from '@/shared/components/Table/TableToolbar';
import { SkeletonTable } from '@/shared/components/Loading';
import base from '@/shared/components/Table/CrudPage.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { useRealtimeUpdate } from '@/layouts/hooks/useRealtime';
import { showToast } from '@/shared/utils/feedback';
import { formatDateTimeVN, formatDateVN, relativeTime } from '@/shared/utils/formatDate';
import { attendanceDeviceApi } from '../api/attendanceDeviceApi';
import type {
	AttendanceDevice,
	DevicePin,
	DevicePinList,
	PinRelinkResult,
	TraineeCandidate,
} from '../types/attendanceDevice.type';
import { deviceLabel } from '../utils/labels';
import styles from '../pages/AttendanceDevices.module.css';
import own from './PinLinkModal.module.css';
import { errorMessage } from '@/shared/utils/errorMessage';


/** Khóa dòng: 1 mã có thể có lần ghép đang dùng / chưa ghép + các lần ghép đã xóa mã cũ */
const rowKey = (p: DevicePin) => (p.link_id ? `link:${p.link_id}` : `pin:${p.pin}`);

/** Trạng thái của mã đã ghép */
const linkStatus = (p: DevicePin): { label: string; tone: BadgeTone } => {
	switch (p.status) {
		case 'waiting':
			return { label: 'Chờ máy gửi vân tay', tone: 'blue' };
		case 'copying':
			return {
				label: `Đang chép vân tay ${p.fingers_copied}/${p.fingers_received} ngón`,
				tone: 'blue',
			};
		case 'deleting':
			return { label: 'Đang xóa mã cũ khỏi máy', tone: 'blue' };
		default:
			if (!p.copy_fp) return { label: 'Đã ghép lượt chấm', tone: 'green' };
			return { label: p.old_deleted_at ? 'Xong · đã xóa mã cũ' : 'Xong', tone: 'green' };
	}
};

/**
 * Ghép mã người dùng có sẵn trên máy (đăng ký vân tay từ trước, mã không theo mã học viên) với
 * học viên trên hệ thống — backend devicePinLinkService.
 */
export function PinLinkModal({ device, onClose }: { device: AttendanceDevice; onClose: () => void }) {
	const [data, setData] = useState<DevicePinList | null>(null);
	const [error, setError] = useState('');
	const [busy, setBusy] = useState(false);
	// Mã đang chọn học viên (mỗi lúc 1 mã)
	const [editing, setEditing] = useState<string | null>(null);
	const [deleteOld, setDeleteOld] = useState(true);

	const [refreshKey, setRefreshKey] = useState(0);
	const load = useCallback(() => setRefreshKey((k) => k + 1), []);

	useEffect(() => {
		attendanceDeviceApi
			.pins(device.id)
			.then((r) => {
				setData(r);
				setError('');
			})
			.catch((e: unknown) => setError(errorMessage(e, 'Không đọc được danh sách mã trên máy')));
	}, [device.id, refreshKey]);
	// Máy gửi vân tay / báo xong lệnh ⇒ trạng thái chép thay đổi
	useRealtimeUpdate(['attendance_device', 'attendance_punch'], load);

	const pullFromDevice = async () => {
		setBusy(true);
		try {
			await attendanceDeviceApi.pullFingerprints(device.id);
			showToast('success', 'Đã gửi lệnh — máy sẽ gửi lại danh sách người dùng trong ít phút');
			load();
		} catch (e) {
			showToast('error', errorMessage(e, 'Không gửi được lệnh'));
		} finally {
			setBusy(false);
		}
	};

	const link = async (pin: string, trainee: TraineeCandidate) => {
		setBusy(true);
		try {
			const r = await attendanceDeviceApi.linkPins(
				device.id,
				[{ pin, trainee_id: trainee.id }],
				!!data?.can_copy && deleteOld,
			);
			const parts = [`Đã ghép mã ${pin} với ${trainee.full_name}`];
			if (r.rematching) parts.push(`đang ghép lại ${r.rematching} lượt chấm cũ`);
			if (data?.can_copy) parts.push('máy sẽ gửi vân tay để chép trong ít phút');
			showToast('success', parts.join(' — '));
			setEditing(null);
			load();
		} catch (e) {
			showToast('error', errorMessage(e, 'Ghép thất bại'));
		} finally {
			setBusy(false);
		}
	};

	/** Ghép nhầm người ⇒ chuyển mã (vân tay + lượt chấm) sang học viên đúng */
	const relink = async (p: DevicePin, trainee: TraineeCandidate) => {
		const from = p.trainee_name ?? p.trainee_id;
		let r: PinRelinkResult | null = null;
		const ok = await confirmDialog({
			title: `Chuyển mã ${p.pin} sang ${trainee.full_name}?`,
			message: (
				<div className={own.confirm}>
					<p>
						Mã <b>{p.pin}</b> đang tính cho <b>{from}</b>. Sau khi chuyển:
					</p>
					<ul>
						{p.fingers_received > 0 && (
							<li>
								Vân tay nhận từ mã này chuyển sang {trainee.full_name}. Máy nào đang giữ các ngón đó trên mã của {from}{' '}
								sẽ xóa {from} rồi nạp lại với các ngón còn lại của họ.
							</li>
						)}
						<li>
							Điểm danh hội nghị lấy từ lượt chấm của mã này bị bỏ khỏi {from} và ghép lại cho{' '}
							{trainee.full_name}. Khóa đã chốt điểm thì giữ nguyên.
						</li>
					</ul>
					<p className={own.confirmNote}>
						Không tự sửa: điểm danh ca của {from}, và lượt chấm bằng chính mã học viên của {from} sau khi vân tay đã chép
						sang — kiểm tra và chỉnh tay nếu cần.
					</p>
				</div>
			),
			confirmLabel: 'Chuyển mã',
			errorFallback: 'Chuyển mã thất bại',
			onConfirm: async () => {
				r = await attendanceDeviceApi.relinkPin(device.id, p.pin, trainee.id, p.link_id);
			},
		});
		if (!ok) return;
		setEditing(null);
		const res = r as PinRelinkResult | null;
		const parts = [`Đã chuyển mã ${p.pin} sang ${trainee.full_name}`];
		if (res?.punches) parts.push(`đang ghép lại ${res.punches} lượt chấm`);
		if (res?.attendance_locked)
			parts.push(`${res.attendance_locked} buổi của ${from} giữ nguyên vì khóa đã chốt điểm`);
		showToast('success', parts.join(' — '));
		load();
	};

	const unlink = async (p: DevicePin) => {
		const ok = await confirmDialog({
			title: `Gỡ ghép mã ${p.pin}?`,
			// Chuỗi thường: hộp thoại hiện mỗi phần tử con thành 1 đoạn riêng
			message:
				`Lượt chấm mới của mã ${p.pin} sẽ không còn tính cho ${p.trainee_name}; lượt đã ghép vào điểm danh giữ nguyên.` +
				(p.fingers_received > 0
					? ' Vân tay nhận từ mã này bị xóa khỏi hệ thống, nhưng bản đã chép xuống máy không tự gỡ.'
					: ''),
			tone: 'danger',
			confirmLabel: 'Gỡ ghép',
			onConfirm: () => attendanceDeviceApi.unlinkPin(device.id, p.pin, p.link_id),
		});
		if (!ok) return;
		showToast('success', `Đã gỡ ghép mã ${p.pin}`);
		load();
	};

	const pins = data?.pins ?? [];
	const unlinkedCount = pins.filter((p) => !p.trainee_id).length;
	// Mã đã cấp lại cho người mới: có dòng chưa ghép cùng mã với lần ghép đã xóa
	const reusedPins = new Set(pins.filter((p) => !p.trainee_id).map((p) => p.pin));

	return (
		<Modal
			open
			onClose={onClose}
			size='xl'
			icon={<LinkSvg />}
			title='Ghép mã trên máy với học viên'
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
			<p className={`${styles.modalNote} ${own.intro}`}>
				Chọn học viên cho các mã trên máy không khớp mã học viên.
				<HelpTip>
					Máy chỉ tự nhận ra học viên khi mã trên máy là 8 số của mã học viên (HV12345678 ⇒ 12345678). Người đã đăng
					ký vân tay từ trước bằng mã khác thì chọn học viên cho mã đó: lượt chấm của mã (kể cả lượt cũ chưa nhận ra)
					được tính cho học viên
					{data?.can_copy && ', vân tay được chép sang mã học viên và sang các máy khác — không phải quét lại'}.
				</HelpTip>
			</p>

			{data && !data.can_copy && (
				<div className={own.notice}>
					<InfoSvg />
					<span>
						{!data.fp_sync
							? 'Đồng bộ vân tay đang tắt (Cấu hình hệ thống → Điểm danh → Máy chấm công vân tay) nên chỉ ghép lượt chấm, không chép vân tay.'
							: device.allow_internet
								? 'Máy qua Internet chưa được đồng bộ vân tay (máy chủ chưa khai ICLOCK_FP_CIDRS) nên chỉ ghép lượt chấm: học viên tiếp tục chấm bằng mã cũ.'
								: 'Máy chỉ dùng cho hội nghị nên chỉ ghép lượt chấm, không chép vân tay.'}
					</span>
				</div>
			)}

			<div className={own.toolbar}>
				<span className={own.source}>
					{data?.check_pending
						? 'Đang chờ máy gửi lại danh sách người dùng…'
						: data?.people_updated_at
							? `Danh sách người dùng máy gửi lúc ${formatDateTimeVN(data.people_updated_at)}`
							: 'Máy chưa gửi danh sách người dùng'}
				</span>
				<Button
					variant='secondary'
					size='sm'
					icon={<RefreshSvg />}
					onClick={pullFromDevice}
					disabled={busy || !!data?.check_pending || data?.device_status !== 'active'}
				>
					Lấy lại từ máy
				</Button>
			</div>

			{data?.can_copy && unlinkedCount > 0 && (
				<ToggleField
					label='Xóa mã cũ khỏi máy sau khi chép xong vân tay'
					help='Tránh một ngón tay nằm ở hai người trên cùng máy. Tắt nếu mã cũ còn dùng cho việc khác (vd chấm công nhân viên bằng phần mềm khác).'
					checked={deleteOld}
					onChange={setDeleteOld}
				/>
			)}

			{error && <div className={own.error}>{error}</div>}

			<div className={`${base.tableWrap} ${own.tableWrap}`}>
				<table className={base.table}>
					<thead>
						<tr>
							<th className={base.th}>Mã trên máy</th>
							<th className={`${base.th} ${base.thRight}`}>Lượt chưa nhận ra</th>
							<th className={`${base.th} ${own.thTrainee}`}>Học viên</th>
							<th className={`${base.th} ${base.thRight}`}>Thao tác</th>
						</tr>
					</thead>
					<tbody>
						{!data && !error ? (
							<SkeletonTable
								rows={3}
								cols={4}
							/>
						) : pins.length === 0 ? (
							<tr>
								<td
									colSpan={4}
									className={`${base.td} ${own.empty}`}
								>
									Không có mã nào lạ trên máy — mọi người dùng máy đã gửi lên đều khớp học viên.
									{!data?.people_updated_at && ' Bấm "Lấy lại từ máy" để máy gửi danh sách người dùng.'}
								</td>
							</tr>
						) : (
							pins.map((p) => {
								const st = p.trainee_id ? linkStatus(p) : null;
								const key = rowKey(p);
								return (
									<tr
										key={key}
										className={base.tr}
									>
										<td className={base.td}>
											{/* Đã chép vân tay sang mã học viên rồi xóa mã cũ ⇒ người này giờ dùng mã học viên */}
											<div className={`${base.itemName} ${styles.mono}`}>{p.moved_to_pin ?? p.pin}</div>
											<div className={tbl.cellSub}>
												{p.old_deleted_at
													? (p.moved_to_pin
															? `Trước là mã ${p.pin} · đã xóa lúc ${formatDateTimeVN(p.old_deleted_at)}`
															: `Đã xóa khỏi máy lúc ${formatDateTimeVN(p.old_deleted_at)}` +
																(p.copy_fp ? ' · chưa chép vân tay sang mã học viên' : '')) +
														(reusedPins.has(p.pin) ? ` — máy đã cấp lại mã ${p.pin} cho người khác` : '')
													: p.device_name
														? `Tên trên máy: ${p.device_name}`
														: 'Máy chưa gửi tên'}
											</div>
											{p.staff_name && <div className={tbl.cellSub}>Trùng mã nhân viên của {p.staff_name}</div>}
										</td>
										<td className={`${base.td} ${styles.tdNum}`}>
											<div>{p.unmatched_punches}</div>
											{p.last_punch_at && <div className={tbl.cellSub}>gần nhất {relativeTime(p.last_punch_at)}</div>}
										</td>
										<td className={base.td}>
											{p.trainee_id && editing === key ? (
												<>
													<div className={tbl.cellSub}>
														Đang ghép: {p.trainee_name} · {p.trainee_id}
													</div>
													<TraineePicker
														initialQuery=''
														busy={busy}
														excludeId={p.trainee_id}
														actionLabel='Chuyển'
														onPick={(t) => relink(p, t)}
														onCancel={() => setEditing(null)}
													/>
												</>
											) : p.trainee_id && st ? (
												<>
													<div className={base.itemName}>{p.trainee_name}</div>
													<div className={tbl.cellSub}>{p.trainee_id}</div>
													<Badge
														tone={st.tone}
														dot
													>
														{st.label}
													</Badge>
												</>
											) : editing === key ? (
												<TraineePicker
													initialQuery={p.device_name ?? ''}
													busy={busy}
													onPick={(t) => link(p.pin, t)}
													onCancel={() => setEditing(null)}
												/>
											) : (
												<span className={base.descText}>Chưa ghép</span>
											)}
										</td>
										<td className={`${base.td} ${base.tdActions}`}>
											<RowActions>
												{p.trainee_id ? (
													<>
														<RowAction
															title='Đổi học viên'
															aria-label={`Đổi học viên của mã ${p.pin} (đang là ${p.trainee_name})`}
															disabled={busy || data?.device_status !== 'active' || editing === key}
															onClick={() => setEditing(key)}
														>
															<EditSvg />
														</RowAction>
														<RowAction
															title='Gỡ ghép'
														aria-label={`Gỡ ghép mã ${p.pin} khỏi ${p.trainee_name}`}
														tone='warn'
														disabled={busy}
														onClick={() => unlink(p)}
													>
														<XSvg />
														</RowAction>
													</>
												) : (
													<RowAction
														title='Chọn học viên'
														aria-label={`Chọn học viên cho mã ${p.pin}`}
														disabled={busy || data?.device_status !== 'active' || editing === key}
														onClick={() => setEditing(key)}
													>
														<UserPlusSvg />
													</RowAction>
												)}
											</RowActions>
										</td>
									</tr>
								);
							})
						)}
					</tbody>
				</table>
			</div>
		</Modal>
	);
}

/** Ô tìm học viên (tên / mã / số điện thoại) — kết quả hiện ngay bên dưới, bấm để ghép */
function TraineePicker({
	initialQuery,
	busy,
	excludeId,
	actionLabel = 'Ghép',
	onPick,
	onCancel,
}: {
	initialQuery: string;
	busy: boolean;
	/** Học viên đang ghép — không hiện trong kết quả */
	excludeId?: string;
	actionLabel?: string;
	onPick: (t: TraineeCandidate) => void;
	onCancel: () => void;
}) {
	const [q, setQ] = useState(initialQuery);
	const [found, setResults] = useState<TraineeCandidate[] | null>(null);
	// Học viên đang ghép không hiện trong kết quả
	const results = found && excludeId ? found.filter((x) => x.id !== excludeId) : found;
	const [loading, setLoading] = useState(false);
	const inputRef = useRef<HTMLInputElement>(null);
	// Bỏ kết quả của lượt tìm cũ về sau lượt mới
	const seq = useRef(0);

	useEffect(() => {
		inputRef.current?.focus();
		inputRef.current?.select();
	}, []);

	useEffect(() => {
		const term = q.trim();
		// Dưới 2 ký tự: phần hiển thị tự hiện gợi ý, không gọi máy chủ
		if (term.length < 2) return;
		const my = ++seq.current;
		const t = setTimeout(async () => {
			setLoading(true);
			try {
				const r = await attendanceDeviceApi.traineeCandidates(term);
				if (my === seq.current) setResults(r);
			} catch {
				if (my === seq.current) setResults([]);
			} finally {
				if (my === seq.current) setLoading(false);
			}
		}, 300);
		return () => clearTimeout(t);
	}, [q]);

	return (
		<div className={own.picker}>
			<div className={own.searchRow}>
				<div className={own.search}>
					<SearchSvg />
					<input
						ref={inputRef}
						className={own.searchInput}
						value={q}
						onChange={(e) => setQ(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === 'Escape') {
								e.stopPropagation();
								onCancel();
							}
						}}
						placeholder='Tên, mã HV hoặc số điện thoại'
						aria-label='Tìm học viên để ghép'
					/>
				</div>
				<Button
					variant='ghost'
					size='sm'
					onClick={onCancel}
				>
					Hủy
				</Button>
			</div>
			{q.trim().length < 2 ? (
				<div className={own.hint}>Gõ ít nhất 2 ký tự.</div>
			) : loading && !results ? (
				<div className={own.hint}>Đang tìm…</div>
			) : results && results.length === 0 ? (
				<div className={own.hint}>Không tìm thấy học viên đang hoạt động nào.</div>
			) : (
				results && (
					<ul
						className={own.results}
						aria-label='Kết quả tìm học viên'
					>
						{results.map((t) => (
							<li key={t.id}>
								<button
									type='button'
									className={own.result}
									disabled={busy}
									onClick={() => onPick(t)}
								>
									<span className={own.resultName}>{t.full_name}</span>
									<span className={own.resultSub}>
										{t.id}
										{t.dob ? ` · sinh ${formatDateVN(t.dob)}` : ''}
										{t.on_devices ? ' · đang học' : ''}
									</span>
									<span className={own.resultAction}>
										<LinkSvg /> {actionLabel}
									</span>
								</button>
							</li>
						))}
					</ul>
				)
			)}
		</div>
	);
}
