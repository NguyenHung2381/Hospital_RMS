import {
	ApproveSvg,
	CheckCircleSvg,
	DownloadSvg,
	EditSvg,
	FingerprintSvg,
	LinkSvg,
	RefreshSvg,
	UsersSvg,
	XCircleSvg,
} from '@/assets/icons';
import { RowAction, RowActions } from '@/shared/components/Table/TableToolbar';
import {
	Badge,
	ConfirmDeleteModal,
	confirmDialog,
	DatePicker,
	HelpTip,
	Modal,
	ModalActions,
	TableEmpty,
} from '@/shared/components';
import { FormField } from '@/shared/components/Input/FormField';
import { SkeletonTable } from '@/shared/components/Loading';
import base from '@/shared/components/Table/CrudPage.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { showToast } from '@/shared/utils/feedback';
import { formatDateTimeVN, relativeTime, toIsoDate } from '@/shared/utils/formatDate';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { attendanceDeviceApi } from '../api/attendanceDeviceApi';
import type { AttendanceDevice, DeviceFormData } from '../types/attendanceDevice.type';
import { DEVICE_PURPOSE, DEVICE_STATUS, deviceLabel, isOnline, timesheetHref } from '../utils/labels';
import { DeviceFormModal } from './DeviceFormModal';
import { DevicePeopleModal } from './DevicePeopleModal';
import { PinLinkModal } from './PinLinkModal';
import styles from '../pages/AttendanceDevices.module.css';
import { errorMessage } from '@/shared/utils/errorMessage';


export function DevicesPanel({
	devices,
	loading,
	canManage,
	onChanged,
}: {
	devices: AttendanceDevice[];
	loading: boolean;
	canManage: boolean;
	onChanged: () => void;
}) {
	const [editing, setEditing] = useState<AttendanceDevice | null>(null);
	const [deleting, setDeleting] = useState<AttendanceDevice | null>(null);
	const [pulling, setPulling] = useState<AttendanceDevice | null>(null);
	const [linking, setLinking] = useState<AttendanceDevice | null>(null);
	const [peopleOf, setPeopleOf] = useState<AttendanceDevice | null>(null);
	const today = toIsoDate(new Date());
	const [range, setRange] = useState({ from: today, to: today });
	const [busy, setBusy] = useState(false);
	const navigate = useNavigate();

	const run = async (fn: () => Promise<unknown>, ok: string, fail: string) => {
		setBusy(true);
		try {
			await fn();
			showToast('success', ok);
			onChanged();
			return true;
		} catch (e) {
			showToast('error', errorMessage(e, fail));
			return false;
		} finally {
			setBusy(false);
		}
	};

	const save = async (form: DeviceFormData) => {
		if (!editing) return;
		const approving = editing.status === 'pending';
		const done = await run(
			() => attendanceDeviceApi.update(editing.id, { ...form, ...(approving ? { status: 'active' } : {}) }),
			!approving
				? 'Đã lưu máy chấm công'
				: form.allow_internet
					? 'Đã duyệt máy'
					: 'Đã duyệt máy — học viên sẽ được gửi xuống máy trong ít phút',
			'Lưu thất bại',
		);
		if (done) setEditing(null);
	};

	const toggleActive = async (d: AttendanceDevice) => {
		// Tắt máy: server bỏ qua dữ liệu máy gửi lên trong lúc tắt — hỏi lại trước
		if (
			d.status === 'active' &&
			!(await confirmDialog({
				title: `Tắt "${deviceLabel(d)}"?`,
				message: 'Server sẽ ngừng nhận dữ liệu của máy này cho tới khi bật lại; lượt chấm trong lúc tắt có thể không được ghi nhận.',
				confirmLabel: 'Tắt máy',
				tone: 'danger',
			}))
		)
			return;
		return run(
			() => attendanceDeviceApi.update(d.id, { status: d.status === 'active' ? 'disabled' : 'active' }),
			d.status === 'active'
				? 'Đã tắt máy — server ngừng nhận dữ liệu của máy này'
				: d.status === 'suspended'
					? 'Đã mở khóa máy — máy sẽ gửi lại lượt chấm đang giữ trong ít phút'
					: 'Đã bật lại máy',
			'Không đổi được trạng thái',
		);
	};

	const resync = (d: AttendanceDevice) =>
		run(
			() => attendanceDeviceApi.resync(d.id),
			'Đã xếp lệnh gửi lại toàn bộ học viên xuống máy',
			'Không gửi lại được',
		);

	const pullFingerprints = (d: AttendanceDevice) =>
		run(
			() => attendanceDeviceApi.pullFingerprints(d.id),
			'Đã gửi lệnh — máy sẽ gửi lại vân tay trong ít phút, hệ thống tự chép sang máy khác',
			'Không gửi được lệnh',
		);

	const colCount = canManage ? 6 : 5;

	return (
		<>
			<div className={base.tableWrap}>
				<table className={base.table}>
					<thead>
						<tr>
							<th className={base.th}>Máy</th>
							<th className={base.th}>Trạng thái</th>
							<th className={base.th}>Kết nối</th>
							<th className={`${base.th} ${base.thRight}`}>Học viên trên máy</th>
							<th className={base.th}>Đồng bộ</th>
							{canManage && <th className={`${base.th} ${base.thRight}`}>Thao tác</th>}
						</tr>
					</thead>
					<tbody>
						{loading ? (
							<SkeletonTable
								rows={2}
								cols={colCount}
							/>
						) : devices.length === 0 ? (
							<TableEmpty
								colSpan={colCount}
								title='Chưa có máy chấm công nào kết nối'
								desc='Cài máy theo hướng dẫn bên dưới — máy tự hiện ở đây với trạng thái "Chờ duyệt".'
							/>
						) : (
							devices.map((d) => {
								const online = isOnline(d);
								const st = DEVICE_STATUS[d.status];
								return (
									<tr
										key={d.id}
										className={base.tr}
									>
										<td className={base.td}>
											<div className={base.itemCell}>
												<div className={`${base.itemAvatar} ${styles.deviceIcon}`}>
													<FingerprintSvg />
												</div>
												<div>
													<div className={base.itemName}>{deviceLabel(d)}</div>
													<div className={tbl.cellSub}>
														SN {d.serial_no}
														{d.location ? ` · ${d.location}` : ''}
													</div>
													<div
														className={tbl.cellSub}
														title={DEVICE_PURPOSE[d.purpose]?.hint}
													>
														Dùng cho: {DEVICE_PURPOSE[d.purpose]?.label ?? d.purpose}
													</div>
													{d.allow_internet && <div className={tbl.cellSub}>Qua Internet, chỉ gửi lượt chấm</div>}
												</div>
											</div>
										</td>
										<td className={base.td}>
											<Badge
												tone={st.tone}
												dot
											>
												{st.label}
											</Badge>
											{d.status === 'suspended' && (
												<div className={tbl.cellSub}>
													{d.suspend_reason ?? 'Nghi máy giả số serial'}
													{d.suspended_at ? ` · ${formatDateTimeVN(d.suspended_at)}` : ''}
												</div>
											)}
										</td>
										<td className={base.td}>
											<div className={online ? styles.online : styles.offline}>
												{d.last_seen_at
													? online
														? 'Đang kết nối'
														: `Mất kết nối · ${relativeTime(d.last_seen_at)}`
													: 'Chưa kết nối'}
											</div>
											<div className={tbl.cellSub}>
												{d.last_punch_at
													? `Lượt chấm gần nhất ${formatDateTimeVN(d.last_punch_at)}`
													: 'Chưa nhận lượt chấm'}
											</div>
										</td>
										<td className={`${base.td} ${styles.tdNum}`}>
											<div>{d.synced_users}</div>
											{d.user_count !== null && (
												<div className={tbl.cellSub}>
													máy báo {d.user_count} người · {d.fp_count ?? 0} vân tay
													{d.att_count !== null ? ` · ${d.att_count} lượt chấm` : ''}
												</div>
											)}
										</td>
										<td className={base.td}>
											{d.allow_internet ? (
												<span className={base.descText}>Không đồng bộ</span>
											) : d.failed_commands > 0 ? (
												<Badge tone='red'>{d.failed_commands} lệnh lỗi</Badge>
											) : d.pending_commands > 0 ? (
												<Badge tone='blue'>{d.pending_commands} lệnh đang chờ</Badge>
											) : d.status === 'active' ? (
												<span className={base.descText}>Đã đủ</span>
											) : (
												<span className={base.descText}>—</span>
											)}
										</td>
										{canManage && (
											<td className={`${base.td} ${base.tdActions}`}>
												{d.status === 'pending' ? (
													<RowActions>
														<RowAction
															title='Duyệt máy'
															aria-label={`Duyệt máy ${deviceLabel(d)}`}
															tone='success'
															disabled={busy}
															onClick={() => setEditing(d)}
														>
															<ApproveSvg />
														</RowAction>
													</RowActions>
												) : (
													<RowActions
														itemName={`máy ${deviceLabel(d)}`}
														deleteLabel='Xóa máy'
														onDelete={() => setDeleting(d)}
													>
														<RowAction
															title='Người dùng trên máy'
															aria-label={`Xem, xóa người dùng và dữ liệu trên máy ${deviceLabel(d)}`}
															onClick={() => setPeopleOf(d)}
														>
															<UsersSvg />
														</RowAction>
														<RowAction
															title='Sửa'
															aria-label={`Sửa tên, vị trí, mục đích của máy ${deviceLabel(d)}`}
															onClick={() => setEditing(d)}
														>
															<EditSvg />
														</RowAction>
														{d.status === 'active' && !d.allow_internet && (
															<>
																<RowAction
																	title='Đồng bộ lại học viên'
																	aria-label='Gửi lại toàn bộ học viên xuống máy'
																	disabled={busy}
																	onClick={() => resync(d)}
																>
																	<RefreshSvg />
																</RowAction>
																<RowAction
																	title='Kéo lượt chấm cũ'
																	aria-label='Kéo lại lượt chấm cũ từ máy'
																	onClick={() => setPulling(d)}
																>
																	<DownloadSvg />
																</RowAction>
																<RowAction
																	title='Lấy vân tay từ máy'
																	aria-label='Lấy vân tay có sẵn trên máy (học viên đã đăng ký từ trước) để chép sang máy khác'
																	disabled={busy}
																	onClick={() => pullFingerprints(d)}
																>
																	<FingerprintSvg />
																</RowAction>
																<RowAction
																	title='Ghép mã trên máy'
																	aria-label='Ghép mã người dùng có sẵn trên máy (vân tay đăng ký từ trước) với học viên trên hệ thống'
																	onClick={() => setLinking(d)}
																>
																	<LinkSvg />
																</RowAction>
															</>
														)}
														{d.status === 'active' ? (
															<RowAction
																title='Tắt máy'
																tone='warn'
																disabled={busy}
																onClick={() => void toggleActive(d)}
															>
																<XCircleSvg />
															</RowAction>
														) : (
															<RowAction
																title={d.status === 'suspended' ? 'Mở khóa' : 'Bật máy'}
																aria-label={
																	d.status === 'suspended'
																		? 'Mở khóa — kiểm tra máy thật vẫn ở đúng chỗ rồi mở khóa. Máy giả còn gửi thì sẽ bị khóa lại.'
																		: undefined
																}
																tone='success'
																disabled={busy}
																onClick={() => void toggleActive(d)}
															>
																<CheckCircleSvg />
															</RowAction>
														)}
													</RowActions>
												)}
											</td>
										)}
									</tr>
								);
							})
						)}
					</tbody>
				</table>
			</div>

			{editing && (
				<DeviceFormModal
					device={editing}
					approving={editing.status === 'pending'}
					loading={busy}
					onClose={() => setEditing(null)}
					onSave={save}
				/>
			)}

			{peopleOf && (
				<DevicePeopleModal
					device={peopleOf}
					canManage={canManage}
					onClose={() => {
						setPeopleOf(null);
						onChanged();
					}}
				/>
			)}

			{linking && (
				<PinLinkModal
					device={linking}
					onClose={() => setLinking(null)}
				/>
			)}

			{pulling && (
				<Modal
					open
					onClose={() => setPulling(null)}
					icon={<DownloadSvg />}
					title='Kéo lại lượt chấm'
					subtitle={deviceLabel(pulling)}
					className={`${base.modal} ${base.modalSm}`}
					bodyClassName={base.modalBody}
					footer={
						<ModalActions
							onCancel={() => setPulling(null)}
							loading={busy}
							confirmLabel='Gửi lệnh'
							onConfirm={async () => {
								const target = pulling;
								setBusy(true);
								try {
									await attendanceDeviceApi.pullAttlog(target.id, range.from, range.to);
									setPulling(null);
									onChanged();
									// Máy gửi lại qua kết nối riêng, không trả kết quả về đây ⇒ dẫn sang bảng công
									// (tự cập nhật khi lượt chấm về) và tab Lệnh đồng bộ (đếm lượt đã nhận)
									showToast('success', 'Đã gửi lệnh — máy sẽ gửi lại lượt chấm trong ít phút', {
										label: 'Xem bảng công',
										onClick: () => navigate(timesheetHref(range.from, range.to, target.id)),
									});
								} catch (e) {
									showToast('error', errorMessage(e, 'Không gửi được lệnh'));
								} finally {
									setBusy(false);
								}
							}}
						/>
					}
				>
					<p className={styles.modalNote}>
						Lượt đã nhận sẽ tự bỏ qua, không bị trùng.
						<HelpTip>
							Dùng khi máy mất kết nối lâu hoặc nghi thiếu lượt chấm. Lượt máy gửi về hiện ở trang Bảng công (xuất
							Excel được); số lượt đã nhận xem ở tab Lệnh đồng bộ.
						</HelpTip>
					</p>
					<div className={styles.formRow}>
						<FormField label='Từ ngày'>
							<DatePicker
								value={range.from}
								max={range.to}
								onChange={(v) => setRange((r) => ({ ...r, from: v }))}
							/>
						</FormField>
						<FormField label='Đến ngày'>
							<DatePicker
								value={range.to}
								min={range.from}
								max={today}
								onChange={(v) => setRange((r) => ({ ...r, to: v }))}
							/>
						</FormField>
					</div>
				</Modal>
			)}

			{deleting && (
				<ConfirmDeleteModal
					title='Xóa máy chấm công'
					subtitle={deviceLabel(deleting)}
					onClose={() => setDeleting(null)}
					loading={busy}
					onConfirm={async () => {
						const ok = await run(
							() => attendanceDeviceApi.remove(deleting.id),
							'Đã xóa máy chấm công',
							'Xóa thất bại',
						);
						if (ok) setDeleting(null);
					}}
				>
					Xóa <strong>{deviceLabel(deleting)}</strong> sẽ xóa luôn lượt chấm thô và lịch sử lệnh của máy;
					công đã ghi vẫn giữ nguyên. Nếu máy còn kết nối, nó sẽ hiện lại ở trạng thái{' '}
					<strong>Chờ duyệt</strong>. Chỉ tạm ngừng thì dùng <strong>Tắt</strong>.
				</ConfirmDeleteModal>
			)}
		</>
	);
}
