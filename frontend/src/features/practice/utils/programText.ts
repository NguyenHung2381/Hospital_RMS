import type { PracticeProgramRound } from '../types/practice.type';

const UNIT: Record<string, string> = { day: 'ngày', week: 'tuần', month: 'tháng' };

/** "Thực hành giấy phép hành nghề Bác sĩ y khoa" → "Bác sĩ y khoa" (mọi chương trình cùng tiền tố). */
export const programShortName = (name: string) => {
	const rest = name.replace(/^\s*thực hành\s+(cấp\s+)?giấy phép hành nghề\s+/i, '').trim();
	return rest ? rest.charAt(0).toLocaleUpperCase('vi') + rest.slice(1) : name;
};

/** 12 + 'month' → "12 tháng"; 1.5 → "1,5 tháng". */
export const durationText = (value: number | null, unit: string | null) =>
	value == null ? null : `${String(value).replace('.', ',')} ${UNIT[unit ?? 'month'] ?? unit ?? ''}`.trim();

/** Các vòng nối bằng mũi tên: "Hồi sức cấp cứu 3 tháng → Nội khoa 1 tháng → …". */
export const roundsText = (rounds: PracticeProgramRound[]) =>
	rounds.map((r) => [r.title, durationText(r.duration_value, r.duration_unit)].filter(Boolean).join(' ')).join(' → ');

// ─── Lịch dự kiến (xem trước khi thêm học viên) — cùng cách tính rotationPlanner.endOf ───
const DAY_MS = 86_400_000;
const toUtc = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
const ymd = (d: Date) => d.toISOString().slice(0, 10);
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY_MS);
const addMonths = (d: Date, n: number) => {
	const r = new Date(d);
	const day = r.getUTCDate();
	r.setUTCDate(1);
	r.setUTCMonth(r.getUTCMonth() + n);
	const last = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
	r.setUTCDate(Math.min(day, last));
	return r;
};

/** Ngày kết thúc (tính cả ngày đầu): 16/06 + 3 tháng → 15/09; 1,5 tháng = 1 tháng + 15 ngày. */
export const endOf = (start: string, value: number, unit: string | null) => {
	const s = toUtc(start);
	if (!unit || unit === 'month') {
		const whole = Math.floor(value);
		return ymd(addDays(addDays(addMonths(s, whole), Math.round((value - whole) * 30)), -1));
	}
	const days = Math.max(1, Math.round(value * (unit === 'week' ? 7 : 1)));
	return ymd(addDays(s, days - 1));
};

/** Xếp nối tiếp các vòng mẫu từ ngày bắt đầu — vòng thiếu thời lượng thì dừng. */
export const planPreview = (rounds: PracticeProgramRound[], start: string) => {
	const out: { round: PracticeProgramRound; start: string; end: string }[] = [];
	let cursor = start;
	for (const r of rounds) {
		if (!r.duration_value) break;
		const end = endOf(cursor, r.duration_value, r.duration_unit);
		out.push({ round: r, start: cursor, end });
		cursor = ymd(addDays(toUtc(end), 1));
	}
	return out;
};

// ─── Nhóm ngành nghề theo mã chương trình (GPHN_BS_1, GPHN_DTH_2, GPHN_KTVXN_1…) ───
const GROUPS: { key: string; label: string; test: RegExp }[] = [
	{ key: 'bs', label: 'Bác sĩ', test: /^GPHN_BS_/i },
	{ key: 'ys', label: 'Y sĩ', test: /^GPHN_YS_/i },
	{ key: 'dd', label: 'Điều dưỡng · Hộ sinh', test: /^GPHN_(DTH|HS)_/i },
	{ key: 'ktv', label: 'Kỹ thuật y', test: /^GPHN_KTV/i },
	{ key: 'dinh', label: 'Dinh dưỡng', test: /^GPHN_DD_/i },
];
export const OTHER_GROUP = { key: 'other', label: 'Khác' };

/** Nhóm ngành nghề của 1 chương trình (theo mã). */
export const programGroup = (code: string | null) => GROUPS.find((g) => code && g.test.test(code)) ?? OTHER_GROUP;

/** Gom chương trình theo nhóm ngành nghề, giữ thứ tự nhóm cố định. */
export const groupPrograms = <T extends { code: string | null }>(list: T[]) => {
	const order = [...GROUPS, OTHER_GROUP];
	const map = new Map<string, T[]>();
	list.forEach((p) => {
		const g = programGroup(p.code).key;
		if (!map.has(g)) map.set(g, []);
		map.get(g)!.push(p);
	});
	return order.filter((g) => map.has(g.key)).map((g) => ({ key: g.key, label: g.label, items: map.get(g.key)! }));
};

/** Tên rất ngắn cho nhãn nhỏ: "Kỹ thuật y (xét nghiệm y học) về Hồi sức cấp cứu" → "KTY xét nghiệm (HSCC)". */
export const programTinyName = (name: string) =>
	programShortName(name)
		.replace(/^Kỹ thuật y \((.+?)\)/i, (_, x: string) => `KTY ${x.replace(/\s+y học$/i, '')}`)
		.replace(/\s*về Hồi sức cấp cứu$/i, ' (HSCC)')
		.trim();

/** Tên trong 1 nhóm ngành nghề — bỏ phần tên nhóm lặp lại: nhóm Bác sĩ "Bác sĩ y khoa" → "Y khoa",
 *  "Bác sĩ về Hồi sức cấp cứu" → "Hồi sức cấp cứu"; nhóm Kỹ thuật y "KTY xét nghiệm (HSCC)" → "Xét nghiệm (HSCC)". */
export const programNameInGroup = (name: string, groupKey: string) => {
	const tiny = programTinyName(name);
	const prefix = { bs: /^Bác sĩ\s*/i, ys: /^Y sĩ\s*/i, ktv: /^KTY\s*/i }[groupKey];
	if (!prefix) return tiny;
	const rest = tiny
		.replace(prefix, '')
		.replace(/^\(HSCC\)$/, 'Hồi sức cấp cứu')
		.trim();
	return rest ? rest.charAt(0).toLocaleUpperCase('vi') + rest.slice(1) : tiny;
};
