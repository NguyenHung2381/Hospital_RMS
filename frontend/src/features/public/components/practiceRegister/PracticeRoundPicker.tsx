import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertSvg } from '@/assets/icons';
import { groupPrograms, programShortName } from '@/features/practice/utils/programText';
import { SearchInput } from '@/shared/components';
import { daysUntil, formatDateOr } from '@/shared/utils/formatDate';
import { foldText } from '@/shared/utils/helper';
import type { PublicCourse, PublicProgram } from '../../api/publicApi';
import { classBadge } from '../../utils/classBadge';
import s from './PracticeRegister.module.css';

const LONG_FROM = 6; // từ chừng này chương trình: có ô tìm, danh sách cuộn trong khung thay vì kéo dài cả trang

interface Props {
	rounds: PublicCourse[];
	loading: boolean;
	loadError: string;
	/** Link ?khoa=… trỏ tới đợt không còn nhận đăng ký */
	linkMissing: boolean;
	/** Đợt trong link chia sẻ: chỉ hiện đợt này, các đợt khác bấm mới mở */
	linkedId: string | null;
	roundId: string;
	programId: string;
	onPick: (round: PublicCourse, programId: string) => void;
	error?: string;
}

const deadlineText = (date: string | null) => {
	const left = daysUntil(date);
	if (left == null || left < 0) return null;
	const day = `Nhận đăng ký đến ${formatDateOr(date)}`;
	return left === 0 ? { text: `${day}, hết hạn hôm nay`, soon: true } : left <= 7 ? { text: `${day}, còn ${left} ngày`, soon: true } : { text: day, soon: false };
};

const searchText = (p: PublicProgram) =>
	foldText([p.name, p.code, p.target_audience, p.trainee_type_name, ...p.lessons.map((l) => l.title)].filter(Boolean).join(' '));

// "Khoa A / Khoa B" = thực hành tại 1 trong các khoa đó
const departmentText = (raw: string) => {
	const list = raw.split(' / ').filter(Boolean);
	return list.length > 1 ? `Một trong các khoa: ${list.join(', ')}` : raw;
};

// Đợt và chương trình chọn chung 1 lần bấm (trước: chọn đợt → vào trong → chọn chương trình).
// Chọn chương trình nào thì lộ trình của chương trình đó mở ra ngay dưới, không cần nút "Chi tiết".
export function PracticeRoundPicker({
	rounds,
	loading,
	loadError,
	linkMissing,
	linkedId,
	roundId,
	programId,
	onPick,
	error,
}: Props) {
	const [query, setQuery] = useState('');
	const [showAll, setShowAll] = useState(false);
	const linked = linkedId ? rounds.find((r) => r.id === linkedId) : undefined;
	const onlyLinked = !!linked && !showAll && rounds.length > 1;
	const available = onlyLinked && linked ? linked.programs.length : rounds.reduce((n, r) => n + r.programs.length, 0);
	const long = available >= LONG_FROM;

	const shown = useMemo(() => {
		const base = onlyLinked && linked ? [linked] : rounds;
		const q = foldText(query.trim());
		if (!q) return base;
		return base
			.map((r) => (foldText(r.name).includes(q) ? r : { ...r, programs: r.programs.filter((p) => searchText(p).includes(q)) }))
			.filter((r) => r.programs.length > 0 || foldText(r.name).includes(q));
	}, [rounds, linked, onlyLinked, query]);
	const searching = !!query.trim();
	const shownCount = shown.reduce((n, r) => n + r.programs.length, 0);

	// Dòng đang chọn luôn nằm trong tầm nhìn của khung cuộn: bản nháp khôi phục chương trình ở cuối danh sách,
	// hoặc lộ trình của chương trình chọn trước thu lại làm danh sách dồn lên. Chỉ cuộn khung, không cuộn trang.
	const listRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const list = listRef.current;
		const row = list?.querySelector<HTMLElement>('[data-picked]');
		if (!long || !list || !row) return;
		const box = list.getBoundingClientRect();
		const at = row.getBoundingClientRect();
		const head = row.closest('[role=group]')?.firstElementChild?.getBoundingClientRect().height ?? 0;
		const above = at.top - (box.top + head);
		const below = at.bottom - box.bottom;
		if (above < 0) list.scrollTop += above;
		else if (below > 0) list.scrollTop += Math.min(below, above);
	}, [roundId, programId, long, loading, searching]);

	// Lọc tìm kiếm chỉ thu gọn danh sách hiện — khi chọn vẫn trả về đợt đầy đủ
	const pick = (id: string, pid: string) => {
		const full = rounds.find((r) => r.id === id);
		if (full) onPick(full, pid);
	};

	return (
		<div id='f-course'>
			{linkMissing && !roundId && !loading && (
				<p
					className={s.linkMissing}
					role='status'
				>
					<AlertSvg aria-hidden='true' />
					<span>
						Đợt thực hành trong link bạn mở đã hết hạn hoặc không còn nhận đăng ký.
						{rounds.length > 0 && ' Bạn có thể chọn đợt khác đang mở bên dưới.'}
					</span>
				</p>
			)}

			{loading ? (
				<div
					className={s.skeleton}
					role='status'
				>
					<span className={s.srOnly}>Đang tải danh sách đợt thực hành...</span>
					<span />
					<span />
					<span />
				</div>
			) : loadError ? (
				<p className={s.emptyText}>{loadError}</p>
			) : rounds.length === 0 ? (
				<p className={s.emptyText}>
					Hiện chưa có đợt thực hành nào nhận đăng ký. Bạn quay lại sau hoặc liên hệ phòng Đào tạo để biết đợt tiếp theo.
				</p>
			) : (
				<>
					{long && (
						<div className={s.roundSearch}>
							<SearchInput
								value={query}
								onChange={setQuery}
								placeholder='Tìm chương trình, VD: điều dưỡng'
							/>
							<p
								className={s.roundCount}
								role='status'
							>
								{searching ? `${shownCount}/${available} chương trình` : `${available} chương trình`}
							</p>
						</div>
					)}
					<div
						ref={listRef}
						role='radiogroup'
						aria-label='Đợt và chương trình thực hành'
						className={`${s.rounds} ${long && shown.length > 0 ? s.roundsLong : ''}`}
					>
						{shown.map((r) => {
							const deadline = deadlineText(r.enrollment_end_date);
							const groups = groupPrograms(r.programs);
							const time = r.start_date
								? r.end_date
									? `Thực hành ${formatDateOr(r.start_date)} đến ${formatDateOr(r.end_date)}`
									: `Bắt đầu ${formatDateOr(r.start_date)}`
								: null;
							return (
								<div
									key={r.id}
									className={s.round}
									role='group'
									aria-labelledby={`round-${r.id}`}
								>
									<div className={s.roundHead}>
										<h3
											id={`round-${r.id}`}
											className={s.roundName}
										>
											{r.name}
										</h3>
										{(time || deadline) && (
											<p className={s.roundMeta}>
												{time && <span>{time}</span>}
												{deadline && <span className={deadline.soon ? s.roundSoon : undefined}>{deadline.text}</span>}
											</p>
										)}
									</div>
									{r.description && <p className={s.roundDesc}>{r.description}</p>}
									{r.programs.length === 0 ? (
										<label className={`${s.program} ${roundId === r.id ? s.programOn : ''}`}>
											<input
												type='radio'
												name='practice-program'
												className={s.radio}
												checked={roundId === r.id}
												onChange={() => pick(r.id, '')}
											/>
											<span className={s.programBody}>
												<span className={s.programName}>Đăng ký vào đợt này</span>
												<span className={s.programSub}>Phòng Đào tạo xếp chương trình khi xét duyệt.</span>
											</span>
										</label>
									) : (
										groups.map((g) => (
											<div key={g.key}>
												{groups.length > 1 && <h4 className={s.groupName}>{g.label}</h4>}
												{g.items.map((p) => (
													<ProgramRow
														key={p.id}
														program={p}
														on={roundId === r.id && programId === p.id}
														onPick={() => pick(r.id, p.id)}
													/>
												))}
											</div>
										))
									)}
								</div>
							);
						})}
					</div>
					{shown.length === 0 && <p className={s.emptyText}>Không có chương trình khớp "{query}".</p>}
					{onlyLinked && (
						<button
							type='button'
							className={s.moreRounds}
							onClick={() => setShowAll(true)}
						>
							Xem {rounds.length - 1} đợt khác đang mở
						</button>
					)}
				</>
			)}
			{error && (
				<p
					className={s.pickError}
					role='alert'
				>
					{error}
				</p>
			)}
		</div>
	);
}

function ProgramRow({ program: p, on, onPick }: { program: PublicProgram; on: boolean; onPick: () => void }) {
	const badge = classBadge(p, true);
	const blocked = !!badge?.full;
	const audience = p.target_audience || p.trainee_type_name;
	const sub = p.lessons.length > 1 ? p.lessons.map((l) => l.title).join(', ') : audience ? `Dành cho ${audience}` : null;
	return (
		<div
			className={`${s.programWrap} ${on ? s.programOn : ''}`}
			data-picked={on || undefined}
		>
			<label className={`${s.program} ${blocked ? s.programOff : ''}`}>
				<input
					type='radio'
					name='practice-program'
					className={s.radio}
					checked={on}
					disabled={blocked}
					onChange={onPick}
				/>
				<span className={s.programBody}>
					<span className={s.programName}>{programShortName(p.name)}</span>
					{sub && <span className={s.programSub}>{sub}</span>}
					{badge && <span className={`${s.programSub} ${badge.full ? s.roundSoon : ''}`}>{badge.text}</span>}
				</span>
				<span className={s.programFacts}>
					{p.duration && <span className={s.programDuration}>{p.duration}</span>}
					{!!p.tuition_fee && <span>{Number(p.tuition_fee).toLocaleString('vi-VN')} đ</span>}
				</span>
			</label>
			{on && (p.lessons.length > 0 || p.description) && (
				<div className={s.route}>
					{p.description && <p className={s.routeDesc}>{p.description}</p>}
					{p.lessons.length > 0 && (
						<>
							<p className={s.routeTitle}>Lộ trình thực hành</p>
							<ol className={s.routeList}>
								{p.lessons.map((l, i) => (
									<li key={i}>
										<span className={s.routeName}>{l.title}</span>
										{l.duration && <span className={s.routeTime}>{l.duration}</span>}
										{l.departments && <span className={s.routeDept}>{departmentText(l.departments)}</span>}
									</li>
								))}
							</ol>
						</>
					)}
				</div>
			)}
		</div>
	);
}
