import { useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { myTrainingQuery } from '../../portal/api/meApi';

/**
 * Dữ liệu /me/training (khóa đang học / giảng dạy, lịch 30 ngày tới, khóa đang mở đăng ký) — dùng
 * chung cho cổng học viên và "Khóa học của tôi" cổng nhân viên: 1 cache react-query với trang chủ.
 */
export function useMyTraining() {
	const { data, error: loadError, refetch } = useQuery(myTrainingQuery);
	const reload = useCallback(() => void refetch(), [refetch]);
	useRealtimeUpdate(['course', 'course_enrollment', 'class_session', 'lecturer_assignment'], reload);
	return {
		data: data ?? null,
		error: loadError ? loadError.message || 'Không thể tải dữ liệu khóa học' : '',
		reload,
	};
}
