import { useState } from 'react';
import { ChevDSvg } from '@/assets/icons';
import type { PracticeProgram } from '../types/practice.type';
import { groupPrograms, programNameInGroup, programShortName, programTinyName } from '../utils/programText';
import s from './OpenProgramsCell.module.css';

type Item = Pick<PracticeProgram, 'id' | 'code' | 'name'>;
// Ít chương trình thì ghi thẳng tên; nhiều thì tóm theo nhóm ngành nghề
const INLINE_MAX = 4;

/**
 * Ô "Chương trình mở" của 1 đợt đăng ký. Mặc định THU GỌN:
 *   ≤4 chương trình ⇒ nhãn tên ngắn;
 *   nhiều hơn ⇒ "12 chương trình" + nhãn từng nhóm ngành nghề kèm số (Bác sĩ 4, Kỹ thuật y 4…);
 *   "Chi tiết" mở khung liệt kê theo nhóm, "Thu gọn" đóng lại.
 */
export function OpenProgramsCell({ programs }: { programs: Item[] }) {
	const [open, setOpen] = useState(false);
	if (!programs.length) return <span className={s.warn}>Chưa mở chương trình nào</span>;
	const tip = (p: Item) => `${p.name}${p.code ? ` (${p.code})` : ''}`;

	if (programs.length <= INLINE_MAX)
		return (
			<div className={s.pills}>
				{programs.map((p) => (
					<span
						key={p.id}
						className={s.pill}
						title={tip(p)}
					>
						{programTinyName(p.name)}
					</span>
				))}
			</div>
		);

	const groups = groupPrograms(programs);
	return (
		<div className={s.wrap}>
			<div className={s.head}>
				<span className={s.total}>
					<b>{programs.length}</b> chương trình
				</span>
				<button
					type='button'
					className={`${s.toggle} ${open ? s.toggleOpen : ''}`}
					aria-expanded={open}
					onClick={() => setOpen((v) => !v)}
				>
					{open ? 'Thu gọn' : 'Chi tiết'}
					<ChevDSvg aria-hidden='true' />
				</button>
			</div>

			{open ? (
				<div className={s.panel}>
					{groups.map((g) => (
						<div
							key={g.key}
							className={s.groupRow}
						>
							<div className={s.groupTitle}>
								{g.label}
								<span className={s.count}>{g.items.length}</span>
							</div>
							<div className={s.names}>
								{g.items.map((p) => (
									<span
										key={p.id}
										className={s.name}
										title={tip(p)}
									>
										{programNameInGroup(p.name, g.key)}
									</span>
								))}
							</div>
						</div>
					))}
				</div>
			) : (
				<div className={s.pills}>
					{groups.map((g) => (
						<span
							key={g.key}
							className={`${s.pill} ${s.pillCount}`}
							title={g.items.map((p) => programShortName(p.name)).join('\n')}
						>
							{g.label}
							<span className={s.count}>{g.items.length}</span>
						</span>
					))}
				</div>
			)}
		</div>
	);
}
