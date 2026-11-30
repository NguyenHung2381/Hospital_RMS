import { useState } from 'react';
import { UserCheckSvg } from '@/assets/icons';
import { Badge } from '@/shared/components';
import { SEMINAR_CHECKIN_LABEL } from '@/shared/utils/attendanceMethods';
import { formatDateTimeVN } from '@/shared/utils/formatDate';
import type { SeminarParticipant } from '../../types/seminar.type';
import sem from '../../pages/Seminar.module.css';
import s from './Detail.module.css';
import { fullName } from './detailUtils';
import type { DetailActions } from './types';

/**
 * Trạng thái khớp danh sách đăng ký: người hệ thống tự thêm khi làm bài kiểm tra qua QR chung
 * (joined_via_test) là "Chưa đăng ký"; còn lại là người đã có trong danh sách.
 */
export function RegMatchBadge({ p }: { p: SeminarParticipant }) {
	return p.joined_via_test ? (
		<span title='Không khớp ai trong danh sách đăng ký — hệ thống tự thêm khi vào làm bài qua mã QR chung'>
			<Badge tone='amber'>Chưa đăng ký</Badge>
		</span>
	) : (
		<span title='Khớp người đã có trong danh sách đăng ký'>
			<Badge tone='blue'>Khớp đăng ký</Badge>
		</span>
	);
}

/**
 * Điểm danh của 1 người: đã điểm danh → nhãn (điểm danh tay còn huỷ được); chưa → nút
 * "Điểm danh" cho người có quyền sửa hội nghị.
 */
export function CheckinAction({
	p,
	actions,
	canUpdate,
}: {
	p: SeminarParticipant;
	actions: Pick<DetailActions, 'checkIn' | 'undoCheckIn'>;
	canUpdate: boolean;
}) {
	const [busy, setBusy] = useState(false);
	if (p.checked_in_at)
		return (
			<span className={s.statusGroup}>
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
				{canUpdate && p.checkin_method === 'manual' && p.cme_seq == null && (
					<button
						type='button'
						className={s.btnUndo}
						onClick={() => actions.undoCheckIn(p)}
						aria-label={`Huỷ điểm danh ${fullName(p)}`}
						title='Huỷ điểm danh tay'
					>
						Huỷ
					</button>
				)}
			</span>
		);
	if (!canUpdate) return <span className={sem.muted}>Chưa điểm danh</span>;
	return (
		<button
			type='button'
			className={s.btnCheckin}
			disabled={busy}
			aria-label={`Điểm danh ${fullName(p)}`}
			onClick={async () => {
				setBusy(true);
				try {
					await actions.checkIn(p);
				} finally {
					setBusy(false);
				}
			}}
		>
			<UserCheckSvg /> {busy ? 'Đang ghi...' : 'Điểm danh'}
		</button>
	);
}
