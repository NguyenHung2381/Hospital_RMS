import type { ReactNode } from 'react';
import { BadgeSvg, ChevRSvg, ClipboardCheckSvg, FileTextSvg, PlusSvg, UsersSvg } from '@/assets/icons';
import sem from '../../pages/Seminar.module.css';
import s from './Detail.module.css';
import { activeTests, todoGroups, unitOf } from './detailUtils';
import type { TabProps } from './types';

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

/** Số khoa / đơn vị hiện ở tab Tổng quan */
const MAX_UNITS = 10;

/** Tab "Tổng quan": tiến độ, việc cần làm (bấm để mở đúng nhóm người), thông tin chung, số người theo khoa. */
export function OverviewTab({ seminar: sm, participants, counts, perms, actions, ht }: TabProps) {
	const hosted = sm.scope === 'hosted';
	const hasTest = activeTests(sm).length > 0;

	// Thông tin phụ — chỉ hiện ô có dữ liệu
	const details = [
		...(ht
			? [
					['Chủ đề', sm.topic_name],
					['Khoa/phòng tổ chức', sm.organizer_department_name],
					['Số tiết', sm.lesson_hours != null ? `${sm.lesson_hours} tiết` : null],
					['Khoa bắt buộc tham dự', sm.required_departments?.map((x) => x.name).join(', ')],
				]
			: []),
		['Chủ tọa', sm.host_chair],
		['Báo cáo viên', sm.speakers],
		['Người điều phối', sm.coordinator],
		['Đơn vị phối hợp', sm.co_organizers],
		['Công văn cấp phép', sm.permit_doc_no],
	].filter(([, v]) => !!v) as [string, string][];

	const manual = [
		sm.manual_participant_count,
		sm.manual_internal_count,
		sm.manual_external_count,
		sm.manual_foreign_count,
		sm.manual_cme_count,
	].some((v) => v != null);

	const internal = participants.filter((p) => p.source === 'internal').length;
	const foreign = participants.filter((p) => p.is_foreign).length;
	const todos = todoGroups(participants, sm).filter(
		// Hội nghị không có bài kiểm tra (trực tuyến hay giấy) thì không nhắc
		(t) => t.items.length && (t.key !== 'test' || hasTest || participants.some((p) => p.test_done_at)),
	);

	const unitCount = new Map<string, number>();
	for (const p of participants) {
		const u = unitOf(p) || 'Chưa ghi khoa/đơn vị';
		unitCount.set(u, (unitCount.get(u) ?? 0) + 1);
	}
	const units = [...unitCount].sort(([a, x], [b, y]) => y - x || a.localeCompare(b, 'vi'));
	const topUnits = units.slice(0, MAX_UNITS);

	return (
		<div className={s.stack}>
			<div className={s.kpis}>
				<Kpi
					icon={<UsersSvg />}
					label='Người tham gia'
					value={counts.total}
					sub={[
						`${internal} nội viện`,
						`${counts.total - internal} ngoại viện`,
						foreign > 0 && `${foreign} nước ngoài`,
					]
						.filter(Boolean)
						.join(' · ')}
					onClick={() => actions.goTab('participants')}
				/>
				{hosted && (
					<Kpi
						icon={<ClipboardCheckSvg />}
						label='Đã điểm danh'
						value={counts.checkedIn}
						of={counts.total}
						sub={counts.registered ? `${counts.registered} người tự đăng ký qua QR` : undefined}
						onClick={() => actions.goTab('checkin')}
					/>
				)}
				{hosted && hasTest && (
					<Kpi
						icon={<FileTextSvg />}
						label='Nộp đủ bài kiểm tra'
						value={counts.submitted}
						of={counts.total}
						onClick={() => actions.goTab('test')}
					/>
				)}
				{sm.grants_cme && (
					<Kpi
						icon={<BadgeSvg />}
						label='Đã cấp số CME'
						value={counts.cmeIssued}
						of={counts.total}
						sub={`${counts.cmeSigned} người đã ký nhận`}
						onClick={() => actions.goTab('cme')}
					/>
				)}
			</div>

			<div className={s.overviewCols}>
				<div className={s.stack}>
					<section className={s.card}>
						<div className={s.cardTitle}>Việc cần làm</div>
						{todos.length > 0 ? (
							<ul className={s.miniList}>
								{todos.map((t) => (
									<li key={t.key}>
										<button
											type='button'
											className={s.todoRow}
											onClick={() => actions.goTab('participants', t.key)}
										>
											<span>{t.label}</span>
											<b>{t.items.length} người</b>
											<ChevRSvg aria-hidden='true' />
										</button>
									</li>
								))}
							</ul>
						) : participants.length ? (
							<span className={sem.muted}>Không còn việc nào đang chờ.</span>
						) : (
							<div className={s.cardHead}>
								<span className={sem.muted}>Chưa có người nào trong danh sách.</span>
								{perms.canUpdate && (
									<button
										type='button'
										className={sem.btnPrimary}
										onClick={actions.addParticipant}
									>
										<PlusSvg /> Thêm người
									</button>
								)}
							</div>
						)}
					</section>

					<section className={s.card}>
						<div className={s.cardTitle}>Thông tin chung</div>
						{details.length > 0 ? (
							<dl className={sem.detailGrid}>
								{details.map(([label, value]) => (
									<div key={label}>
										<dt>{label}</dt>
										<dd>{value}</dd>
									</div>
								))}
							</dl>
						) : (
							<span className={sem.muted}>Chưa có thông tin chủ tọa, báo cáo viên, đơn vị phối hợp…</span>
						)}
						{sm.notes && <p className={sem.overviewNote}>{sm.notes}</p>}
						{manual && (
							<>
								<div className={sem.statStrip}>
									<Stat
										label='Người tham dự'
										value={sm.manual_participant_count ?? sm.participant_count ?? 0}
										manual={sm.manual_participant_count != null}
									/>
									<Stat
										label='Nội viện'
										value={sm.manual_internal_count ?? sm.internal_count ?? 0}
										manual={sm.manual_internal_count != null}
									/>
									<Stat
										label='Ngoại viện'
										value={sm.manual_external_count ?? sm.external_count ?? 0}
										manual={sm.manual_external_count != null}
									/>
									<Stat
										label='Nước ngoài'
										value={sm.manual_foreign_count ?? sm.foreign_count ?? 0}
										manual={sm.manual_foreign_count != null}
									/>
									{sm.grants_cme && (
										<Stat
											label='Đã cấp CME'
											value={sm.manual_cme_count ?? sm.cme_issued_count ?? 0}
											manual={sm.manual_cme_count != null}
										/>
									)}
								</div>
								<p className={sem.hint}>
									* Số liệu nhập tay — danh sách người tham gia chỉ là chi tiết bổ sung.
								</p>
							</>
						)}
					</section>
				</div>

				{units.length > 0 && (
					<section className={s.card}>
						<div className={s.cardTitle}>Theo khoa, đơn vị ({units.length})</div>
						<ul className={s.unitBars}>
							{topUnits.map(([u, n]) => (
								<li key={u}>
									<span>{u}</span>
									<b>{n}</b>
									<span
										className={s.bar}
										aria-hidden
									>
										<span style={{ width: `${pct(n, topUnits[0][1])}%` }} />
									</span>
								</li>
							))}
						</ul>
						{units.length > MAX_UNITS && (
							<div className={s.miniMore}>và {units.length - MAX_UNITS} khoa, đơn vị khác</div>
						)}
					</section>
				)}
			</div>
		</div>
	);
}

function Stat({ label, value, manual }: { label: string; value: ReactNode; manual?: boolean }) {
	return (
		<div className={sem.statItem}>
			<span className={sem.statNum}>
				{value}
				{manual && <sup title='Số liệu nhập tay'>*</sup>}
			</span>
			<span className={sem.statText}>{label}</span>
		</div>
	);
}

/** Ô số liệu; có `of` thì hiện thêm thanh tiến độ value/of. */
export function Kpi({
	icon,
	label,
	value,
	of,
	sub,
	onClick,
}: {
	icon?: ReactNode;
	label: string;
	value: ReactNode;
	of?: number;
	sub?: ReactNode;
	onClick?: () => void;
}) {
	const body = (
		<>
			<span className={s.kpiLabel}>
				{icon}
				{label}
			</span>
			<span className={s.kpiValue}>
				{value}
				{of != null && <small> / {of}</small>}
			</span>
			{of != null && typeof value === 'number' && (
				<span
					className={s.bar}
					aria-hidden
				>
					<span style={{ width: `${pct(value, of)}%` }} />
				</span>
			)}
			{sub && <span className={s.kpiSub}>{sub}</span>}
		</>
	);
	return onClick ? (
		<button
			type='button'
			className={s.kpi}
			onClick={onClick}
		>
			{body}
		</button>
	) : (
		<div className={s.kpi}>{body}</div>
	);
}
