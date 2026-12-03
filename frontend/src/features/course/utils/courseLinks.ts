/** Mở tab Học viên của khóa, lọc sẵn nhóm Chờ duyệt.
 *  Có programId (khóa nhiều chương trình) ⇒ mở đúng chương trình của đơn; không có ⇒ toàn khóa
 *  (có ?tab= nên trang chi tiết bỏ qua danh sách chương trình). Khóa 1 chương trình bỏ qua ?program=. */
export const courseReviewLink = (courseId: string, programId?: string | null) => {
	const q = new URLSearchParams({ tab: 'enrollments', list: 'pending' });
	if (programId) q.set('program', programId);
	return `/admin/courses/${encodeURIComponent(courseId)}?${q.toString()}`;
};
