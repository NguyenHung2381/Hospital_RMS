import { useCallback, useEffect, useState } from 'react';
import { Toggle } from '@/shared/components';
import { usePermission } from '@/shared/hooks/usePermission';
import { showToast } from '@/shared/utils/feedback';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { formatDateVN } from '../../../shared/utils/formatDate';
import { getCourseTt32, updateCourseTt32, type CourseTt32Info, type DeliveryMode } from '../api/courseApi';
import s from './CourseTt32Strip.module.css';

/**
 * Dải "Thông tư 32" ở phần tóm tắt khóa ĐTLT / CTCV: hình thức tổ chức (Điều 4 khoản 1 điểm c —
 * không có lựa chọn thuần trực tuyến), công khai kế hoạch lớp (điểm b, h) và cảnh báo tuân thủ
 * của các chương trình trong khóa. Chỉ cảnh báo, không chặn.
 */
export function CourseTt32Strip({ courseId }: { courseId: string }) {
	const canEdit = usePermission().has('courses:update');
	const [info, setInfo] = useState<CourseTt32Info | null>(null);
	const [busy, setBusy] = useState(false);

	const load = useCallback(
		() =>
			getCourseTt32(courseId)
				.then(setInfo)
				.catch(() => setInfo(null)),
		[courseId],
	);
	useEffect(() => {
		load();
	}, [load]);
	useRealtimeUpdate(['course', 'training_program', 'cme_notice'], load);

	if (!info) return null;

	const save = async (data: { delivery_mode?: DeliveryMode | null; plan_published?: boolean }) => {
		setBusy(true);
		try {
			setInfo(await updateCourseTt32(courseId, data));
		} catch (err) {
			showToast('error', err instanceof Error ? err.message : 'Lưu thất bại');
		} finally {
			setBusy(false);
		}
	};

	const items = info.warnings.flatMap((p) =>
		p.warnings.map((w) => ({ key: `${p.program_id}-${w.code}`, text: w.message })),
	);
	// Cảnh báo cấp khóa (hình thức, kế hoạch) lặp ở mỗi chương trình ⇒ gộp theo nội dung
	const unique = items.filter((w, i) => items.findIndex((x) => x.text === w.text) === i);

	return (
		<div className={s.strip}>
			<div className={s.controls}>
				<span className={s.label}>Thông tư 32</span>
				<label className={s.field}>
					<span>Hình thức</span>
					<select
						className={s.select}
						value={info.delivery_mode ?? ''}
						disabled={!canEdit || busy}
						onChange={(e) => save({ delivery_mode: (e.target.value || null) as DeliveryMode | null })}
					>
						<option value=''>Chưa chọn</option>
						<option value='in_person'>Trực tiếp</option>
						<option value='blended'>Trực tiếp kết hợp trực tuyến</option>
					</select>
				</label>
				<div className={s.field}>
					<Toggle
						on={!!info.plan_published_at}
						onChange={() => save({ plan_published: !info.plan_published_at })}
						disabled={!canEdit || busy}
						label='Công khai kế hoạch lớp'
					/>
					<span>
						{info.plan_published_at
							? `Kế hoạch đã công khai ngày ${formatDateVN(info.plan_published_at)}`
							: 'Kế hoạch chưa công khai'}
					</span>
				</div>
			</div>
			{unique.length > 0 && (
				<ul className={s.warnings}>
					{unique.map((w) => (
						<li key={w.key}>{w.text}</li>
					))}
				</ul>
			)}
		</div>
	);
}
