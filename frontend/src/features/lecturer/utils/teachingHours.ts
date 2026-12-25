import type { TeachingHoursRow } from '../types/lecturer.type';

export interface LecturerHours {
	id: string;
	name: string;
	staff_number: number | null;
	is_external: boolean;
	taught: number;
	planned: number;
	courses: TeachingHoursRow[];
}

// Cộng số lẻ (chia đều buổi nhiều giảng viên) không để dư kiểu 45,970000000000006
const add = (a: number, b: number) => Math.round((a + b) * 100) / 100;

/** Dòng giảng viên × khóa → mỗi giảng viên 1 dòng kèm các khóa, người nhiều tiết đã dạy lên trước. */
export const groupTeachingHours = (rows: TeachingHoursRow[]): LecturerHours[] => {
	const byId = new Map<string, LecturerHours>();
	for (const r of rows) {
		const l = byId.get(r.lecturer_id) ?? {
			id: r.lecturer_id,
			name: r.lecturer_name,
			staff_number: r.staff_number,
			is_external: r.is_external,
			taught: 0,
			planned: 0,
			courses: [],
		};
		l.taught = add(l.taught, r.taught_hours);
		l.planned = add(l.planned, r.planned_hours);
		l.courses.push(r);
		byId.set(r.lecturer_id, l);
	}
	return [...byId.values()].sort(
		(a, b) => b.taught - a.taught || b.planned - a.planned || a.name.localeCompare(b.name, 'vi'),
	);
};
