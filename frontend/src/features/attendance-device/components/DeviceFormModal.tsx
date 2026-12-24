import { HelpTip, Modal, ModalActions, ToggleField } from '@/shared/components';
import { FormField } from '@/shared/components/Input/FormField';
import base from '@/shared/components/Table/CrudPage.module.css';
import { useState } from 'react';
import type { AttendanceDevice, DeviceFormData } from '../types/attendanceDevice.type';
import { DEVICE_PURPOSE, PURPOSE_ORDER } from '../utils/labels';
import styles from '../pages/AttendanceDevices.module.css';

/** Sửa tên / vị trí / mục đích máy; với máy chờ duyệt thì lưu = duyệt luôn. */
export function DeviceFormModal({
	device,
	approving,
	loading,
	onClose,
	onSave,
}: {
	device: AttendanceDevice;
	approving: boolean;
	loading: boolean;
	onClose: () => void;
	onSave: (d: DeviceFormData) => void;
}) {
	const initial: DeviceFormData = {
		name: device.name ?? '',
		location: device.location ?? '',
		purpose: device.purpose ?? 'training',
		name_ascii: device.name_ascii,
		allow_internet: device.allow_internet,
	};
	const [form, setForm] = useState<DeviceFormData>(initial);
	const dirty = JSON.stringify(form) !== JSON.stringify(initial);

	return (
		<Modal
			open
			dirty={dirty}
			onClose={onClose}
			title={approving ? 'Duyệt máy chấm công' : 'Sửa máy chấm công'}
			subtitle={`Số serial ${device.serial_no}${device.last_ip ? ` · gửi từ ${device.last_ip}` : ''}`}
			className={base.modal}
			bodyClassName={base.modalBody}
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() => onSave(form)}
					loading={loading}
					confirmLabel={approving ? 'Duyệt và bắt đầu nhận dữ liệu' : 'Lưu thay đổi'}
				/>
			}
		>
			{approving && (
				<p className={styles.modalNote}>
					Chỉ duyệt khi số serial trùng với số in trên máy của viện.
					<HelpTip>
						Xem số serial trên máy: Menu → Thông tin hệ thống → Thông tin thiết bị. Sau khi duyệt, server nhận lượt
						chấm của máy; máy chấm công học viên còn được gửi danh sách học viên đang học.
					</HelpTip>
				</p>
			)}
			<FormField label='Tên máy'>
				<input
					className={base.formInput}
					value={form.name}
					onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
					placeholder='VD: Máy giảng đường A'
					maxLength={150}
					autoFocus
				/>
			</FormField>
			<FormField label='Vị trí đặt máy'>
				<input
					className={base.formInput}
					value={form.location}
					onChange={(e) => setForm((f) => ({ ...f, location: e.target.value }))}
					placeholder='VD: Cửa phòng Đào tạo, tầng 2 nhà B'
					maxLength={255}
				/>
			</FormField>
			<fieldset className={styles.purposeGroup}>
				<legend className={styles.purposeLegend}>Dùng máy để chấm công</legend>
				<div className={styles.purposeList}>
					{PURPOSE_ORDER.map((p) => (
						<label key={p} className={styles.purposeCard} data-checked={form.purpose === p || undefined}>
							<input
								type='radio'
								name='device-purpose'
								value={p}
								checked={form.purpose === p}
								onChange={() => setForm((f) => ({ ...f, purpose: p }))}
							/>
							<span className={styles.purposeTitle}>{DEVICE_PURPOSE[p].label}</span>
							<HelpTip>{DEVICE_PURPOSE[p].hint}</HelpTip>
						</label>
					))}
				</div>
			</fieldset>
			<ToggleField
				label='Gửi tên không dấu'
				help='Bật khi màn hình máy hiện tên tiếng Việt bị lỗi font. Đổi xong, tên học viên trên máy được gửi lại.'
				checked={form.name_ascii}
				onChange={(next) => setForm((f) => ({ ...f, name_ascii: next }))}
			/>
			<ToggleField
				label='Cho phép qua Internet'
				help='Chỉ bật khi máy đặt ở mạng không vào được mạng nội bộ của viện. Có hiệu lực sau khoảng 30 giây.'
				checked={form.allow_internet}
				onChange={(next) => setForm((f) => ({ ...f, allow_internet: next }))}
			/>
			{form.allow_internet && (
				<p className={styles.modalNote}>
					<strong>Vân tay chỉ đồng bộ khi máy gọi từ IP công cộng của viện</strong> đã khai trên máy chủ (biến{' '}
					<code>ICLOCK_FP_CIDRS</code>). Chưa khai thì phải đăng ký vân tay ngay trên máy. Ai biết số serial in trên
					máy đều có thể lấy họ tên, mã học viên và gửi lượt chấm giả từ bên ngoài; hệ thống không tự phát hiện máy
					trùng serial.
				</p>
			)}
		</Modal>
	);
}
