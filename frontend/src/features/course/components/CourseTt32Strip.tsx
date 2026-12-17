import { useCallback, useEffect, useId, useState } from 'react';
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
	const uid = useId();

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
		<section
			className={s.strip}
			aria-labelledby={`${uid}-title`}
		>
			<h3
				className={s.title}
				id={`${uid}-title`}
			>
				Thông tư 32
			</h3>
			{/* Lưới ô "nhãn trên – giá trị dưới": đủ rộng thì nằm 1 hàng, hẹp thì xuống dòng từng ô */}
			<div className={s.grid}>
				<div className={s.field}>
					<label
						className={s.fieldLabel}
						htmlFor={`${uid}-mode`}
					>
						Hình thức tổ chức
					</label>
					<select
						id={`${uid}-mode`}
						className={s.select}
						value={info.delivery_mode ?? ''}
						disabled={!canEdit || busy}
						onChange={(e) => save({ delivery_mode: (e.target.value || null) as DeliveryMode | null })}
					>
						<option value=''>Chưa chọn</option>
						<option value='in_person'>Trực tiếp</option>
						<option value='blended'>Trực tiếp kết hợp trực tuyến</option>
					</select>
				</div>
				<div className={s.field}>
					<span className={s.fieldLabel}>Kế hoạch lớp</span>
					<div className={s.value}>
						<Toggle
							on={!!info.plan_published_at}
							onChange={() => save({ plan_published: !info.plan_published_at })}
							disabled={!canEdit || busy}
							label='Công khai kế hoạch lớp'
						/>
						<span className={s.valueText}>
							{info.plan_published_at
								? `Đã công khai ngày ${formatDateVN(info.plan_published_at)}`
								: 'Chưa công khai'}
						</span>
					</div>
				</div>
			</div>
			{unique.length > 0 && (
				<ul className={s.warnings}>
					{unique.map((w) => (
						<li key={w.key}>{w.text}</li>
					))}
				</ul>
			)}
		</section>
	);
}
