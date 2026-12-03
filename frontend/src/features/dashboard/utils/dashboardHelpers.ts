import type { BadgeTone } from '@/shared/components/Badge/badgeTone';

export { formatDateVN as formatDate } from '../../../shared/utils/formatDate';

export const STATUS_CONFIG: Record<string, { label: string; tone: BadgeTone }> = {
	draft: { label: 'Bản nháp', tone: 'gray' },
	submitted: { label: 'Chờ thẩm định', tone: 'amber' },
	approved: { label: 'Đã phê duyệt', tone: 'green' },
	rejected: { label: 'Không thông qua', tone: 'red' },
	supplement: { label: 'Yêu cầu bổ sung', tone: 'blue' },
	completed: { label: 'Đã nghiệm thu', tone: 'teal' },
	cancelled: { label: 'Đã hủy', tone: 'gray' },
};

export const STATUS_COLORS: Record<string, string> = {
	draft: '#6B7280',
	submitted: '#B45309',
	approved: '#0A9B4A',
	rejected: '#E24B4A',
	supplement: '#378ADD',
	completed: '#0B7285', // teal — giao diện không dùng tím; hồng dành cho "đang chờ bạn"
	cancelled: '#6B7280',
};

/** Màu lát biểu đồ: mỗi màu ≥ 3:1 với nền trắng (đồ họa mang thông tin — WCAG 1.4.11);
 *  không tím, không magenta (dành cho "đang chờ bạn"). */
export const CHART_COLORS = [
	'#0A9B4A',
	'#1A6ABD',
	'#B45309',
	'#0B7285',
	'#64748B',
	'#0E7490',
	'#C2410C',
	'#4D7C0F',
	'#8A6D00',
	'#1E3A8A',
];

export const APPROVAL_CONFIG: Record<string, { label: string; tone: BadgeTone }> = {
	pending: { label: 'Chờ thẩm định', tone: 'amber' },
	approved: { label: 'Đã thông qua', tone: 'green' },
	rejected: { label: 'Không thông qua', tone: 'red' },
	supplement: { label: 'Yêu cầu bổ sung', tone: 'blue' },
};
