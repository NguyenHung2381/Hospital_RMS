/* Danh sách "Trình độ" chọn sẵn. DB vẫn lưu chữ tự do (VARCHAR 150), nên dữ liệu
 * cũ / import có thể không nằm trong danh sách — qualificationOptions giữ lại giá
 * trị đó làm 1 lựa chọn để mở form ra không bị mất âm thầm. */

export const QUALIFICATION_OPTIONS = [
	'Tiến sĩ',
	'Thạc sĩ',
	'Bác sĩ chuyên khoa I',
	'Bác sĩ chuyên khoa II',
	'Bác sĩ đa khoa',
	'Bác sĩ y khoa',
	'Bác sĩ y học cổ truyền',
	'Cử nhân điều dưỡng',
	'Cao đẳng điều dưỡng',
	'Trung cấp điều dưỡng',
	'Cử nhân kỹ thuật xét nghiệm y học',
	'Cao đẳng kỹ thuật xét nghiệm y học',
	'Cử nhân kỹ thuật hình ảnh y học',
	'Cao đẳng kỹ thuật hình ảnh y học',
	'Cử nhân kỹ thuật vật lý trị liệu & Phục hồi chức năng',
	'Cao đẳng kỹ thuật vật lý trị liệu & Phục hồi chức năng',
	'Dược sĩ đại học',
	'Dược sĩ cao đẳng',
	'Trung cấp',
	'Y sĩ đa khoa',
	'Y sĩ y học cổ truyền',
	'Cử nhân công nghệ sinh học',
];

/** Danh sách lựa chọn, thêm giá trị hiện tại vào cuối nếu nó không có sẵn */
export const qualificationOptions = (current?: string | null): string[] =>
	current && !QUALIFICATION_OPTIONS.includes(current) ? [...QUALIFICATION_OPTIONS, current] : QUALIFICATION_OPTIONS;
