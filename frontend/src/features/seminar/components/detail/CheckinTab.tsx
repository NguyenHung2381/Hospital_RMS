import { useMemo } from 'react';
import { ClipboardCheckSvg, QrSvg, UserCheckSvg, UsersSvg } from '@/assets/icons';
import { formatDateTimeVN } from '@/shared/utils/formatDate';
import sem from '../../pages/Seminar.module.css';
import s from './Detail.module.css';
import { Kpi } from './OverviewTab';
import { CheckinAction, RegMatchBadge } from './CheckinAction';
import { PersonList } from './PersonList';
import { selfCreated } from './detailUtils';
import type { TabProps } from './types';

/** Tab "Đăng ký & điểm danh" (hội nghị BV tổ chức): QR đăng ký, quét vé, ai chưa điểm danh. */
export function CheckinTab({ seminar, participants, counts, perms, actions }: TabProps) {
	// Loại hội nghị / Cấu hình hệ thống tắt quét vé ⇒ ẩn nút (thiếu dữ liệu = vẫn hiện, server tự chặn)
	const ticketOn = seminar.checkin_methods?.ticket !== false;
	// Tự đăng ký (QR có vé / cổng tập huấn / tự thêm khi làm bài QR chung) mà chưa điểm danh —
	// chưa đủ điều kiện CME
	const waiting = useMemo(() => participants.filter((p) => selfCreated(p) && !p.checked_in_at), [participants]);
	const recent = useMemo(
		() =>
			participants
				.filter((p) => p.checked_in_at)
				.sort((a, b) => (b.checked_in_at ?? '').localeCompare(a.checked_in_at ?? '')),
		[participants],
	);

	return (
		<div className={s.stack}>
			<div className={s.kpis}>
				<Kpi
					icon={<UsersSvg />}
					label='Người tham gia'
					value={counts.total}
					sub='trong danh sách'
				/>
				<Kpi
					icon={<QrSvg />}
					label='Tự đăng ký qua QR'
					value={counts.registered}
					sub='người có vé tham dự'
				/>
				<Kpi
					icon={<ClipboardCheckSvg />}
					label='Đã điểm danh'
					value={counts.checkedIn}
					of={counts.total}
				/>
				<Kpi
					icon={<UserCheckSvg />}
					label='Chờ điểm danh'
					value={waiting.length}
					sub={counts.notRegistered ? `${counts.notRegistered} người chưa đăng ký (làm bài QR)` : undefined}
				/>
			</div>

			{perms.canUpdate && (
				<section className={s.card}>
					<div className={s.cardHead}>
						<div>
							<div className={s.cardTitle}>Công cụ tổ chức</div>
							<div className={s.cardSub}>
								{ticketOn
									? 'Người tham dự quét mã QR để tự đăng ký và nhận vé; tại hội trường ban tổ chức quét vé để điểm danh.'
									: 'Người tham dự quét mã QR để tự đăng ký và nhận vé. Loại hội nghị này không điểm danh bằng quét vé (Cấu hình hệ thống → Điểm danh).'}
								{seminar.checkin_methods?.device &&
									' Người đã có trong danh sách cũng điểm danh được bằng vân tay ở máy chấm công dành cho hội nghị (mã trên máy = mã nhân viên).'}
							</div>
						</div>
						<div className={s.cardActions}>
							<button
								type='button'
								className={sem.btnGhost}
								onClick={actions.openRegQr}
							>
								<QrSvg /> Mã QR đăng ký
							</button>
							{ticketOn && (
								<button
									type='button'
									className={sem.btnPrimary}
									onClick={actions.scanTickets}
								>
									<ClipboardCheckSvg /> Quét vé điểm danh
								</button>
							)}
						</div>
					</div>
				</section>
			)}

			<section className={s.card}>
				<div className={s.cardTitle}>Chờ điểm danh ({waiting.length})</div>
				<div className={s.cardSub}>
					Người tự đăng ký (và người làm bài qua QR chung mà chưa có trong danh sách đăng ký) phải được điểm danh
					mới đủ điều kiện cấp CME.
					{perms.canUpdate && ' Bấm "Điểm danh" khi người đó có mặt mà không quét được vé.'}
				</div>
				<PersonList
					items={waiting}
					onOpen={actions.openParticipant}
					limit={30}
					empty='Không có ai đang chờ điểm danh.'
					right={(p) => (
						<span className={s.statusGroup}>
							{p.joined_via_test && <RegMatchBadge p={p} />}
							<CheckinAction
								p={p}
								actions={actions}
								canUpdate={perms.canUpdate}
							/>
						</span>
					)}
				/>
			</section>

			<section className={s.card}>
				<div className={s.cardTitle}>Điểm danh gần đây</div>
				<PersonList
					items={recent}
					onOpen={actions.openParticipant}
					limit={15}
					empty='Chưa có ai điểm danh.'
					right={(p) => <span className={sem.muted}>{formatDateTimeVN(p.checked_in_at!)}</span>}
				/>
			</section>
		</div>
	);
}
