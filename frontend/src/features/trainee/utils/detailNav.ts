/**
 * Mở trang hồ sơ học viên kèm nhãn nút quay lại đúng với nơi mở (danh bạ, học viên của khóa,
 * bảng điểm khóa...). Nút quay lại về đúng mục lịch sử đó — danh sách tự khôi phục bộ lọc,
 * trang và vị trí cuộn (useListViewMemory).
 */
export interface TraineeDetailNavState {
	backLabel: string;
}

export const traineeDetailState = (backLabel: string): TraineeDetailNavState => ({ backLabel });

export const readTraineeDetailState = (state: unknown): TraineeDetailNavState | null =>
	state && typeof (state as TraineeDetailNavState).backLabel === 'string' ? (state as TraineeDetailNavState) : null;
