import { useEffect, useMemo, useState } from 'react';
import type { Modules } from '@/shared/hooks/useModules';
import { toIsoDate, todayVN } from '@/shared/utils/formatDate';
import { DISPLAY_STATUS_ORDER } from '../../course/types/course.type';
import { getMyCme, getMyTraining, type MyCme, type MyTraining } from '../api/meApi';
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
	const [training, setTraining] = useState<MyTraining | null>(null);
	const [cme, setCme] = useState<MyCme | null>(null);
	const [hospital, setHospital] = useState<MyHospitalTraining[]>([]);
	const [loading, setLoading] = useState(true);

	useEffect(() => {
		let alive = true;
		void Promise.allSettled([
			mods.training ? getMyTraining() : Promise.resolve(null),
			mods.seminar ? getMyCme('all') : Promise.resolve(null),
			mods.seminar ? hospitalTrainingSelfApi.list() : Promise.resolve([]),
		]).then(([t, c, h]) => {
			if (!alive) return;
			setTraining(t.status === 'fulfilled' ? t.value : null);
			setCme(c.status === 'fulfilled' ? c.value : null);
			setHospital(h.status === 'fulfilled' ? (h.value ?? []) : []);
			setLoading(false);
		});
		return () => {
			alive = false;
		};
	}, [mods.training, mods.seminar]);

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
			cycle: cme?.cycle ?? null,
			events,
			courses,
			activeCourses,
			openCourses: training?.open_courses ?? [],
			openHospital,
			teachingCount: training?.teaching.length ?? 0,
		};
	}, [loading, training, cme, hospital]);
}
