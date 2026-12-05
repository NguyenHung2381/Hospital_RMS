import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { courseTuitionApi } from '../../tuition/api/tuitionApi';
import type { TuitionItem } from '../../tuition/types/tuition.type';
import { getGradebook } from '../api/courseApi';
import type { GradeRules, GradebookRow } from '../types/course.type';

/** Mức nguy cơ chuyên cần: 'over' = đã vắng quá ngưỡng, 'near' = đã dùng ≥ 70% số vắng cho phép. */
export type AttendanceRisk = 'over' | 'near' | null;

export interface EnrollmentLearning {
	grade: GradebookRow | null;
	tuition: TuitionItem | null;
	risk: AttendanceRisk;
}

const NEAR_SHARE = 0.7;

/** Phần (LT / TH) vắng tệ nhất so với ngưỡng của phần đó. */
export const attendanceRisk = (row: GradebookRow, rules: GradeRules): AttendanceRisk => {
	let risk: AttendanceRisk = null;
	for (const [part, max] of [
		['theory', rules.theoryMaxAbsentPct],
		['practice', rules.practiceMaxAbsentPct],
	] as const) {
		const r = row.computed[part];
		if (!r.applies || r.absentPct == null) continue;
		if (r.attendanceOk === false) return 'over';
		if (r.absentPct > 0 && r.absentPct >= max * NEAR_SHARE) risk = 'near';
	}
	return risk;
};

/**
 * Tình hình học của học viên đã duyệt trong khóa: chuyên cần, điểm, kết quả, chứng chỉ (bảng điểm)
 * và học phí — dùng lại API của tab "Kết quả & chứng chỉ" và "Học phí" (cùng quyền courses:read).
 * enabled = đang xem nhóm có người đã duyệt; khóa GPHN không có bảng điểm chung.
 */
export function useEnrollmentLearning(
	courseId: string | undefined,
	{ grades, tuition }: { grades: boolean; tuition: boolean },
) {
	const gradebook = useQuery({
		queryKey: ['course-gradebook', courseId],
		queryFn: () => getGradebook(courseId as string),
		enabled: !!courseId && grades,
		staleTime: 30_000,
	});
	const fees = useQuery({
		queryKey: ['course-tuition', courseId],
		queryFn: () => courseTuitionApi.list(courseId as string),
		enabled: !!courseId && tuition,
		staleTime: 30_000,
	});
	useRealtimeUpdate(['grade', 'certificate', 'attendance', 'course_enrollment'], () => {
		if (grades) void gradebook.refetch();
	});
	useRealtimeUpdate(['tuition', 'course_enrollment'], () => {
		if (tuition) void fees.refetch();
	});

	const book = grades ? gradebook.data : undefined;
	const feeList = tuition ? fees.data : undefined;
	const byId = useMemo(() => {
		const map = new Map<string, EnrollmentLearning>();
		for (const row of book?.rows ?? [])
			map.set(row.enrollment_id, { grade: row, tuition: null, risk: attendanceRisk(row, book!.rules) });
		for (const item of feeList ?? []) {
			const cur = map.get(item.enrollment_id);
			if (cur) cur.tuition = item;
			else map.set(item.enrollment_id, { grade: null, tuition: item, risk: null });
		}
		return map;
	}, [book, feeList]);

	return {
		byId,
		rules: gradebook.data?.rules ?? null,
		loading: (grades && gradebook.isLoading) || (tuition && fees.isLoading),
		error: (grades && gradebook.isError) || (tuition && fees.isError),
	};
}
