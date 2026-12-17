import { useMemo, useState } from 'react';
import {
	AlertSvg,
	CheckCircleSvg,
	ClockSvg,
	EditSvg,
	FileTextSvg,
	PlusSvg,
	QrSvg,
	TrashSvg,
} from '@/assets/icons';
import { Badge } from '@/shared/components';
import { SeminarTestQrModal } from '../SeminarTestQrModal';
import type { Seminar, SeminarParticipant, SeminarTest } from '../../types/seminar.type';
import sem from '../../pages/Seminar.module.css';
import s from './Detail.module.css';
import { CheckinAction, RegMatchBadge } from './CheckinAction';
import { Kpi } from './OverviewTab';
import { TestResultCell } from './ParticipantsTab';
import { PersonList } from './PersonList';
import { parseTestQuestions, resultOf, sourceLabel, testPassed, testScore, testWhen } from './detailUtils';
import type { DetailActions, TabProps } from './types';

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Tổng điểm các câu (câu chưa đặt điểm tính 1) và thang hiển thị của 1 đề */
const testPoints = (t: SeminarTest) => {
	const questions = parseTestQuestions(t);
	const points = round2(questions.reduce((n, q) => n + (q.points && q.points > 0 ? q.points : 1), 0));
	return { count: questions.length, points, scale: t.test_score_scale != null ? Number(t.test_score_scale) : points };
};

/** Tab "Bài kiểm tra" (hội nghị BV tổ chức): danh sách đề kiểm tra + kết quả từng đề. */
export function TestTab({ seminar: sm, participants, perms, actions }: TabProps) {
	const tests = sm.tests ?? [];
	const [picked, setPicked] = useState<string | null>(null);
	const [qrTest, setQrTest] = useState<SeminarTest | null>(null);
	const current = tests.find((t) => t.id === picked) ?? tests.find((t) => t.test_questions) ?? null;

	return (
		<div className={s.stack}>
			<section className={s.card}>
				<div className={s.cardHead}>
					<div>
						<div className={s.cardTitle}>Đề kiểm tra ({tests.length})</div>
						<div className={s.cardSub}>
							Một hội nghị có thể có nhiều đề (vd trước buổi, cuối buổi, mỗi phiên một đề). Người tự đăng ký qua
							QR phải nộp (và đạt điểm đạt nếu đặt) mọi đề <b>tính điều kiện CME</b> mới được cấp CME.
						</div>
					</div>
					{perms.canUpdate && (
						<div className={s.cardActions}>
							<button
								type='button'
								className={sem.btnPrimary}
								onClick={() => actions.openTest(null)}
							>
								<PlusSvg /> Thêm đề kiểm tra
							</button>
						</div>
					)}
				</div>
				{!tests.length && (
					<div className={s.empty}>
						<b>Chưa có đề kiểm tra</b>
						{perms.canUpdate ? 'Soạn câu hỏi, đặt giờ mở và điểm đạt cho từng đề.' : 'Ban tổ chức chưa soạn đề.'}
					</div>
				)}
			</section>

			{tests.map((t) => (
				<TestCard
					key={t.id}
					t={t}
					sm={sm}
					participants={participants}
					canUpdate={perms.canUpdate}
					onEdit={() => actions.openTest(t)}
					onDelete={() => actions.deleteTest(t)}
					onQr={() => setQrTest(t)}
				/>
			))}
			{qrTest && (
				<SeminarTestQrModal
					seminar={sm}
					test={tests.find((x) => x.id === qrTest.id) ?? qrTest}
					onClose={() => setQrTest(null)}
				/>
			)}

			{current && (
				<TestResults
					t={current}
					tests={tests}
					participants={participants}
					onPick={setPicked}
					actions={actions}
					canUpdate={perms.canUpdate}
				/>
			)}
		</div>
	);
}

function TestCard({
	t,
	sm,
	participants,
	canUpdate,
	onEdit,
	onDelete,
	onQr,
}: {
	t: SeminarTest;
	sm: Seminar;
	participants: SeminarParticipant[];
	canUpdate: boolean;
	onEdit: () => void;
	onDelete: () => void;
	/** Mở mã QR chung của đề (quét → nhập họ tên → làm bài) */
	onQr: () => void;
}) {
	const { count, points, scale } = testPoints(t);
	const has = count > 0;
	const stats = useMemo(() => {
		let submitted = 0;
		let testing = 0;
		let passed = 0;
		let sum = 0;
		// Người làm bài (đã vào làm / đã nộp) không khớp ai trong danh sách đăng ký
		let unmatched = 0;
		for (const p of participants) {
			const r = resultOf(p, t);
			if (p.joined_via_test && (r?.test_started_at || r?.test_submitted_at)) unmatched++;
			if (r?.test_submitted_at) {
				submitted++;
				sum += testScore(t, r) ?? 0;
				if (testPassed(t, r)) passed++;
			} else if (r?.test_started_at) testing++;
		}
		return {
			submitted,
			testing,
			passed,
			unmatched,
			avg: submitted ? Math.round((sum / submitted) * 10) / 10 : null,
		};
	}, [participants, t]);

	return (
		<section className={s.card}>
			<div className={s.cardHead}>
				<div>
					<div className={s.cardTitle}>
						{t.title}{' '}
						<span style={{ marginLeft: 6, display: 'inline-flex', gap: 6 }}>
							{!has ? (
								<Badge tone='gray'>Chưa soạn</Badge>
							) : t.test_open ? (
								<Badge
									tone='green'
									dot
								>
									Đang mở
								</Badge>
							) : (
								<Badge
									tone='amber'
									dot
								>
									Chưa bật
								</Badge>
							)}
							{!t.counts_for_cme && <Badge tone='gray'>Không tính CME</Badge>}
							{has && t.qr_enabled && <Badge tone='blue'>QR chung</Badge>}
						</span>
					</div>
					<div className={s.cardSub}>
						{has ? `${count} câu · ${points} điểm` : 'Chưa có câu hỏi — đề trống không hiện trên vé.'}
					</div>
				</div>
				{(canUpdate || (has && t.qr_enabled)) && (
					<div className={s.cardActions}>
						{has && (canUpdate || t.qr_enabled) && (
							<button
								type='button'
								className={sem.btnGhost}
								onClick={onQr}
								title='Mã QR chung: quét → nhập họ tên → làm bài'
							>
								<QrSvg /> Mã QR làm bài
							</button>
						)}
						{canUpdate && (
							<>
								<button
									type='button'
									className={has ? sem.btnGhost : sem.btnPrimary}
									onClick={onEdit}
								>
									{has ? <EditSvg /> : <PlusSvg />} {has ? 'Cấu hình' : 'Soạn câu hỏi'}
								</button>
								<button
									type='button'
									className={s.btnDangerGhost}
									onClick={onDelete}
									aria-label={`Xóa đề ${t.title}`}
									title='Xóa đề'
								>
									<TrashSvg />
								</button>
							</>
						)}
					</div>
				)}
			</div>
			{has && (
				<>
					<dl className={s.facts}>
						<div>
							<dt>Thang điểm</dt>
							<dd>{t.test_score_scale != null ? `Quy về thang ${scale} điểm` : `Theo tổng điểm câu hỏi (${points})`}</dd>
						</div>
						<div>
							<dt>Thời gian làm bài</dt>
							<dd>{t.test_duration_minutes ? `${t.test_duration_minutes} phút` : 'Không giới hạn'}</dd>
						</div>
						<div>
							<dt>Khung giờ mở bài</dt>
							<dd>{testWhen(t, sm) || 'Mở khi bật'}</dd>
						</div>
						<div>
							<dt>Điểm đạt</dt>
							<dd>{t.test_pass_score != null ? `${t.test_pass_score}/${scale} điểm` : 'Chỉ cần nộp bài'}</dd>
						</div>
						<div>
							<dt>Xáo trộn</dt>
							<dd>
								{[t.test_shuffle_questions && 'Câu hỏi', t.test_shuffle_options && 'Phương án']
									.filter(Boolean)
									.join(', ') || 'Không'}
							</dd>
						</div>
						<div>
							<dt>Điều kiện CME</dt>
							<dd>{t.counts_for_cme ? 'Phải nộp (và đạt) đề này' : 'Không tính'}</dd>
						</div>
						<div>
							<dt>QR chung (nhập họ tên)</dt>
							<dd>
								{!t.qr_enabled
									? 'Tắt — chỉ làm trên vé cá nhân'
									: [
											'Bật',
											t.qr_allow_ticket_holders ? 'người có vé vào bằng họ tên' : 'người có vé làm trên vé',
											t.qr_require_check_in && 'phải điểm danh trước',
											t.counts_for_cme &&
												(t.qr_counts_for_cme ? 'bài nộp được tính CME' : 'bài nộp không tính CME'),
										]
											.filter(Boolean)
											.join(' · ')}
							</dd>
						</div>
					</dl>
					<div
						className={s.kpis}
						style={{ marginTop: 'var(--space-4)' }}
					>
						<Kpi
							icon={<FileTextSvg />}
							label='Đã nộp bài'
							value={stats.submitted}
							of={participants.length}
						/>
						<Kpi
							icon={<ClockSvg />}
							label='Đang làm'
							value={stats.testing}
						/>
						{t.test_pass_score != null && (
							<Kpi
								icon={<CheckCircleSvg />}
								label='Đạt'
								value={stats.passed}
								of={stats.submitted}
							/>
						)}
						<Kpi
							icon={<AlertSvg />}
							label='Chưa khớp đăng ký'
							value={stats.unmatched}
							sub={stats.unmatched ? 'tự thêm khi làm bài qua QR chung' : 'mọi người làm bài đều đã đăng ký'}
						/>
						<Kpi
							label='Điểm trung bình'
							value={stats.avg ?? '—'}
							sub={stats.avg != null ? `trên ${scale} điểm` : undefined}
						/>
					</div>
				</>
			)}
		</section>
	);
}

type MatchFilter = 'all' | 'matched' | 'unmatched' | 'absent';
const MATCH_FILTERS: [MatchFilter, string][] = [
	['all', 'Tất cả'],
	['matched', 'Khớp đăng ký'],
	['unmatched', 'Chưa đăng ký'],
	['absent', 'Chưa điểm danh'],
];
const matchFilter: Record<MatchFilter, (p: SeminarParticipant) => boolean> = {
	all: () => true,
	matched: (p) => !p.joined_via_test,
	unmatched: (p) => !!p.joined_via_test,
	absent: (p) => !p.checked_in_at,
};

/**
 * Kết quả 1 đề (chọn đề bằng nút phân đoạn khi có nhiều đề): người đã nộp (điểm cao xếp trước)
 * rồi người đang làm. Mỗi dòng: nội / ngoại viện, có khớp danh sách đăng ký không, điểm, điểm danh.
 */
function TestResults({
	t,
	tests,
	participants,
	onPick,
	actions,
	canUpdate,
}: {
	t: SeminarTest;
	tests: SeminarTest[];
	participants: SeminarParticipant[];
	onPick: (id: string) => void;
	actions: DetailActions;
	canUpdate: boolean;
}) {
	const withQuestions = tests.filter((x) => x.test_questions);
	const [filter, setFilter] = useState<MatchFilter>('all');
	const takers = useMemo(() => {
		const score = (p: SeminarParticipant) => {
			const r = resultOf(p, t);
			return r?.test_submitted_at ? (testScore(t, r) ?? 0) : -1;
		};
		return participants
			.filter((p) => {
				const r = resultOf(p, t);
				return r?.test_submitted_at || r?.test_started_at;
			})
			.sort((a, b) => score(b) - score(a));
	}, [participants, t]);
	const counts = useMemo(
		() =>
			Object.fromEntries(MATCH_FILTERS.map(([k]) => [k, takers.filter(matchFilter[k]).length])) as Record<
				MatchFilter,
				number
			>,
		[takers],
	);
	const shown = takers.filter(matchFilter[filter]);
	const submitted = takers.filter((p) => resultOf(p, t)?.test_submitted_at).length;
	return (
		<section className={s.card}>
			<div className={s.cardHead}>
				<div>
					<div className={s.cardTitle}>
						Kết quả{withQuestions.length > 1 ? '' : ` — ${t.title}`} ({submitted} đã nộp
						{takers.length > submitted ? `, ${takers.length - submitted} đang làm` : ''})
					</div>
					<div className={s.cardSub}>
						"Chưa đăng ký" = người làm bài qua mã QR chung không khớp ai trong danh sách, hệ thống tự thêm vào.
						{canUpdate && ' Bấm "Điểm danh" cho người có mặt tại hội trường.'}
					</div>
				</div>
			</div>
			{withQuestions.length > 1 && (
				<div className={s.filterRow}>
					<div
						className={s.segment}
						role='group'
						aria-label='Chọn đề kiểm tra'
					>
						{withQuestions.map((x) => (
							<button
								key={x.id}
								type='button'
								aria-pressed={x.id === t.id}
								className={x.id === t.id ? s.segActive : undefined}
								onClick={() => onPick(x.id)}
							>
								{x.title}
							</button>
						))}
					</div>
				</div>
			)}
			{!!takers.length && (
				<div className={s.filterRow}>
					<div
						className={s.segment}
						role='group'
						aria-label='Lọc theo trạng thái khớp đăng ký'
					>
						{MATCH_FILTERS.map(([k, label]) => (
							<button
								key={k}
								type='button'
								aria-pressed={filter === k}
								className={filter === k ? s.segActive : undefined}
								onClick={() => setFilter(k)}
							>
								{label} <small>{counts[k]}</small>
							</button>
						))}
					</div>
				</div>
			)}
			<PersonList
				items={shown}
				onOpen={actions.openParticipant}
				empty={takers.length ? 'Không có ai ở mục này.' : 'Chưa có ai làm bài.'}
				right={(p) => (
					<span className={s.statusGroup}>
						<span className={sem.muted}>{sourceLabel(p)}</span>
						<RegMatchBadge p={p} />
						<TestResultCell
							t={t}
							r={resultOf(p, t)}
						/>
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
