import { useState } from 'react';
import { CheckSvg, UserCheckSvg } from '@/assets/icons';
import { Badge } from '@/shared/components';
import { SEMINAR_CHECKIN_LABEL } from '@/shared/utils/attendanceMethods';
import { formatDateTimeVN } from '@/shared/utils/formatDate';
import type { SeminarParticipant } from '../../types/seminar.type';
import sem from '../../pages/Seminar.module.css';
import s from './Detail.module.css';
import { fullName, submittedOnline } from './detailUtils';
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

/**
 * Duyệt khách (tự thêm khi làm bài qua QR chung — joined_via_test): đã duyệt → nhãn (còn bỏ
 * duyệt được khi chưa cấp số CME); chưa → nút "Duyệt" cho người có quyền sửa hội nghị. Khách
 * chưa được duyệt thì chưa đủ điều kiện cấp CME.
 */
export function GuestApproveAction({
	p,
	actions,
	canUpdate,
}: {
	p: SeminarParticipant;
	actions: Pick<DetailActions, 'approveGuest' | 'unapproveGuest'>;
	canUpdate: boolean;
}) {
	const [busy, setBusy] = useState(false);
	if (!p.joined_via_test) return null;
	if (p.guest_approved_at)
		return (
			<span className={s.statusGroup}>
				<span title={`Ban tổ chức duyệt lúc ${formatDateTimeVN(p.guest_approved_at)}`}>
					<Badge
						tone='green'
						dot
					>
						Đã duyệt
					</Badge>
				</span>
				{canUpdate && p.cme_seq == null && (
					<button
						type='button'
						className={s.btnUndo}
						onClick={() => actions.unapproveGuest(p)}
						aria-label={`Bỏ duyệt ${fullName(p)}`}
						title='Bỏ duyệt khách'
					>
						Bỏ duyệt
					</button>
				)}
			</span>
		);
	if (!canUpdate) return <span className={sem.muted}>Chưa duyệt</span>;
	return (
		<button
			type='button'
			className={s.btnCheckin}
			disabled={busy}
			aria-label={`Duyệt ${fullName(p)}`}
			title='Xác nhận người này đúng là người dự hội nghị — chưa duyệt thì chưa được cấp CME'
			onClick={async () => {
				setBusy(true);
				try {
					await actions.approveGuest(p);
				} finally {
					setBusy(false);
				}
			}}
		>
			<CheckSvg /> {busy ? 'Đang ghi...' : 'Duyệt'}
		</button>
	);
}


/**
 * Tích "Đã làm bài kiểm tra" (vd làm bài trên giấy) — như điểm danh tay: đã tích → nhãn + "Huỷ";
 * chưa → nút "Tích làm bài" cho người có quyền sửa hội nghị. Người đã nộp bài trực tuyến tự tính
 * là đã làm bài. Chỉ để theo dõi — điều kiện cấp CME vẫn xét bài nộp trực tuyến.
 */
export function TestDoneAction({
	p,
	actions,
	canUpdate,
}: {
	p: SeminarParticipant;
	actions: Pick<DetailActions, 'markTestDone' | 'unmarkTestDone'>;
	canUpdate: boolean;
}) {
	const [busy, setBusy] = useState(false);
	if (p.test_done_at)
		return (
			<span className={s.inlineGroup}>
				<span title={`Ban tổ chức tích lúc ${formatDateTimeVN(p.test_done_at)}`}>
					<Badge
						tone='green'
						dot
					>
						Đã làm bài
					</Badge>
				</span>
				{canUpdate && (
					<button
						type='button'
						className={s.btnUndo}
						onClick={() => actions.unmarkTestDone(p)}
						aria-label={`Bỏ tích làm bài của ${fullName(p)}`}
						title='Bỏ tích đã làm bài'
					>
						Huỷ
					</button>
				)}
			</span>
		);
	if (submittedOnline(p))
		return (
			<span title='Đã nộp bài kiểm tra trực tuyến'>
				<Badge
					tone='green'
					dot
				>
					Đã nộp bài
				</Badge>
			</span>
		);
	if (!canUpdate) return <span className={sem.muted}>Chưa làm bài</span>;
	return (
		<button
			type='button'
			className={s.btnCheckin}
			disabled={busy}
			aria-label={`Tích đã làm bài kiểm tra cho ${fullName(p)}`}
			title='Đánh dấu người này đã làm bài kiểm tra (vd làm bài trên giấy)'
			onClick={async () => {
				setBusy(true);
				try {
					await actions.markTestDone(p);
				} finally {
					setBusy(false);
				}
			}}
		>
			<CheckSvg /> {busy ? 'Đang ghi...' : 'Tích làm bài'}
		</button>
	);
}
