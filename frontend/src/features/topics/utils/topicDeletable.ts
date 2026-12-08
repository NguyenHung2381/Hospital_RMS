// Khớp topicService.DELETABLE_STATUSES (backend): chỉ đề tài CHƯA duyệt mới xóa được.
// Đã duyệt / hoàn thành / đã hủy là hồ sơ NCKH — backend trả 409 cho mọi tài khoản.
const DELETABLE_STATUSES: readonly string[] = ['draft', 'submitted', 'supplement', 'rejected'];

export const canDeleteTopic = (status: string | null | undefined): boolean =>
	!!status && DELETABLE_STATUSES.includes(status);
