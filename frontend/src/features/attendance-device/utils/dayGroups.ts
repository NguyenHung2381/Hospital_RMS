import { formatTimeVN, toIsoDate } from '@/shared/utils/formatDate';
import type { DeviceCommand, DevicePunch } from '../types/attendanceDevice.type';

/** Các bản ghi giống nhau trong cùng một ngày (giờ VN) — một dòng trên bảng */
export interface DayGroup<T> {
	key: string;
	/** YYYY-MM-DD */
	day: string;
	items: T[];
}

function groupByDay<T>(rows: T[], at: (r: T) => string, keyOf: (r: T) => unknown[]): DayGroup<T>[] {
	const groups = new Map<string, DayGroup<T>>();
	for (const r of rows) {
		const day = toIsoDate(at(r));
		const key = JSON.stringify([day, ...keyOf(r)]);
		const g = groups.get(key);
		if (g) g.items.push(r);
		else groups.set(key, { key, day, items: [r] });
	}
	// Lệnh xếp theo id, đồng hồ máy chủ có thể nhảy ⇒ gom lại theo ngày để mỗi ngày chỉ một tiêu đề
	return [...groups.values()].sort((a, b) => b.day.localeCompare(a.day));
}

/** Mỗi người (mã trên máy) một dòng cho mỗi kết quả trong ngày, thay vì mỗi lần đặt tay một dòng */
export const groupPunches = (rows: DevicePunch[]) =>
	groupByDay(
		rows,
		(p) => p.punched_at,
		(p) => [p.device_id, p.pin, p.trainee_id, p.result, p.shift_date, p.shift_name, p.course_id, p.seminar_id],
	);

/** Giờ chấm từ sớm đến muộn, kèm số lần chấm trong cùng một phút */
export function punchTimes(items: DevicePunch[]): [time: string, count: number][] {
	const times = new Map<string, number>();
	for (const p of [...items].sort((a, b) => a.punched_at.localeCompare(b.punched_at))) {
		const t = formatTimeVN(p.punched_at);
		times.set(t, (times.get(t) ?? 0) + 1);
	}
	return [...times];
}

/** Tên + các ngón vân tay của một học viên gửi cùng lúc xuống một máy là một dòng. Khác trạng thái thì
 *  tách dòng để lệnh lỗi không bị lẫn; lệnh của cả máy hoặc không rõ học viên đứng riêng. */
export const groupCommands = (rows: DeviceCommand[]) =>
	groupByDay(
		rows,
		(c) => c.created_at,
		(c) =>
			c.trainee_name && ['user_upsert', 'user_delete', 'fp_upsert'].includes(c.kind)
				? [
						c.device_id,
						c.trainee_id,
						c.pin,
						c.kind === 'user_delete',
						c.status,
						c.return_code,
						formatTimeVN(c.created_at),
					]
				: [c.id],
	);

export function commandText(items: DeviceCommand[]): string {
	const [first] = items;
	if (!first.trainee_name) return first.summary;
	if (first.kind === 'user_delete') return 'Xóa khỏi máy';
	const fingers = items.filter((c) => c.kind === 'fp_upsert').map((c) => c.finger ?? '?');
	const parts = [
		items.some((c) => c.kind === 'user_upsert') && 'Gửi mã và tên',
		fingers.length > 0 && `Chép vân tay ngón ${[...new Set(fingers)].sort().join(', ')}`,
	].filter(Boolean);
	return parts.join(' · ') || first.summary;
}
