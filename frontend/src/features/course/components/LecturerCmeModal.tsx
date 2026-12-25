import { useState } from 'react';
import { CheckSvg, InfoSvg } from '@/assets/icons';
import { Badge, HelpTip, Modal, ModalActions } from '@/shared/components';
import m from '@/shared/components/Modal/Modal.module.css';
import tbl from '@/shared/components/Table/Table.module.css';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';
import { usePermission } from '@/shared/hooks/usePermission';
import { showToast } from '@/shared/utils/feedback';
import { approveLecturerCme, type LecturerCmePlan, type LecturerCmeRow } from '../api/courseApi';
import styles from '../pages/Courses.module.css';
import lc from './LecturerCmeModal.module.css';

const fmt = (n: number) => n.toLocaleString('vi-VN');

function Status({ r }: { r: LecturerCmeRow }) {
	if (r.status === 'new') return <Badge tone='amber'>Chưa duyệt</Badge>;
	if (r.status === 'changed')
		return (
			<>
				<Badge tone='amber'>{r.hours ? 'Cần duyệt lại' : 'Không còn trong lịch'}</Badge>
				<div className={tbl.cellSub}>
					{r.hours
						? `Lúc duyệt là ${fmt(r.approved_hours ?? 0)} tiết`
						: `Duyệt để bỏ ${fmt(r.approved_credits ?? 0)} tín chỉ đã cộng`}
				</div>
			</>
		);
	return (
		<>
			<Badge tone='green'>Đã duyệt</Badge>
			{r.approved_by_name && <div className={tbl.cellSub}>{r.approved_by_name}</div>}
		</>
	);
}

// Duyệt số CME dự kiến của giảng viên chính theo lịch của khóa. Hiện sau khi thêm lịch học và mở được
// từ thanh công cụ. Duyệt là cộng CME ngay; khóa điểm đối chiếu lại với số tiết thực dạy.
export function LecturerCmeModal({
	courseId,
	courseName,
	plan,
	onClose,
}: {
	courseId: string;
	courseName?: string;
	plan: LecturerCmePlan;
	onClose: () => void;
}) {
	const me = usePermission().user;
	const { rows, no_account } = plan;
	const isSelf = (r: LecturerCmeRow) => r.user_id === me?.id;
	const [picked, setPicked] = useState(
		() => new Set(rows.filter((r) => r.status !== 'approved' && !isSelf(r)).map((r) => r.user_id)),
	);
	const [credits, setCredits] = useState<Record<string, string>>(() =>
		Object.fromEntries(
			rows.map((r) => [r.user_id, String(r.status === 'approved' ? r.approved_credits : r.credits)]),
		),
	);
	const [error, setError] = useState('');
	const { loading, run } = useAsyncAction();

	const valid = (r: LecturerCmeRow) =>
		r.hours === 0 || (Number(credits[r.user_id]) > 0 && Number(credits[r.user_id]) < 10000);
	const chosen = rows.filter((r) => picked.has(r.user_id));
	const toggle = (id: string) =>
		setPicked((s) => {
			const next = new Set(s);
			if (!next.delete(id)) next.add(id);
			return next;
		});

	const submit = () => {
		setError('');
		return run(
			async () => {
				await approveLecturerCme(
					courseId,
					chosen.map((r) => ({ user_id: r.user_id, hours: r.hours, credits: Number(credits[r.user_id]) })),
				);
				showToast('success', `Đã duyệt CME cho ${chosen.length} giảng viên`);
				onClose();
			},
			'Duyệt CME thất bại',
			setError,
		);
	};

	return (
		<Modal
			open
			onClose={onClose}
			size='lg'
			icon={<CheckSvg />}
			title='Duyệt CME giảng viên'
			subtitle={courseName}
			bodyClassName={m.stack}
			footer={
				<ModalActions
					onCancel={onClose}
					cancelLabel='Để sau'
					onConfirm={() => void submit()}
					loading={loading}
					disabled={!chosen.length || !chosen.every(valid)}
					confirmLabel={chosen.length ? `Duyệt ${chosen.length} giảng viên` : 'Duyệt'}
				/>
			}
		>
			{error && <div className={m.error}>{error}</div>}
			<div className={styles.noticeBox}>
				<InfoSvg />
				<span>
					Số tiết tính theo lịch hiện tại. Bấm Duyệt là CME được <b>cộng ngay</b> cho giảng viên.
					<HelpTip>
						Đổi lịch sau khi duyệt thì mở lại hộp này để duyệt số mới. Khi khóa điểm, nếu số tiết đã dạy khác lúc
						duyệt, CME của người đó tạm không tính và chờ duyệt lại. Trợ giảng không được tính tiết.
					</HelpTip>
				</span>
			</div>
			{!plan.applies ? (
				<div className={styles.subEmpty}>
					Khóa này không tự cộng CME cho giảng viên (theo loại khóa, khóa đã hủy hoặc Cấu hình hệ thống).
				</div>
			) : !rows.length ? (
				<div className={styles.subEmpty}>Chưa có giảng viên chính nào có số tiết trong lịch của khóa.</div>
			) : (
				<div className={lc.scroll}>
					<table className={styles.table}>
						<thead>
							<tr>
								<th className={lc.pick} />
								<th>Giảng viên</th>
								<th className={lc.num}>Số tiết</th>
								<th className={lc.num}>Tín chỉ CME</th>
								<th>Trạng thái</th>
							</tr>
						</thead>
						<tbody>
							{rows.map((r) => (
								<tr key={r.user_id}>
									<td className={lc.pick}>
										<input
											type='checkbox'
											aria-label={`Chọn duyệt ${r.full_name}`}
											checked={picked.has(r.user_id)}
											disabled={isSelf(r) || loading}
											onChange={() => toggle(r.user_id)}
										/>
									</td>
									<td>
										<span className={tbl.cellTitle}>{r.full_name}</span>
										<div className={tbl.cellSub}>
											{isSelf(r)
												? 'Không tự duyệt cho chính mình'
												: r.staff_number != null && `MNV ${r.staff_number}`}
										</div>
									</td>
									<td className={lc.num}>{fmt(r.hours)}</td>
									<td className={lc.num}>
										<input
											type='number'
											min='0.01'
											step='any'
											className={`${m.formInput} ${lc.credits}`}
											aria-label={`Tín chỉ CME của ${r.full_name}`}
											aria-invalid={(picked.has(r.user_id) && !valid(r)) || undefined}
											value={credits[r.user_id]}
											disabled={isSelf(r) || loading || r.hours === 0}
											onChange={(e) => {
												const v = e.target.value;
												setCredits((c) => ({ ...c, [r.user_id]: v }));
												// Sửa số của ai thì chọn luôn người đó để duyệt
												setPicked((s) => new Set(s).add(r.user_id));
											}}
										/>
									</td>
									<td>
										<Status r={r} />
									</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
			{no_account.length > 0 && (
				<div className={tbl.cellSub}>
					Chưa có tài khoản nên không ghi được CME: {no_account.join(', ')}.
				</div>
			)}
		</Modal>
	);
}
