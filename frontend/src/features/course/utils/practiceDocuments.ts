import { fileSlug, saveBlob } from '@/shared/utils/saveBlob';
import { showToast } from '@/shared/utils/feedback';
import {
	downloadPracticeDocument,
	exportPracticeBook,
	PER_ROTATION_DOCUMENTS,
	type PracticeDocumentType,
} from '../api/courseApi';

/** Xuất sổ thực hành GPHN của khóa ra Excel (bố cục sổ cũ). */
export const savePracticeBook = async (courseId: string, courseName: string) => {
	try {
		saveBlob(await exportPracticeBook(courseId), `so-thuc-hanh_${fileSlug(courseName)}.xlsx`);
	} catch (err) {
		showToast('error', err instanceof Error ? err.message : 'Không xuất được sổ thực hành');
	}
};

/** Số vòng đặt ở tên file — cùng cách đếm với backend (practiceDocumentService.rotationNo). */
export const rotationNo = (rows: { result?: string; phase?: string }[], index: number) =>
	rows.slice(0, index).filter((r) => r.result !== 'fail' && r.phase !== 'failed').length + 1;

/** Tải giấy tờ "mỗi vòng 1 tờ" của các vòng đã chọn — ghép 1 file Word, mỗi vòng 1 trang. */
export const savePracticeDocumentFor = async (
	enrollmentId: string,
	type: PracticeDocumentType,
	who: string,
	rotationIds: string[],
	sign = false,
) => {
	try {
		const blob = await downloadPracticeDocument(enrollmentId, type, rotationIds, sign);
		saveBlob(blob, `${type}_${fileSlug(who)}_${rotationIds.length}-khoa${sign ? '_ky-so' : ''}.docx`);
		if (sign) showToast('success', 'Đã tải giấy tờ có chữ ký số');
	} catch (err) {
		showToast('error', err instanceof Error ? err.message : 'Không tạo được giấy tờ');
	}
};

/** Tải 1 giấy tờ thực hành và lưu về máy (tên file theo mã thực hành / tên học viên). */
export const savePracticeDocument = async (
	enrollmentId: string,
	type: PracticeDocumentType,
	who: string,
	rotation?: { id: string; label: string; no: number },
	sign = false,
) => {
	try {
		const zip = PER_ROTATION_DOCUMENTS.includes(type) && !rotation;
		// Gói .zip nhiều tờ không ký được — tải bản thường
		const signNow = sign && !zip;
		const blob = await downloadPracticeDocument(enrollmentId, type, rotation?.id, signNow);
		const suffix = rotation ? `_${String(rotation.no).padStart(2, '0')}_${fileSlug(rotation.label)}` : '';
		saveBlob(blob, `${type}_${fileSlug(who)}${suffix}${signNow ? '_ky-so' : ''}.${zip ? 'zip' : 'docx'}`);
		if (signNow) showToast('success', 'Đã tải giấy tờ có chữ ký số');
	} catch (err) {
		showToast('error', err instanceof Error ? err.message : 'Không tạo được giấy tờ');
	}
};
