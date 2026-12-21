import { useEffect, useRef, useState } from 'react';
import { saveBlob } from '@/shared/utils/saveBlob';
import { downloadDraftApplication, type DraftApplicationPayload } from '../api/publicApi';

/**
 * Đơn điền sẵn ở màn "đăng ký thành công": tự tải về máy 1 lần khi mở màn (cả nội viện lẫn ngoại
 * viện — quyết định 2026-12-16) + nút tải lại. Lượt tự tải lỗi thì im lặng: còn nút tải lại và trang
 * Theo dõi đơn đăng ký; chỉ lượt bấm nút mới báo lỗi.
 */
export function useApplicationDownload(application: DraftApplicationPayload, fileName: string) {
	// Chặn tải 2 lần khi StrictMode chạy effect 2 lượt (ref giữ nguyên giữa 2 lượt)
	const autoStarted = useRef(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState('');

	const download = () => downloadDraftApplication(application).then((blob) => saveBlob(blob, fileName));

	const redownload = async () => {
		setBusy(true);
		setError('');
		try {
			await download();
		} catch (err) {
			setError(err instanceof Error ? err.message : 'Không tạo được đơn, vui lòng thử lại');
		} finally {
			setBusy(false);
		}
	};

	useEffect(() => {
		if (autoStarted.current) return;
		autoStarted.current = true;
		download().catch(() => {});
		// eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ 1 lần khi mở màn
	}, []);

	return { busy, error, redownload };
}
