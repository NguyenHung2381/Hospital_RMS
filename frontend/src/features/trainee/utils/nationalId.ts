/**
 * CCCD đã che (••••8901) mà backend trả cho người thiếu quyền 'trainees:read_sensitive'
 * (maskSensitive ở traineeListService.js). Không phải số thật: form sửa không gửi lại giá trị này.
 */
export const isMaskedNationalId = (v: string | null | undefined): v is string =>
	typeof v === 'string' && v.startsWith('••••');
