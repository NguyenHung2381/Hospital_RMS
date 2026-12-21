import type { PublicProgram } from '../api/publicApi';

// Khóa ĐTLT / CTCV: nhãn ngắn báo đăng ký sẽ vào lớp hay vào danh sách chờ khóa sau.
// Lớp đầy: nội viện vào danh sách chờ đợt sau; ngoại viện (cổng công khai) không đăng ký được.
export const classBadge = (p: PublicProgram, external: boolean): { text: string; full: boolean } | null => {
	if (!p.class_rule) return null;
	if (p.class_max != null && p.class_approved >= p.class_max)
		return { text: external ? 'Lớp đã đủ sĩ số' : 'Lớp đã đủ · vào danh sách chờ', full: true };
	if (p.class_approved < p.class_min) return { text: `Đang gom lớp ${p.class_approved}/${p.class_min}`, full: false };
	return p.class_max != null ? { text: `Còn ${p.class_max - p.class_approved} chỗ`, full: false } : null;
};
