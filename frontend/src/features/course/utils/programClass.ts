import { formatDateRange } from '@/shared/utils';
import type { CourseProgramLink, ProgramClass } from '../types/course.type';

export interface ProgramClassStatus {
	/** Nhãn ngắn: "Đã mở lớp" / "Đủ sĩ số, chờ mở" / "Chưa mở lớp" */
	label: string;
	/** Dòng phụ về sĩ số, vd "3/10 học viên tối thiểu" */
	detail: string;
	tone: 'green' | 'amber' | 'gray';
}

/** Các lớp của chương trình (dữ liệu cũ chưa có `classes` ⇒ coi như 1 lớp). */
export const classesOf = (l: CourseProgramLink): ProgramClass[] =>
	l.classes?.length
		? l.classes
		: [
				{
					id: l.class_id ?? l.id,
					class_no: 1,
					class_opened_at: l.class_opened_at,
					class_start: l.class_start,
					class_end: l.class_end,
					class_approved: l.class_approved,
				},
			];

/** Tên lớp: "ĐD01" khi chương trình chỉ 1 lớp, "ĐD01 · Lớp 2" khi có nhiều lớp. */
export const classLabel = (l: CourseProgramLink, k?: ProgramClass) => {
	const name = l.program_code ?? l.program_name;
	return k && classesOf(l).length > 1 ? `${name} · Lớp ${k.class_no}` : name;
};

/** Lớp của 1 học viên (class_id NULL = lớp 1). */
export const classOfEnrollment = (l: CourseProgramLink, classId: string | null | undefined) => {
	const all = classesOf(l);
	return all.find((k) => k.id === classId) ?? all[0];
};

/** Mọi lớp của chương trình đã đủ sĩ số tối đa (chương trình có giới hạn). */
export const allClassesFull = (l: CourseProgramLink) =>
	l.class_rule && l.class_max != null && classesOf(l).every((k) => k.class_approved >= (l.class_max ?? 0));

/** Trạng thái lớp (khóa ĐTLT / CTCV: mỗi chương trình là 1 lớp, đủ sĩ số tối thiểu thì mở lớp).
 *  Chương trình nhiều lớp: đếm lớp đã mở / tổng số lớp. */
export const programClassStatus = (l: CourseProgramLink): ProgramClassStatus | null => {
	if (!l.class_rule) return null;
	const max = l.class_max != null ? ` · tối đa ${l.class_max}` : '';
	const all = classesOf(l);
	if (all.length > 1) {
		const opened = all.filter((k) => k.class_opened_at).length;
		const total = all.reduce((n, k) => n + k.class_approved, 0);
		return {
			label: `${all.length} lớp · ${opened} đã mở`,
			detail: `${total} học viên${max}/lớp`,
			tone: opened === all.length ? 'green' : opened ? 'amber' : 'gray',
		};
	}
	if (l.class_opened_at) return { label: 'Đã mở lớp', detail: `${l.class_approved} học viên${max}`, tone: 'green' };
	const detail = `${l.class_approved}/${l.class_min} học viên tối thiểu`;
	if (l.class_approved >= l.class_min) return { label: 'Đủ sĩ số, chờ mở', detail, tone: 'amber' };
	return { label: 'Chưa mở lớp', detail, tone: 'gray' };
};

/** "Từ 16/11/2026" thay cho "16/11/2026 → ?" khi lớp chưa đặt ngày kết thúc. */
export const programDates = (l: CourseProgramLink) => formatDateRange(l.class_start, l.class_end);
