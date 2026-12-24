import { completePracticeEarly } from '@/features/course/api/courseApi';
import { confirmDialog } from '@/shared/components';
import { showToast } from '@/shared/utils/feedback';
import { segmentName, type BarSegment } from './segment';

/** Đã học xong ít nhất 1 vòng (đạt, hoặc đang chờ đánh giá) ⇒ hiện nút "Hoàn thành sớm". */
export const canCompleteEarly = (segments: BarSegment[]) =>
	segments.some((g) => g.phase === 'passed' || g.phase === 'awaiting');

/** Học xong một phần các vòng rồi nghỉ: hỏi lại rồi chốt hồ sơ. Trả true nếu đã hoàn thành. */
export async function completeEarly(enrollmentId: string, name: string, segments: BarSegment[]): Promise<boolean> {
	const awaiting = segments.find((g) => g.phase === 'awaiting');
	if (awaiting) {
		showToast('info', `Vòng ${segmentName(awaiting)} chưa có kết quả — nhập kết quả vòng này trước`);
		return false;
	}
	const rest = segments.filter((g) => g.phase !== 'passed' && g.phase !== 'failed');
	const ok = await confirmDialog({
		title: 'Hoàn thành sớm?',
		message:
			`${name} sẽ được ghi "Hoàn thành" theo ngày kết thúc của vòng cuối đã học.` +
			(rest.length ? ` ${rest.length} vòng chưa học xong sẽ bị XÓA khỏi hồ sơ: ${rest.map(segmentName).join(', ')}.` : ''),
		confirmLabel: 'Hoàn thành',
		tone: rest.length ? 'danger' : undefined,
	});
	if (!ok) return false;
	try {
		await completePracticeEarly(enrollmentId);
		showToast('success', `Đã ghi hoàn thành cho ${name}`);
		return true;
	} catch (e) {
		showToast('error', (e as Error).message || 'Không hoàn thành được hồ sơ');
		return false;
	}
}
