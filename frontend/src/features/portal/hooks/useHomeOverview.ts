import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { Modules } from '@/shared/hooks/useModules';
import { toIsoDate, todayVN } from '@/shared/utils/formatDate';
import { DISPLAY_STATUS_ORDER } from '../../course/types/course.type';
import { getMyCmeCycle, myTrainingQuery } from '../api/meApi';
import { hospitalTrainingSelfApi, type MyHospitalTraining } from '../api/hospitalTrainingSelfApi';

/** 1 mục trong "Lịch sắp tới" của trang chủ: buổi học, buổi giảng hoặc buổi tập huấn đã đăng ký. */
export interface HomeEvent {
	key: string;
	/** YYYY-MM-DD (giờ VN) */
	date: string;
	start: string | null;
	end: string | null;
	title: string;
	sub: string | null;
	place: string | null;
	kind: 'learning' | 'teaching' | 'hospital';
	to: string;
}

/**
 * Số liệu các phân hệ ngoài NCKH cho trang chủ cổng nhân viên: khóa học + lịch (Đào tạo),
 * chu kỳ tín chỉ CME + tập huấn bệnh viện (Hội nghị & CME). Chỉ gọi API của phân hệ đang bật;
 * một API lỗi không làm hỏng các khối khác (khối đó tự ẩn).
 */
export function useHomeOverview(mods: Pick<Modules, 'training' | 'seminar'>) {
	// Query lỗi thì data rỗng ⇒ khối đó tự ẩn; phân hệ tắt thì không gọi (isLoading = false).
	// staleTime 0: mỗi lần vào trang chủ vẫn tải mới (đăng ký / hủy ở trang khác phải hiện ngay),
	// nhưng hiện cache tức thì; "Khóa học của tôi" mở ngay sau đó dùng lại bản vừa tải.
	const t = useQuery({ ...myTrainingQuery, enabled: mods.training, staleTime: 0 });
	const c = useQuery({ queryKey: ['me', 'cme-cycle'], queryFn: getMyCmeCycle, enabled: mods.seminar, staleTime: 0 });
	const h = useQuery({
		queryKey: ['me', 'hospital-trainings'],
		queryFn: hospitalTrainingSelfApi.list,
		enabled: mods.seminar,
		staleTime: 0,
	});
	const loading = t.isLoading || c.isLoading || h.isLoading;
	// Phân hệ vừa bị tắt: bỏ dữ liệu cache cũ, như trước đây đặt về rỗng
	const training = mods.training ? t.data : undefined;
	const cycle = mods.seminar ? c.data : undefined;
	const hospital = useMemo<MyHospitalTraining[]>(() => (mods.seminar ? (h.data ?? []) : []), [mods.seminar, h.data]);

	return useMemo(() => {
		const today = todayVN();

		const events: HomeEvent[] = [];
		for (const s of training?.upcoming_sessions ?? []) {
			const date = toIsoDate(s.session_date);
			if (!date || date < today) continue;
			events.push({
				key: `s-${s.id}`,
				date,
				start: s.start_time,
				end: s.end_time,
				title: s.subject_name || s.course_name,
				sub: s.subject_name ? s.course_name : null,
				place: s.room,
				kind: s.my_role === 'teaching' ? 'teaching' : 'learning',
				to: `/user/khoa-hoc/${encodeURIComponent(s.course_id)}`,
			});
		}
		for (const h of hospital) {
			const date = toIsoDate(h.start_date);
			if (!h.registered || !date || date < today) continue;
			events.push({
				key: `h-${h.id}`,
				date,
				start: h.start_time,
				end: h.end_time,
				title: h.title,
				sub: h.organizer_department_name,
				place: h.location,
				kind: 'hospital',
				to: '/user/tap-huan',
			});
		}
		events.sort((a, b) => a.date.localeCompare(b.date) || (a.start ?? '').localeCompare(b.start ?? ''));

		// Khóa đang theo: đang học trước, rồi sắp khai giảng / đang mở; khóa xong xếp sau
		const courses = [...(training?.enrolled ?? [])].sort(
			(a, b) => DISPLAY_STATUS_ORDER[a.display_status] - DISPLAY_STATUS_ORDER[b.display_status],
		);
		const activeCourses = courses.filter((c) => c.display_status !== 'completed' && c.display_status !== 'cancelled');

		const openHospital = hospital.filter((h) => h.can_register && !h.registered);

		return {
			loading,
			cycle: cycle ?? null,
			events,
			courses,
			activeCourses,
			openCourses: training?.open_courses ?? [],
			openHospital,
			teachingCount: training?.teaching.length ?? 0,
		};
	}, [loading, training, cycle, hospital]);
}
