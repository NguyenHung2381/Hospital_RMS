import { useCallback, useEffect, useState } from 'react';
import { getDepartmentOptions } from '@/features/department/api/departmentApi';
import { useRealtimeUpdate } from '@/layouts/hooks/useRealtime';
import { useAsyncAction } from '@/shared/hooks/useAsyncAction';
import { useServerList } from '@/shared/hooks/useServerList';
import { showToast } from '@/shared/utils/feedback';
import {
	createPracticeMentor,
	deletePracticeMentor,
	getPracticeMentors,
	updatePracticeMentor,
} from '../api/mentorApi';
import type { MentorIssue, PracticeMentor, PracticeMentorFormData } from '../types/mentor.type';

export type DeptOption = { id: string; name: string };

/** Tab "Người hướng dẫn thực hành": danh sách phân trang phía server + lọc khoa / vấn đề + thêm / sửa / bỏ. */
export function usePracticeMentors() {
	const [departmentId, setDepartmentId] = useState('');
	const [issue, setIssue] = useState<MentorIssue>('');
	const [maxLoad, setMaxLoad] = useState<number | null>(null);
	const [departments, setDepartments] = useState<DeptOption[]>([]);
	const list = useServerList<PracticeMentor, Awaited<ReturnType<typeof getPracticeMentors>>>({
		load: (q) => getPracticeMentors({ ...q, department_id: departmentId, issue }),
		loadError: 'Không thể tải danh sách người hướng dẫn',
		filters: [departmentId, issue],
		onLoaded: (res) => setMaxLoad(res.max_load),
	});
	const { refreshData, setPage } = list;
	useRealtimeUpdate(['practice_mentor', 'staff_license'], refreshData);

	useEffect(() => {
		getDepartmentOptions<DeptOption>()
			.then(setDepartments)
			.catch(() => {});
	}, []);

	const { loading, run } = useAsyncAction();

	/** Lưu thêm / sửa; trả true khi thành công (modal tự đóng). */
	const save = useCallback(
		async (form: PracticeMentorFormData, editing: PracticeMentor | null) =>
			(await run(async () => {
				const saved = editing
					? await updatePracticeMentor(editing.user_id, form)
					: await createPracticeMentor(form);
				showToast('success', `${editing ? 'Đã cập nhật' : 'Đã thêm'} người hướng dẫn "${saved.full_name}"`);
				refreshData();
				return true;
			}, 'Lưu thất bại')) ?? false,
		[run, refreshData],
	);

	const remove = useCallback(
		async (m: PracticeMentor) => {
			await deletePracticeMentor(m.user_id);
			showToast('success', `Đã bỏ "${m.full_name}" khỏi danh sách người hướng dẫn`);
			refreshData();
		},
		[refreshData],
	);

	return {
		...list,
		loading,
		departmentId,
		issue,
		maxLoad,
		departments,
		setDepartmentId: (v: string) => {
			setDepartmentId(v);
			setPage(1);
		},
		setIssue: (v: MentorIssue) => {
			setIssue(v);
			setPage(1);
		},
		save,
		remove,
	};
}
