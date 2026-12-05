import { useEffect, useState } from 'react';
import PublicLayout from '../../../layouts/PublicLayout';
import { formatDateOr } from '../../../shared/utils/formatDate';
import {
	getPublicCmePlans,
	getPublicCmePrograms,
	type PublicCmePlan,
	type PublicCmeProgram,
} from '../api/publicApi';
import { usePublicFeaturesState } from '../hooks/usePublicFeatures';
import styles from './PublicPortal.module.css';
import c from './CmePublicInfo.module.css';

/**
 * Trang công khai theo Thông tư 32/2023/TT-BYT Điều 4 khoản 1: chương trình và tài liệu đã
 * ban hành (điểm d), kế hoạch tổ chức các lớp đào tạo, bồi dưỡng ngắn hạn (điểm b, h).
 */

type Tab = 'programs' | 'plans';

const MODE_LABEL: Record<string, string> = {
	in_person: 'Trực tiếp',
	blended: 'Trực tiếp kết hợp trực tuyến',
};

const hoursText = (lt: number | null, th: number | null) => {
	const parts = [lt ? `${lt} tiết lý thuyết` : '', th ? `${th} tiết thực hành` : ''].filter(Boolean);
	return parts.join(', ');
};

const range = (a: string | null, b: string | null) =>
	a ? (b && b !== a ? `${formatDateOr(a)} – ${formatDateOr(b)}` : formatDateOr(a)) : 'Chưa xếp lịch';

function Row({ label, value }: { label: string; value: React.ReactNode }) {
	if (value == null || value === '') return null;
	return (
		<div className={c.row}>
			<dt>{label}</dt>
			<dd>{value}</dd>
		</div>
	);
}

function ProgramItem({ p }: { p: PublicCmeProgram }) {
	return (
		<article className={c.item}>
			<h2 className={c.itemTitle}>{p.name}</h2>
			<div className={styles.libraryMeta}>
				{p.code && <span>Mã {p.code}</span>}
				{p.version && <span>Phiên bản {p.version}</span>}
				{p.field_name && <span>{p.field_name}</span>}
				{p.issue_decision_no && (
					<span>
						{p.source_type === 'external' ? 'Áp dụng theo' : 'Ban hành theo'} quyết định số{' '}
						{p.decision_file_url ? (
							<a
								href={p.decision_file_url}
								target='_blank'
								rel='noreferrer'
							>
								{p.issue_decision_no}
							</a>
						) : (
							p.issue_decision_no
						)}
						{p.issue_decision_date ? ` ngày ${formatDateOr(p.issue_decision_date)}` : ''}
					</span>
				)}
			</div>
			<dl className={c.rows}>
				<Row
					label='Đối tượng'
					value={p.target_audience}
				/>
				<Row
					label='Mục tiêu'
					value={p.objectives}
				/>
				<Row
					label='Thời lượng'
					value={hoursText(p.theory_hours, p.practice_hours)}
				/>
				<Row
					label='Số giờ tín chỉ'
					value={p.credit_hours}
				/>
				<Row
					label='Yêu cầu giảng viên'
					value={p.lecturer_requirements}
				/>
				<Row
					label='Đánh giá'
					value={p.assessment_method}
				/>
				<Row
					label='Điều kiện hoàn thành'
					value={p.completion_criteria}
				/>
				<Row
					label='Nguồn chương trình'
					value={p.source_type === 'external' ? p.source_org : null}
				/>
				<Row
					label='Tài liệu'
					value={
						p.documents.length ? (
							<ul className={c.docs}>
								{p.documents.map((d) => {
									const href = d.file_url ?? d.external_url;
									return (
										<li key={d.id}>
											{href ? (
												<a
													href={href}
													target='_blank'
													rel='noreferrer'
												>
													{d.title}
												</a>
											) : (
												d.title
											)}
										</li>
									);
								})}
							</ul>
						) : null
					}
				/>
			</dl>
		</article>
	);
}

function PlanItem({ p }: { p: PublicCmePlan }) {
	return (
		<article className={c.item}>
			<h2 className={c.itemTitle}>{p.name}</h2>
			<div className={styles.libraryMeta}>
				<span>{range(p.start_date, p.end_date)}</span>
				{p.delivery_mode && <span>{MODE_LABEL[p.delivery_mode]}</span>}
				{p.plan_published_at && <span>Công khai ngày {formatDateOr(p.plan_published_at)}</span>}
			</div>
			{p.objectives && <p className={c.desc}>{p.objectives}</p>}
			{p.classes.length > 0 && (
				<div className={c.tableScroll}>
					<table className={c.table}>
						<thead>
							<tr>
								<th>Lớp</th>
								<th>Thời gian</th>
								<th>Địa điểm</th>
								<th>Giảng viên</th>
								<th>Thời lượng</th>
							</tr>
						</thead>
						<tbody>
							{p.classes.map((k) => (
								<tr key={`${k.program_name}-${k.class_no}`}>
									<td>
										{k.program_name}
										{k.class_no > 1 ? ` (lớp ${k.class_no})` : ''}
									</td>
									<td>{range(k.start_date, k.end_date)}</td>
									<td>{k.location || '—'}</td>
									<td>
										{k.lecturer_name
											? `${k.lecturer_degree ? `${k.lecturer_degree} ` : ''}${k.lecturer_name}`
											: '—'}
									</td>
									<td>{hoursText(k.theory_hours, k.practice_hours) || '—'}</td>
								</tr>
							))}
						</tbody>
					</table>
				</div>
			)}
		</article>
	);
}

export default function CmePublicInfo() {
	const [pickedTab, setTab] = useState<Tab>('plans');
	const [programs, setPrograms] = useState<PublicCmeProgram[] | null>(null);
	const [plans, setPlans] = useState<PublicCmePlan[] | null>(null);
	const [error, setError] = useState('');
	// Hồ sơ chương trình TT 32 tắt (mặc định) ⇒ không chương trình nào "đã ban hành": bỏ tab đó
	const [features, featuresReady] = usePublicFeaturesState();
	const dossierOn = features.program_dossier;
	const tab: Tab = dossierOn ? pickedTab : 'plans';

	useEffect(() => {
		if (!featuresReady) return;
		let alive = true;
		Promise.all([dossierOn ? getPublicCmePrograms() : Promise.resolve([]), getPublicCmePlans()])
			.then(([a, b]) => {
				if (!alive) return;
				setPrograms(a);
				setPlans(b);
			})
			.catch((err) => alive && setError(err instanceof Error ? err.message : 'Không tải được thông tin'));
		return () => {
			alive = false;
		};
	}, [featuresReady, dossierOn]);

	const list = tab === 'programs' ? programs : plans;
	const tabs = [
		['plans', 'Kế hoạch lớp', plans?.length],
		...(dossierOn ? [['programs', 'Chương trình đã ban hành', programs?.length] as const] : []),
	] as const;

	return (
		<PublicLayout
			title='Chương trình và kế hoạch đào tạo'
			subtitle={
				dossierOn
					? 'Chương trình, tài liệu đã ban hành và kế hoạch các lớp đào tạo, bồi dưỡng ngắn hạn cập nhật kiến thức y khoa liên tục.'
					: 'Kế hoạch các lớp đào tạo, bồi dưỡng ngắn hạn cập nhật kiến thức y khoa liên tục.'
			}
		>
			<div
				className={c.tabs}
				role='tablist'
			>
				{tabs.map(([key, label, n]) => (
					<button
						key={key}
						type='button'
						role='tab'
						aria-selected={tab === key}
						className={`${c.tab} ${tab === key ? c.tabActive : ''}`}
						onClick={() => setTab(key)}
					>
						{label}
						{n != null && <span className={c.count}>{n}</span>}
					</button>
				))}
			</div>

			{error && <div className={styles.emptyNotice}>{error}</div>}
			{!error && !list && <div className={styles.emptyNotice}>Đang tải...</div>}
			{list && list.length === 0 && (
				<div className={styles.emptyNotice}>
					{tab === 'programs' ? 'Chưa có chương trình nào được công khai.' : 'Chưa có kế hoạch lớp nào được công khai.'}
				</div>
			)}
			{tab === 'programs' &&
				programs?.map((p) => (
					<ProgramItem
						key={p.id}
						p={p}
					/>
				))}
			{tab === 'plans' &&
				plans?.map((p) => (
					<PlanItem
						key={p.id}
						p={p}
					/>
				))}
		</PublicLayout>
	);
}
