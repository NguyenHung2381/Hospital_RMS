import { useCallback, useEffect, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircleSvg, ChevRSvg, WarnSvg } from '@/assets/icons';
import { Toggle } from '@/shared/components';
import { usePermission } from '@/shared/hooks/usePermission';
import { showToast } from '@/shared/utils/feedback';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { formatDateVN } from '../../../shared/utils/formatDate';
import { getCourseTt32, updateCourseTt32, type CourseTt32Info, type DeliveryMode } from '../api/courseApi';
import s from './CourseTt32Strip.module.css';

// Cảnh báo thuộc từng ô của khóa — hiện ngay dưới ô đó, không lặp ở danh sách việc còn thiếu
const COURSE_CODES = new Set(['delivery_mode_missing', 'plan_not_published', 'plan_published_late']);
// Việc thuộc hồ sơ chương trình: câu ngắn + nơi sửa (message đầy đủ ở title)
const PROGRAM_FIX: Record<string, { text: string; to?: string; link?: string }> = {
	notice_not_sent: { text: 'Chưa gửi thông báo cơ sở (Phụ lục IV)', to: '/admin/cme-notices', link: 'Thông báo cơ sở' },
	program_not_issued: {
		text: 'Chương trình chưa thẩm định, ban hành (Phụ lục III)',
		to: '/admin/training-programs',
		link: 'Chương trình đào tạo',
	},
	program_not_published: {
		text: 'Chương trình chưa công khai',
		to: '/admin/training-programs',
		link: 'Chương trình đào tạo',
	},
};

/**
 * Dải "Thông tư 32" ở phần tóm tắt khóa ĐTLT / CTCV: hình thức tổ chức (Điều 4 khoản 1 điểm c —
 * không có lựa chọn thuần trực tuyến), công khai kế hoạch lớp (điểm b, h) và cảnh báo tuân thủ
 * của các chương trình trong khóa. Chỉ cảnh báo, không chặn.
 */
export function CourseTt32Strip({ courseId, collapsed = false }: { courseId: string; collapsed?: boolean }) {
	const canEdit = usePermission().has('courses:update');
	const [info, setInfo] = useState<CourseTt32Info | null>(null);
	const [busy, setBusy] = useState(false);
	const uid = useId();
	// Đang làm việc trong 1 chương trình: dải thu còn 1 dòng tóm tắt (cả khối + 3 dòng cảnh báo đẩy bảng
	// xuống nửa dưới màn hình). Ở danh sách chương trình thì mở sẵn. Đổi chế độ ⇒ về mặc định của chế độ đó.
	const [open, setOpen] = useState(!collapsed);
	const [openFor, setOpenFor] = useState(collapsed);
	if (openFor !== collapsed) {
		setOpenFor(collapsed);
		setOpen(!collapsed);
	}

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
		p.warnings.map((w) => ({ key: `${p.program_id}-${w.code}`, code: w.code, text: w.message })),
	);
	// Cảnh báo cấp khóa (hình thức, kế hoạch) lặp ở mỗi chương trình ⇒ gộp theo nội dung
	const unique = items.filter((w, i) => items.findIndex((x) => x.text === w.text) === i);
	const modeLabel =
		info.delivery_mode === 'in_person'
			? 'Trực tiếp'
			: info.delivery_mode === 'blended'
				? 'Trực tiếp kết hợp trực tuyến'
				: 'chưa chọn hình thức';

	const has = (code: string) => unique.some((w) => w.code === code);
	// Việc còn thiếu của hồ sơ chương trình: cùng 1 việc ở nhiều chương trình gộp 1 dòng
	// ("… · 6 chương trình", tên từng chương trình ở title) — xem toàn khóa không bị dài cả khối
	const programTodos: { code: string; message: string; programs: string[] }[] = [];
	for (const p of info.warnings)
		for (const w of p.warnings) {
			if (COURSE_CODES.has(w.code)) continue;
			// field_out_of_scope: nội dung khác nhau theo lĩnh vực ⇒ gộp theo nội dung
			const key = PROGRAM_FIX[w.code] ? w.code : w.message;
			const g = programTodos.find((x) => x.code === key);
			if (g) g.programs.push(p.program_name);
			else programTodos.push({ code: key, message: w.message, programs: [p.program_name] });
		}
	const manyPrograms = info.warnings.length > 1;
	const startText = info.start_date ? ` (${formatDateVN(info.start_date)})` : '';

	if (!open)
		return (
			<section
				className={`${s.strip} ${s.stripCollapsed}`}
				aria-labelledby={`${uid}-title`}
			>
				<h3
					className={s.title}
					id={`${uid}-title`}
				>
					Thông tư 32
				</h3>
				<span className={s.collapsedText}>
					{modeLabel} · kế hoạch lớp {info.plan_published_at ? 'đã công khai' : 'chưa công khai'}
				</span>
				{unique.length > 0 && (
					<span
						className={s.collapsedWarn}
						title={unique.map((w) => w.text).join('\n')}
					>
						<WarnSvg aria-hidden='true' />
						{unique.length} việc cần bổ sung
					</span>
				)}
				<button
					type='button'
					className={s.toggle}
					aria-expanded={false}
					onClick={() => setOpen(true)}
				>
					{canEdit ? 'Xem & sửa' : 'Xem'}
				</button>
			</section>
		);

	return (
		<section
			className={s.strip}
			aria-labelledby={`${uid}-title`}
		>
			<div className={s.head}>
				<h3
					className={s.title}
					id={`${uid}-title`}
				>
					Thông tư 32
				</h3>
				{unique.length > 0 ? (
					<span className={s.collapsedWarn}>
						<WarnSvg aria-hidden='true' />
						{unique.length} việc cần bổ sung
					</span>
				) : (
					<span className={s.ok}>
						<CheckCircleSvg aria-hidden='true' />
						Đủ yêu cầu
					</span>
				)}
				{collapsed && (
					<button
						type='button'
						className={`${s.toggle} ${s.headEnd}`}
						aria-expanded
						onClick={() => setOpen(false)}
					>
						Thu gọn
					</button>
				)}
			</div>
			{/* 3 cột: 2 ô của khóa (lời nhắc ngay dưới ô) + việc còn thiếu của hồ sơ chương trình */}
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
						className={`${s.select} ${has('delivery_mode_missing') ? s.selectWarn : ''}`}
						value={info.delivery_mode ?? ''}
						disabled={!canEdit || busy}
						aria-describedby={has('delivery_mode_missing') ? `${uid}-mode-hint` : undefined}
						onChange={(e) => save({ delivery_mode: (e.target.value || null) as DeliveryMode | null })}
					>
						<option value=''>Chưa chọn</option>
						<option value='in_person'>Trực tiếp</option>
						<option value='blended'>Trực tiếp kết hợp trực tuyến</option>
					</select>
					{has('delivery_mode_missing') && (
						<span
							className={s.hintWarn}
							id={`${uid}-mode-hint`}
						>
							Cần chọn trước khi tổ chức lớp
						</span>
					)}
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
					{has('plan_not_published') && (
						<span className={s.hintWarn}>Phải công khai trước ngày tổ chức{startText}</span>
					)}
					{has('plan_published_late') && (
						<span className={s.hintWarn}>Công khai muộn — phải trước ngày tổ chức{startText}</span>
					)}
				</div>
				<div className={s.field}>
					<span className={s.fieldLabel}>Hồ sơ chương trình</span>
					{programTodos.length === 0 ? (
						<span className={`${s.value} ${s.ok}`}>
							<CheckCircleSvg aria-hidden='true' />
							Đủ hồ sơ
						</span>
					) : (
						<ul className={s.todos}>
							{programTodos.map((t) => {
								const fix = PROGRAM_FIX[t.code];
								const where =
									t.programs.length > 1
										? `${t.programs.length} chương trình`
										: manyPrograms
											? t.programs[0]
											: null;
								return (
									<li
										key={t.code}
										title={[fix ? fix.text : t.message, ...t.programs.map((n) => `• ${n}`)].join('\n')}
									>
										<WarnSvg aria-hidden='true' />
										<span className={s.todoText}>
											{fix?.text ?? t.message}
											{where && <span className={s.todoProgram}> · {where}</span>}
											{fix?.to && (
												<>
													{' '}
													<Link
														to={fix.to}
														className={s.todoLink}
													>
														{fix.link}
														<ChevRSvg aria-hidden='true' />
													</Link>
												</>
											)}
										</span>
									</li>
								);
							})}
						</ul>
					)}
				</div>
			</div>
		</section>
	);
}
