import { useMemo, useState } from 'react';
import { QrSvg } from '@/assets/icons';
import type { Course } from '@/features/course/types/course.type';
import { DatePicker, FormField, Modal, ModalActions, Toggle } from '@/shared/components';
import { showToast } from '@/shared/utils/feedback';
import { saveRegistrationRound } from '../api/practiceApi';
import type { PracticeProgram } from '../types/practice.type';
import { durationText, groupPrograms, programNameInGroup } from '../utils/programText';
import s from './RoundFormModal.module.css';

const day = (v: string | null) => (v ? v.slice(0, 10) : '');

/**
 * Tạo / sửa 1 ĐỢT ĐĂNG KÝ thực hành GPHN: tên, thời gian nhận đăng ký (hoặc liên tục), công khai
 * trên trang đăng ký, và các chương trình được mở trong đợt (người đăng ký chỉ chọn được các
 * chương trình này). Chương trình đã có người đăng ký trong đợt thì không bỏ chọn được (hồ sơ
 * cần chương trình thuộc đợt của mình).
 */
export function RoundFormModal({
	round,
	programs,
	usedPrograms,
	onClose,
	onSaved,
}: {
	/** null = tạo đợt mới */
	round: Course | null;
	programs: PracticeProgram[];
	/** program_id → số hồ sơ của đợt này đang thuộc chương trình đó */
	usedPrograms: Map<string, number>;
	onClose: () => void;
	onSaved: (saved: Course, isNew: boolean) => void;
}) {
	// Giá trị ban đầu (đợt mới: tên gợi ý theo năm, công khai) — so để biết form có thay đổi chưa lưu
	const [init] = useState(() => ({
		name: round?.name ?? `Đợt đăng ký thực hành GPHN ${new Date().getFullYear()}`,
		rolling: round?.is_rolling ?? false,
		from: day(round?.enrollment_start_date ?? null),
		to: day(round?.enrollment_end_date ?? null),
		isPublic: round?.is_public_registration ?? true,
		programs: [...(round?.program_ids ?? [])].sort().join(),
	}));
	const [name, setName] = useState(init.name);
	const [rolling, setRolling] = useState(init.rolling);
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
		rolling !== init.rolling ||
		from !== init.from ||
		to !== init.to ||
		isPublic !== init.isPublic ||
		[...picked].sort().join() !== init.programs;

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
		if (!name.trim()) return setError('Nhập tên đợt');
		if (!picked.size) return setError('Chọn ít nhất 1 chương trình mở trong đợt');
		if (!rolling && from && to && from > to) return setError('Ngày kết thúc nhận đăng ký phải sau ngày bắt đầu');
		setSaving(true);
		setError('');
		try {
			const saved = await saveRegistrationRound(round?.id ?? null, {
				name: name.trim(),
				is_rolling: rolling,
				enrollment_start_date: rolling ? null : from || null,
				enrollment_end_date: rolling ? null : to || null,
				is_public_registration: isPublic,
				program_ids: [...picked],
			});
			showToast('success', round ? 'Đã lưu đợt đăng ký' : 'Đã tạo đợt đăng ký — in mã QR để học viên đăng ký');
			onSaved(saved, !round);
		} catch (e) {
			setError((e as Error).message || 'Lưu đợt thất bại');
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
					confirmLabel={round ? 'Lưu' : 'Tạo đợt'}
				/>
			}
		>
			{error && <div className={s.error}>{error}</div>}
			<div className={s.grid}>
				<FormField
					label='Tên đợt'
					className={s.full}
				>
					<input
						className={s.input}
						value={name}
						maxLength={255}
						onChange={(e) => setName(e.target.value)}
						placeholder='Đợt đăng ký thực hành GPHN tháng 1/2027'
					/>
				</FormField>
				<FormField label='Nhận đăng ký liên tục (không giới hạn ngày)'>
					<Toggle
						on={rolling}
						onChange={() => setRolling((v) => !v)}
					/>
				</FormField>
				<FormField label='Hiện trên trang đăng ký công khai'>
					<Toggle
						on={isPublic}
						onChange={() => setIsPublic((v) => !v)}
					/>
				</FormField>
				{!rolling && (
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
