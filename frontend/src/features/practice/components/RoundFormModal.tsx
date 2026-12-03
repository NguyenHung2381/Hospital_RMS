import { useMemo, useState } from 'react';
import { QrSvg } from '@/assets/icons';
import type { Course } from '@/features/course/types/course.type';
import { DatePicker, FormField, Modal, ModalActions, Toggle } from '@/shared/components';
import { showToast } from '@/shared/utils/feedback';
import { formatDateVN } from '@/shared/utils/formatDate';
import { saveRegistrationRound } from '../api/practiceApi';
import type { PracticeProgram } from '../types/practice.type';
import { durationText, groupPrograms, programNameInGroup } from '../utils/programText';
import s from './RoundFormModal.module.css';

const day = (v: string | null) => (v ? v.slice(0, 10) : '');
const pad = (n: number) => String(n).padStart(2, '0');

/** Cách đặt thời gian nhận đăng ký của đợt. */
type Mode = 'month' | 'range' | 'rolling';
const MODES: { value: Mode; label: string }[] = [
	{ value: 'month', label: 'Theo tháng' },
	{ value: 'range', label: 'Khoảng ngày' },
	{ value: 'rolling', label: 'Liên tục' },
];
/** Tháng tính theo số thứ tự (năm × 12 + tháng 0–11) cho dễ cộng tháng. */
type MonthIdx = number;
const monthIdx = (y: number, m1: number): MonthIdx => y * 12 + (m1 - 1);
const yearOf = (i: MonthIdx) => Math.floor(i / 12);
const monthOf = (i: MonthIdx) => (i % 12) + 1;
/** Ngày đầu – cuối của tháng (yyyy-mm-dd). */
const monthRange = (i: MonthIdx) => {
	const y = yearOf(i);
	const m = monthOf(i);
	const last = new Date(y, m, 0).getDate();
	return { from: `${y}-${pad(m)}-01`, to: `${y}-${pad(m)}-${pad(last)}` };
};
/** Khoảng ngày đúng trọn 1 tháng ⇒ tháng đó, còn lại null. */
const monthOfRange = (from: string, to: string): MonthIdx | null => {
	if (!from || !to) return null;
	const i = monthIdx(Number(from.slice(0, 4)), Number(from.slice(5, 7)));
	const r = monthRange(i);
	return r.from === from && r.to === to ? i : null;
};
const monthName = (i: MonthIdx) => `Đợt đăng ký thực hành GPHN tháng ${monthOf(i)}/${yearOf(i)}`;
const MAX_BATCH = 12;

/**
 * Tạo / sửa 1 ĐỢT ĐĂNG KÝ thực hành GPHN: tên, thời gian nhận đăng ký (theo tháng, khoảng ngày
 * hoặc liên tục — theo tháng thì tạo được nhiều đợt liên tiếp, mỗi tháng 1 đợt), công khai
 * trên trang đăng ký, và các chương trình được mở trong đợt (người đăng ký chỉ chọn được các
 * chương trình này). Chương trình đã có người đăng ký trong đợt thì không bỏ chọn được (hồ sơ
 * cần chương trình thuộc đợt của mình).
 */
export function RoundFormModal({
	round,
	programs,
	usedPrograms,
	existing,
	onClose,
	onSaved,
}: {
	/** null = tạo đợt mới */
	round: Course | null;
	programs: PracticeProgram[];
	/** program_id → số hồ sơ của đợt này đang thuộc chương trình đó */
	usedPrograms: Map<string, number>;
	/** Các đợt đang có — cảnh báo khi tạo trùng tháng */
	existing: Course[];
	onClose: () => void;
	/** Tạo theo tháng có thể ra nhiều đợt cùng lúc (mỗi tháng 1 đợt). */
	onSaved: (saved: Course[], isNew: boolean) => void;
}) {
	// Giá trị ban đầu — so để biết form có thay đổi chưa lưu. Đợt mới: mặc định theo tháng, tháng
	// sau, công khai. Đợt cũ có khoảng ngày đúng trọn 1 tháng thì mở ở chế độ theo tháng.
	const [init] = useState(() => {
		const now = new Date();
		const from = day(round?.enrollment_start_date ?? null);
		const to = day(round?.enrollment_end_date ?? null);
		const ofRange = monthOfRange(from, to);
		const mode: Mode = !round ? 'month' : round.is_rolling ? 'rolling' : ofRange !== null ? 'month' : 'range';
		const month = ofRange ?? monthIdx(now.getFullYear(), now.getMonth() + 1) + 1;
		const name = round?.name ?? monthName(month);
		return {
			name,
			mode,
			month,
			from,
			to,
			isPublic: round?.is_public_registration ?? true,
			programs: [...(round?.program_ids ?? [])].sort().join(),
			// Tên đang là tên tự đặt theo tháng ⇒ đổi tháng thì đổi tên theo
			autoName: name === monthName(month),
		};
	});
	const [name, setName] = useState(init.name);
	const [autoName, setAutoName] = useState(init.autoName);
	const [mode, setMode] = useState<Mode>(init.mode);
	const [month, setMonth] = useState<MonthIdx>(init.month);
	const [count, setCount] = useState(1);
	const [from, setFrom] = useState(init.from);
	const [to, setTo] = useState(init.to);
	const [isPublic, setIsPublic] = useState(init.isPublic);
	const [picked, setPicked] = useState<Set<string>>(() => new Set(round?.program_ids ?? []));
	const [saving, setSaving] = useState(false);
	const [error, setError] = useState('');

	// Chương trình GPHN theo thứ tự danh mục; chương trình đang thuộc đợt mà không còn trong danh mục vẫn hiện
	const list = useMemo(() => [...programs].sort((a, b) => a.display_order - b.display_order), [programs]);
	const dirty =
		name !== init.name ||
		mode !== init.mode ||
		(mode === 'month' ? month !== init.month || count !== 1 : from !== init.from || to !== init.to) ||
		isPublic !== init.isPublic ||
		[...picked].sort().join() !== init.programs;

	// Tạo theo tháng nhiều đợt (chỉ khi tạo mới): mỗi tháng 1 đợt, tên tự đặt theo tháng
	const multi = !round && mode === 'month' && count > 1;
	const months = useMemo(
		() => (mode === 'month' ? Array.from({ length: round ? 1 : count }, (_, k) => month + k) : []),
		[mode, month, count, round],
	);
	// Tháng đã có đợt khác nhận đăng ký đúng trọn tháng đó ⇒ nhắc (không chặn)
	const dupMonths = useMemo(() => {
		const taken = new Set(
			existing
				.filter((c) => c.id !== round?.id && !c.is_rolling)
				.map((c) => monthOfRange(day(c.enrollment_start_date), day(c.enrollment_end_date)))
				.filter((i): i is MonthIdx => i !== null),
		);
		return months.filter((i) => taken.has(i));
	}, [existing, months, round]);
	const thisYear = new Date().getFullYear();
	const years = useMemo(() => {
		const ys = new Set([thisYear - 1, thisYear, thisYear + 1, thisYear + 2, yearOf(month)]);
		return [...ys].sort((a, b) => a - b);
	}, [thisYear, month]);

	const pickMonth = (i: MonthIdx) => {
		setMonth(i);
		if (autoName) setName(monthName(i));
	};
	const pickMode = (m: Mode) => {
		setMode(m);
		if (m === 'month' && autoName) setName(monthName(month));
		// Chuyển sang khoảng ngày: lấy sẵn ngày của tháng đang chọn để sửa tiếp
		if (m === 'range' && !from && !to) {
			const r = monthRange(month);
			setFrom(r.from);
			setTo(r.to);
		}
	};
	const monthPeriod = (i: MonthIdx) => {
		const r = monthRange(i);
		return `${formatDateVN(r.from)} – ${formatDateVN(r.to)}`;
	};

	const toggle = (id: string) =>
		setPicked((cur) => {
			const next = new Set(cur);
			if (next.has(id)) {
				if (usedPrograms.get(id)) return cur;
				next.delete(id);
			} else next.add(id);
			return next;
		});
	const allPicked = list.length > 0 && list.every((p) => picked.has(p.id));
	const groups = useMemo(() => groupPrograms(list), [list]);
	// Chọn / bỏ cả 1 nhóm (hoặc tất cả) — chương trình đã có hồ sơ trong đợt luôn giữ lại
	const setMany = (items: PracticeProgram[], on: boolean) =>
		setPicked((cur) => {
			const next = new Set(cur);
			items.forEach((p) => (on ? next.add(p.id) : !usedPrograms.get(p.id) && next.delete(p.id)));
			return next;
		});

	const save = async () => {
		if (!multi && !name.trim()) return setError('Nhập tên đợt');
		if (!picked.size) return setError('Chọn ít nhất 1 chương trình mở trong đợt');
		if (mode === 'range' && from && to && from > to)
			return setError('Ngày kết thúc nhận đăng ký phải sau ngày bắt đầu');
		const base = { is_public_registration: isPublic, program_ids: [...picked] };
		// Mỗi phần tử = 1 đợt sẽ lưu
		const inputs =
			mode === 'month'
				? months.map((i) => {
						const r = monthRange(i);
						return {
							...base,
							name: multi ? monthName(i) : name.trim(),
							is_rolling: false,
							enrollment_start_date: r.from,
							enrollment_end_date: r.to,
						};
					})
				: [
						{
							...base,
							name: name.trim(),
							is_rolling: mode === 'rolling',
							enrollment_start_date: mode === 'rolling' ? null : from || null,
							enrollment_end_date: mode === 'rolling' ? null : to || null,
						},
					];
		setSaving(true);
		setError('');
		const saved: Course[] = [];
		try {
			// Tạo lần lượt — lỗi giữa chừng thì các đợt đã tạo vẫn giữ (gửi lại sẽ thành trùng)
			for (const input of inputs) saved.push(await saveRegistrationRound(round?.id ?? null, input));
			showToast(
				'success',
				round
					? 'Đã lưu đợt đăng ký'
					: saved.length > 1
						? `Đã tạo ${saved.length} đợt đăng ký theo tháng`
						: 'Đã tạo đợt đăng ký — in mã QR để học viên đăng ký',
			);
			onSaved(saved, !round);
		} catch (e) {
			const msg = (e as Error).message || 'Lưu đợt thất bại';
			if (!saved.length) return setError(msg);
			const failed = inputs[saved.length];
			showToast(
				'error',
				`Đã tạo ${saved.length}/${inputs.length} đợt — dừng ở "${failed.name}": ${msg}. Đừng tạo lại các đợt đã có.`,
			);
			onSaved(saved, true);
		} finally {
			setSaving(false);
		}
	};

	return (
		<Modal
			open
			onClose={onClose}
			dirty={dirty}
			size='lg'
			icon={<QrSvg />}
			title={round ? 'Sửa đợt đăng ký' : 'Tạo đợt đăng ký'}
			subtitle='Học viên quét mã QR của đợt và chỉ chọn được các chương trình mở trong đợt'
			footer={
				<ModalActions
					onCancel={onClose}
					onConfirm={() => void save()}
					loading={saving}
					confirmLabel={round ? 'Lưu' : multi ? `Tạo ${count} đợt` : 'Tạo đợt'}
				/>
			}
		>
			{error && <div className={s.error}>{error}</div>}
			<div className={s.grid}>
				<FormField
					label='Thời gian nhận đăng ký'
					className={s.full}
					htmlFor='round-mode'
				>
					<div
						id='round-mode'
						role='radiogroup'
						aria-label='Thời gian nhận đăng ký'
						className={s.segment}
					>
						{MODES.map((m) => (
							<button
								key={m.value}
								type='button'
								role='radio'
								aria-checked={mode === m.value}
								className={`${s.segBtn} ${mode === m.value ? s.segBtnOn : ''}`}
								onClick={() => pickMode(m.value)}
							>
								{m.label}
							</button>
						))}
					</div>
				</FormField>

				{mode === 'month' && (
					<>
						<FormField
							label={multi ? 'Từ tháng' : 'Tháng'}
							htmlFor='round-month'
							hint={!multi ? `Nhận đăng ký ${monthPeriod(month)}` : undefined}
						>
							<div className={s.monthRow}>
								<select
									id='round-month'
									className={s.input}
									value={monthOf(month)}
									onChange={(e) => pickMonth(monthIdx(yearOf(month), Number(e.target.value)))}
									aria-label='Tháng'
								>
									{Array.from({ length: 12 }, (_, k) => (
										<option
											key={k}
											value={k + 1}
										>
											Tháng {k + 1}
										</option>
									))}
								</select>
								<select
									className={s.input}
									value={yearOf(month)}
									onChange={(e) => pickMonth(monthIdx(Number(e.target.value), monthOf(month)))}
									aria-label='Năm'
								>
									{years.map((y) => (
										<option
											key={y}
											value={y}
										>
											{y}
										</option>
									))}
								</select>
							</div>
						</FormField>
						{!round ? (
							<FormField
								label='Số đợt'
								hint='Mỗi tháng 1 đợt liên tiếp, cùng các chương trình chọn bên dưới'
							>
								<select
									className={s.input}
									value={count}
									onChange={(e) => setCount(Number(e.target.value))}
								>
									{Array.from({ length: MAX_BATCH }, (_, k) => (
										<option
											key={k}
											value={k + 1}
										>
											{k === 0 ? '1 đợt (1 tháng)' : `${k + 1} đợt (${k + 1} tháng)`}
										</option>
									))}
								</select>
							</FormField>
						) : (
							<div />
						)}
					</>
				)}

				{multi ? (
					<div className={s.full}>
						<span className={s.previewTitle}>Sẽ tạo {count} đợt — tên tự đặt theo tháng</span>
						<ul className={s.preview}>
							{months.map((i) => (
								<li key={i}>
									<span>{monthName(i)}</span>
									<span className={s.muted}>
										{monthPeriod(i)}
										{dupMonths.includes(i) && <span className={s.dup}>đã có đợt tháng này</span>}
									</span>
								</li>
							))}
						</ul>
					</div>
				) : (
					<FormField
						label='Tên đợt'
						className={s.full}
					>
						<input
							className={s.input}
							value={name}
							maxLength={255}
							onChange={(e) => {
								setName(e.target.value);
								setAutoName(false);
							}}
							placeholder={monthName(month)}
						/>
					</FormField>
				)}
				{!multi && dupMonths.length > 0 && (
					<div className={`${s.full} ${s.warn}`}>
						Tháng {monthOf(dupMonths[0])}/{yearOf(dupMonths[0])} đã có đợt đăng ký khác — kiểm tra lại để tránh
						tạo trùng.
					</div>
				)}

				{mode === 'range' && (
					<>
						<FormField label='Nhận đăng ký từ ngày'>
							<DatePicker
								value={from}
								onChange={setFrom}
							/>
						</FormField>
						<FormField label='Đến hết ngày'>
							<DatePicker
								value={to}
								onChange={setTo}
								min={from || undefined}
							/>
						</FormField>
					</>
				)}

				<FormField
					label='Hiện trên trang đăng ký công khai'
					className={s.full}
				>
					<Toggle
						on={isPublic}
						onChange={() => setIsPublic((v) => !v)}
					/>
				</FormField>
			</div>

			<div className={s.progHead}>
				<span className={s.progTitle}>
					Chương trình mở trong đợt{' '}
					<span className={s.muted}>
						· {picked.size}/{list.length} đã chọn
					</span>
				</span>
				<button
					type='button'
					className={s.linkBtn}
					onClick={() => setMany(list, !allPicked)}
				>
					{allPicked ? 'Bỏ chọn tất cả' : 'Chọn tất cả'}
				</button>
			</div>
			<div className={s.groups}>
				{groups.map((g) => {
					const n = g.items.filter((p) => picked.has(p.id)).length;
					const all = n === g.items.length;
					return (
						<section
							key={g.key}
							className={s.group}
							aria-label={g.label}
						>
							<header className={s.groupHead}>
								<span className={s.groupName}>{g.label}</span>
								<span className={s.groupCount}>
									{n}/{g.items.length}
								</span>
								<button
									type='button'
									className={s.linkBtn}
									onClick={() => setMany(g.items, !all)}
								>
									{all ? 'Bỏ cả nhóm' : 'Chọn cả nhóm'}
								</button>
							</header>
							<ul className={s.items}>
								{g.items.map((p) => {
									const used = usedPrograms.get(p.id) ?? 0;
									const on = picked.has(p.id);
									const locked = !!used && on;
									return (
										<li key={p.id}>
											<label
												className={`${s.item} ${on ? s.itemOn : ''}`}
												title={`${p.name}${p.code ? ` (${p.code})` : ''}${locked ? ` — ${used} hồ sơ của đợt thuộc chương trình này, không bỏ chọn được` : ''}`}
											>
												<input
													type='checkbox'
													checked={on}
													disabled={locked}
													onChange={() => toggle(p.id)}
												/>
												<span className={s.itemName}>{programNameInGroup(p.name, g.key)}</span>
												<span className={s.itemMeta}>
													{durationText(p.duration_value, p.duration_unit)}
													{used > 0 && <span className={s.used}>{used} hồ sơ</span>}
												</span>
											</label>
										</li>
									);
								})}
							</ul>
						</section>
					);
				})}
			</div>
		</Modal>
	);
}
