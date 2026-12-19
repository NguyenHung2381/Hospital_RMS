import { useCallback, useEffect, useRef, useState } from 'react';
import { CameraSvg, ImageSvg, QrSvg, WarnSvg } from '@/assets/icons';
import { openCamera, startScanLoop } from './liveQrScanner';
import { canUseLiveCamera, decodeImageFile, LIVE_CAMERA_BLOCK_TEXT, liveCameraBlockReason } from './qrImage';
import styles from './QrScanner.module.css';

/** Cạnh khung ngắm / cạnh ngắn của khung camera (vùng giải mã rộng hơn khung 20%). */
const FRAME_RATIO = 0.8;
/** Cùng một mã quét lại trong khoảng này thì bỏ qua — vòng quét đọc ~16 hình/giây, mã vẫn
 * nằm trong khung sau khi xử lý xong. */
const REPEAT_MS = 2500;

interface QrScannerProps {
	onScan: (decodedText: string) => void;
	/** Tạm dừng nhận diện (vd: đang gọi API xử lý kết quả quét trước đó). */
	paused?: boolean;
}

type CamState = 'idle' | 'starting' | 'scanning';

function describeCameraError(err: unknown): string {
	const name = (err as { name?: string })?.name ?? '';
	const msg = String((err as { message?: string })?.message ?? err ?? '');
	if (name === 'NotAllowedError' || /permission|denied/i.test(msg))
		return 'Bạn đã từ chối quyền camera. Hãy cho phép camera cho trang này trong cài đặt trình duyệt, hoặc dùng "Chụp ảnh mã QR" bên dưới.';
	if (name === 'NotFoundError' || /not ?found|no camera/i.test(msg))
		return 'Không tìm thấy camera trên thiết bị này.';
	if (name === 'NotReadableError' || /in use|could not start/i.test(msg))
		return 'Camera đang được ứng dụng khác sử dụng. Hãy đóng ứng dụng đó rồi thử lại.';
	return 'Không mở được camera. Hãy thử lại hoặc dùng "Chụp ảnh mã QR" bên dưới.';
}

/** Ô quét QR dạng thẻ (điểm danh hội thảo). Camera + vòng quét dùng chung với trang quét vé
 * (liveQrScanner): giải mã ở độ phân giải gốc của camera, ngoài luồng giao diện — thay vòng
 * quét của html5-qrcode (thu nhỏ vùng quét về 240px, giải mã trên luồng chính). */
export function QrScanner({ onScan, paused }: QrScannerProps) {
	const [camState, setCamState] = useState<CamState>('idle');
	const [error, setError] = useState<string | null>(null);
	const [fileBusy, setFileBusy] = useState(false);
	const [frameSide, setFrameSide] = useState(0);
	const viewRef = useRef<HTMLDivElement>(null);
	const videoRef = useRef<HTMLVideoElement>(null);
	const streamRef = useRef<MediaStream | null>(null);
	const stopLoopRef = useRef<(() => void) | null>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);
	const onScanRef = useRef(onScan);
	const pausedRef = useRef(paused);
	const lastRef = useRef({ text: '', at: 0 });
	const mountedRef = useRef(true);

	useEffect(() => {
		onScanRef.current = onScan;
		pausedRef.current = paused;
	});

	const emit = useCallback((text: string) => {
		if (pausedRef.current) return;
		const now = Date.now();
		if (text === lastRef.current.text && now - lastRef.current.at < REPEAT_MS) return;
		lastRef.current = { text, at: now };
		onScanRef.current(text);
	}, []);

	const closeCamera = useCallback(() => {
		stopLoopRef.current?.();
		stopLoopRef.current = null;
		streamRef.current?.getTracks().forEach((t) => t.stop());
		streamRef.current = null;
		if (videoRef.current) videoRef.current.srcObject = null;
	}, []);

	// Rời trang → tắt camera (đèn camera tắt ngay)
	useEffect(() => {
		mountedRef.current = true;
		return () => {
			mountedRef.current = false;
			closeCamera();
		};
	}, [closeCamera]);

	// Khung ngắm vuông theo cạnh ngắn của khung video (video ngang trên máy tính, dọc trên điện thoại)
	useEffect(() => {
		const view = viewRef.current;
		if (camState !== 'scanning' || !view) return;
		const fit = () => setFrameSide(Math.round(Math.min(view.clientWidth, view.clientHeight) * FRAME_RATIO));
		fit();
		if (typeof ResizeObserver === 'undefined') return;
		const ro = new ResizeObserver(fit);
		ro.observe(view);
		return () => ro.disconnect();
	}, [camState]);

	const startCamera = async () => {
		const video = videoRef.current;
		const view = viewRef.current;
		if (!video || !view) return;
		setError(null);
		setCamState('starting');
		try {
			closeCamera();
			const stream = await openCamera('environment');
			if (!mountedRef.current) {
				stream.getTracks().forEach((t) => t.stop());
				return;
			}
			streamRef.current = stream;
			video.srcObject = stream;
			await video.play();
			stopLoopRef.current = startScanLoop({ video, view, frameRatio: FRAME_RATIO, onDecode: emit });
			setCamState('scanning');
		} catch (err) {
			closeCamera();
			setCamState('idle');
			setError(describeCameraError(err));
		}
	};

	const stopCamera = () => {
		closeCamera();
		setCamState('idle');
	};

	const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
		const file = e.target.files?.[0];
		e.target.value = ''; // cho phép chọn lại cùng 1 ảnh
		if (!file) return;
		setError(null);
		setFileBusy(true);
		try {
			if (streamRef.current) stopCamera();
			const text = await decodeImageFile(file);
			if (!pausedRef.current) onScanRef.current(text);
		} catch {
			setError('Không nhận diện được mã QR trong ảnh. Hãy chụp lại sao cho mã QR chiếm phần lớn khung hình, giữ máy thẳng và tránh bị lóa sáng.');
		} finally {
			setFileBusy(false);
		}
	};

	const scanning = camState === 'scanning';

	return (
		<div className={styles.wrap}>
			{/* Luôn có trong DOM (startCamera cần sẵn <video>), chỉ ẩn khi camera tắt. */}
			<div
				ref={viewRef}
				className={camState === 'idle' ? styles.viewportHidden : styles.viewport}
			>
				<video
					ref={videoRef}
					muted
					playsInline
					aria-hidden='true'
				/>
				{scanning && frameSide > 0 && (
					<div
						className={styles.frame}
						style={{ width: frameSide, height: frameSide }}
						aria-hidden='true'
					/>
				)}
			</div>

			{camState === 'idle' && (
				<div className={styles.placeholder}>
					<span className={styles.placeholderIcon}>
						<QrSvg />
					</span>
					<p className={styles.placeholderText}>
						{canUseLiveCamera
							? 'Bật camera và hướng vào mã QR trên màn hình hội trường'
							: 'Chụp ảnh mã QR trên màn hình hội trường để điểm danh'}
					</p>
				</div>
			)}

			{liveCameraBlockReason && (
				<div className={styles.notice}>
					<WarnSvg className={styles.noticeIcon} />
					<span>
						{LIVE_CAMERA_BLOCK_TEXT[liveCameraBlockReason]} Bạn vẫn điểm danh được bằng cách{' '}
						<b>chụp ảnh mã QR</b>.
					</span>
				</div>
			)}

			{error && (
				<div className={styles.error}>
					<WarnSvg className={styles.noticeIcon} />
					<span>{error}</span>
				</div>
			)}

			<div className={styles.actions}>
				{canUseLiveCamera &&
					(scanning ? (
						<button type='button' className={styles.btnSecondary} onClick={stopCamera}>
							Tắt camera
						</button>
					) : (
						<button
							type='button'
							className={styles.btnPrimary}
							onClick={startCamera}
							disabled={camState === 'starting'}
						>
							<CameraSvg />
							{camState === 'starting' ? 'Đang mở camera…' : 'Bật camera để quét'}
						</button>
					))}

				<button
					type='button'
					className={canUseLiveCamera ? styles.btnSecondary : styles.btnPrimary}
					onClick={() => fileInputRef.current?.click()}
					disabled={fileBusy || paused}
				>
					{canUseLiveCamera ? <ImageSvg /> : <CameraSvg />}
					{fileBusy ? 'Đang đọc ảnh…' : canUseLiveCamera ? 'Chọn ảnh mã QR' : 'Chụp ảnh mã QR'}
				</button>
				<input
					ref={fileInputRef}
					type='file'
					accept='image/*'
					// Không quét trực tiếp được (không HTTPS / bị chặn) → mở thẳng camera của máy để chụp.
					capture={canUseLiveCamera ? undefined : 'environment'}
					className={styles.fileInput}
					onChange={handleFile}
				/>
			</div>
		</div>
	);
}
