import { useMemo, useState } from 'react';
import { ClipboardCheckSvg, QrSvg, UserCheckSvg, UsersSvg } from '@/assets/icons';
import { SearchInput } from '@/shared/components/Table/TableToolbar';
import { formatDateTimeVN } from '@/shared/utils/formatDate';
import { removeDiacritics } from '@/shared/utils/helper';
import type { SeminarParticipant } from '../../types/seminar.type';
import sem from '../../pages/Seminar.module.css';
import s from './Detail.module.css';
import { Kpi } from './OverviewTab';
import { CheckinAction, GuestApproveAction } from './CheckinAction';
import { PersonList } from './PersonList';
import { fullName, guestPending, selfCreated, unitOf } from './detailUtils';
import type { DetailActions, TabProps } from './types';

/** Tab "Đăng ký & điểm danh" (hội nghị BV tổ chức): QR đăng ký, quét vé, ai chưa điểm danh. */
export function CheckinTab({ seminar, participants, counts, perms, actions }: TabProps) {
	// Loại hội nghị / Cấu hình hệ thống tắt quét vé ⇒ ẩn nút (thiếu dữ liệu = vẫn hiện, server tự chặn)
	const ticketOn = seminar.checkin_methods?.ticket !== false;
	// Tự đăng ký (QR có vé / cổng tập huấn / tự thêm khi làm bài QR chung) mà chưa điểm danh —
	// chưa đủ điều kiện CME
	const waiting = useMemo(() => participants.filter((p) => selfCreated(p) && !p.checked_in_at), [participants]);
	// Khách tự thêm khi làm bài qua QR chung, chưa được ban tổ chức duyệt — chưa được cấp CME
	const guests = useMemo(() => participants.filter(guestPending), [participants]);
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
					sub={
						counts.notRegistered
							? `${counts.notRegistered} khách chưa đăng ký (làm bài QR)${
									counts.guestPending ? `, ${counts.guestPending} chờ duyệt` : ''
								}`
							: undefined
					}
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

			<PendingCard
				waiting={waiting}
				guests={guests}
				canUpdate={perms.canUpdate}
				actions={actions}
			/>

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

type PendingFilter = 'all' | 'checkin' | 'approve';
const fold = (v: string) => removeDiacritics(v).toLowerCase();

/** Khách: ghi rõ nguồn trước khoa/đơn vị (khách thường chưa có đơn vị) */
const pendingSub = (p: SeminarParticipant) =>
	p.joined_via_test ? ['Khách · làm bài qua QR chung', unitOf(p)].filter(Boolean).join(' · ') : unitOf(p);

/**
 * Người còn thiếu bước trước khi đủ điều kiện cấp CME: tự đăng ký chưa điểm danh, và khách
 * (tự thêm khi làm bài qua QR chung) chưa được duyệt — mỗi dòng hiện đúng các nút còn thiếu.
 */
function PendingCard({
	waiting,
	guests,
	canUpdate,
	actions,
}: {
	waiting: SeminarParticipant[];
	guests: SeminarParticipant[];
	canUpdate: boolean;
	actions: DetailActions;
}) {
	const [filter, setFilter] = useState<PendingFilter>('all');
	const [q, setQ] = useState('');
	// Khách chờ duyệt lên đầu; người vừa chưa điểm danh vừa chưa duyệt chỉ hiện 1 lần
	const all = useMemo(() => {
		const ids = new Set(guests.map((p) => p.id));
		return [...guests, ...waiting.filter((p) => !ids.has(p.id))];
	}, [waiting, guests]);
	const tabs: { key: PendingFilter; label: string; count: number }[] = [
		{ key: 'all', label: 'Tất cả', count: all.length },
		{ key: 'checkin', label: 'Chưa điểm danh', count: waiting.length },
		{ key: 'approve', label: 'Khách chờ duyệt', count: guests.length },
	];
	const items = useMemo(() => {
		const base = filter === 'checkin' ? waiting : filter === 'approve' ? guests : all;
		const needle = fold(q.trim());
		return needle ? base.filter((p) => fold(`${fullName(p)} ${unitOf(p)}`).includes(needle)) : base;
	}, [filter, q, all, waiting, guests]);

	return (
		<section className={s.card}>
			<div className={s.cardHead}>
				<div>
					<div className={s.cardTitle}>Cần xử lý ({all.length})</div>
					<div className={s.cardSub}>
						Người tự đăng ký phải được điểm danh; khách còn phải được duyệt — xong mới đủ điều kiện cấp CME.
					</div>
				</div>
				{all.length > 8 && (
					<SearchInput
						value={q}
						onChange={setQ}
						placeholder='Tìm tên, khoa, đơn vị…'
					/>
				)}
			</div>
			{guests.length > 0 && (
				<div
					className={s.cardSegment}
					role='group'
					aria-label='Lọc việc cần xử lý'
				>
					{tabs.map((t) => (
						<button
							key={t.key}
							type='button'
							aria-pressed={filter === t.key}
							className={filter === t.key ? s.segActive : undefined}
							onClick={() => setFilter(t.key)}
						>
							{t.label}
							<small>{t.count}</small>
						</button>
					))}
				</div>
			)}
			<PersonList
				items={items}
				onOpen={actions.openParticipant}
				sub={pendingSub}
				numbered
				limit={50}
				empty={q.trim() ? 'Không tìm thấy ai.' : 'Không còn ai cần điểm danh hay duyệt.'}
				right={(p) => (
					<span className={s.statusGroup}>
						{guestPending(p) && (
							<GuestApproveAction
								p={p}
								actions={actions}
								canUpdate={canUpdate}
							/>
						)}
						<CheckinAction
							p={p}
							actions={actions}
							canUpdate={canUpdate}
						/>
					</span>
				)}
			/>
		</section>
	);
}
