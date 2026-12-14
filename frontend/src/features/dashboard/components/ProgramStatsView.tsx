import { useEffect, useState } from 'react';
import { BookOpenSvg, ClockSvg, FileTextSvg, LayersSvg } from '@/assets/icons';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { getProgramStats } from '../api/trainingDashboardApi';
import type { DossierStatus, ProgramStatRow, ProgramStats } from '../types/programStats.type';
import { CHART_COLORS } from '../utils/dashboardHelpers';
import { AttentionStrip, KpiBand, Panel, RankTable, ShareDonut, ShortList } from './DashKit';
import { dk, fmt, panelState } from './dashKitHelpers';

// Trạng thái hồ sơ chương trình theo TT 32 — cùng nhãn với tab "Hồ sơ TT 32" của chương trình
const DOSSIER: Record<DossierStatus, { label: string; color: string }> = {
	draft: { label: 'Đang xây dựng', color: '#7A8996' },
	appraising: { label: 'Đang thẩm định', color: '#B45309' },
	issued: { label: 'Đã ban hành', color: '#0A9B4A' },
	suspended: { label: 'Tạm ngừng', color: '#E24B4A' },
};

const PROGRAMS_TO = '/admin/training-programs';
const NO_DOCS_SHOWN = 8;

type RankRow = ProgramStatRow & { label: string } & Record<string, unknown>;

// Dashboard Đào tạo — "Chương trình & tài liệu": chương trình, bài học, số tiết, tài liệu và lượt tải.
export function ProgramStatsView() {
	const [stats, setStats] = useState<ProgramStats | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState(false);
	const [refreshKey, setRefreshKey] = useState(0);
	useRealtimeUpdate(['training_program', 'program_lesson', 'program_document', 'course_document'], () =>
		setRefreshKey((k) => k + 1),
	);

	useEffect(() => {
		let alive = true;
		getProgramStats()
			.then((s) => {
				if (!alive) return;
				setStats(s);
				setError(false);
			})
			.catch(() => alive && setError(true))
			.finally(() => alive && setLoading(false));
		return () => {
			alive = false;
		};
	}, [refreshKey]);

	const kpi = stats?.kpi;
	const programs = stats?.programs ?? [];
	const typeShare = (stats?.by_type ?? []).map((t, i) => ({
		key: t.id ?? '_none',
		name: t.name,
		value: t.programs,
		color: CHART_COLORS[i % CHART_COLORS.length],
	}));
	const statusShare = (stats?.by_status ?? []).map((s) => ({
		key: s.status,
		name: DOSSIER[s.status]?.label ?? s.status,
		value: s.cnt,
		color: DOSSIER[s.status]?.color ?? '#7A8996',
	}));
	// Chương trình chưa có tài liệu: chương trình nhiều học viên nhất lên đầu (cần bổ sung trước)
	const noDocs = programs
		.filter((p) => !p.documents)
		.sort((a, b) => b.trainees - a.trainees || b.courses - a.courses || a.name.localeCompare(b.name, 'vi'));
	const rankRows: RankRow[] = programs.map((p) => ({
		...p,
		label: `${p.code ? `${p.code} · ` : ''}${p.name}${p.version ? ` (${p.version})` : ''}`,
	}));
	const programLabel = (p: ProgramStatRow) => (p.code ? `${p.code} · ${p.name}` : p.name);

	return (
		<>
			<AttentionStrip
				loading={loading}
				error={error}
				onRetry={() => {
					setLoading(true);
					setRefreshKey((k) => k + 1);
				}}
				items={[
					{
						kind: 'warn',
						count: kpi?.programs_without_docs ?? 0,
						label: 'chương trình chưa có tài liệu',
						to: PROGRAMS_TO,
					},
					{
						kind: 'warn',
						count: kpi?.programs_without_lessons ?? 0,
						label: 'chương trình chưa gắn bài học',
						to: PROGRAMS_TO,
					},
					{
						kind: 'info',
						count: kpi?.lessons_unlinked ?? 0,
						label: 'bài học chưa thuộc chương trình nào',
						to: '/admin/lessons',
						icon: BookOpenSvg,
					},
				]}
			/>

			<KpiBand
				loading={loading}
				items={[
					{
						icon: LayersSvg,
						label: 'Chương trình đào tạo',
						value: fmt(kpi?.programs),
						context: `${fmt(kpi?.programs_in_use)} đã mở khóa · ${fmt(kpi?.programs_open)} có khóa chưa kết thúc`,
						to: PROGRAMS_TO,
					},
					{
						icon: BookOpenSvg,
						label: 'Bài học',
						value: fmt(kpi?.lessons),
						context: `${fmt(kpi?.lessons_active)} đang dùng`,
						to: '/admin/lessons',
					},
					{
						icon: ClockSvg,
						label: 'Tổng số tiết',
						value: fmt((kpi?.theory_hours ?? 0) + (kpi?.practice_hours ?? 0)),
						context: `Lý thuyết ${fmt(kpi?.theory_hours)} · thực hành ${fmt(kpi?.practice_hours)}`,
					},
					{
						icon: FileTextSvg,
						label: 'Tài liệu',
						value: fmt(kpi?.documents),
						context: `${fmt(kpi?.downloads)} lượt tải · ${fmt(kpi?.program_documents)} của chương trình, ${fmt(kpi?.course_documents)} của khóa`,
					},
				]}
			/>

			<div className={dk.grid2}>
				<Panel
					title='Chương trình theo loại hình'
					subtitle='Số chương trình đào tạo của từng loại hình'
					action={{ label: 'Chương trình', to: PROGRAMS_TO }}
				>
					{panelState(loading, error, typeShare.length === 0, 'Chưa có chương trình đào tạo', 200) ?? (
						<ShareDonut
							data={typeShare}
							unit='chương trình'
						/>
					)}
				</Panel>
				<Panel
					title='Hồ sơ chương trình (TT 32)'
					subtitle='Xây dựng, thẩm định, ban hành theo Thông tư 32/2023/TT-BYT'
				>
					{panelState(loading, error, statusShare.length === 0, 'Chưa có chương trình đào tạo', 200) ?? (
						<ShareDonut
							data={statusShare}
							unit='chương trình'
						/>
					)}
				</Panel>
			</div>

			<div className={dk.grid2}>
				<Panel
					title='Tài liệu được tải nhiều nhất'
					subtitle='Tài liệu của chương trình và tài liệu riêng của khóa'
				>
					{panelState(
						loading,
						error,
						(stats?.top_documents.length ?? 0) === 0,
						'Chưa có tài liệu nào được tải',
						200,
					) ?? (
						<ShortList
							items={(stats?.top_documents ?? []).map((d) => ({
								id: `${d.kind}-${d.id}`,
								title: d.title,
								meta: `${d.kind === 'course' ? 'Khóa học' : 'Chương trình'}: ${d.owner_name}`,
								side: `${fmt(d.downloads)} lượt`,
								to: d.kind === 'course' ? `/admin/courses/${d.owner_id}` : PROGRAMS_TO,
							}))}
						/>
					)}
				</Panel>
				<Panel
					title='Chương trình chưa có tài liệu'
					subtitle='Chương trình nhiều học viên nhất lên đầu'
					action={{ label: 'Chương trình', to: PROGRAMS_TO }}
				>
					{panelState(loading, error, noDocs.length === 0, 'Chương trình nào cũng đã có tài liệu', 200) ?? (
						<>
							<ShortList
								items={noDocs.slice(0, NO_DOCS_SHOWN).map((p) => ({
									id: p.id,
									title: programLabel(p),
									meta: [p.training_type_name, `${fmt(p.lessons)} bài học`].filter(Boolean).join(' · '),
									side: `${fmt(p.trainees)} học viên`,
									sideSub: `${fmt(p.courses)} khóa`,
								}))}
							/>
							{noDocs.length > NO_DOCS_SHOWN && (
								<p className={dk.listMore}>
									Đang hiện {NO_DOCS_SHOWN}/{fmt(noDocs.length)} chương trình chưa có tài liệu
								</p>
							)}
						</>
					)}
				</Panel>
			</div>

			<Panel
				title='Từng chương trình đào tạo'
				subtitle='Bấm tiêu đề cột để xếp hạng lại. Số tiết lấy theo chương trình, chưa khai thì cộng từ bài học.'
				action={{ label: 'Chương trình', to: PROGRAMS_TO }}
			>
				{panelState(loading, error, rankRows.length === 0, 'Chưa có chương trình đào tạo', 240) ?? (
					<RankTable<RankRow>
						rows={rankRows}
						nameKey='label'
						nameLabel='Chương trình'
						defaultSort='trainees'
						limit={10}
						itemLabel='chương trình'
						caption='Thống kê từng chương trình đào tạo'
						columns={[
							{ key: 'courses', label: 'Khóa' },
							{ key: 'trainees', label: 'Học viên' },
							{ key: 'lessons', label: 'Bài học' },
							{ key: 'theory_hours', label: 'Tiết LT' },
							{ key: 'practice_hours', label: 'Tiết TH' },
							{ key: 'documents', label: 'Tài liệu' },
							{ key: 'downloads', label: 'Lượt tải' },
						]}
					/>
				)}
			</Panel>
		</>
	);
}
