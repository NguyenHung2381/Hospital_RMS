import { useRef } from 'react';
import { ChevLSvg, ChevRSvg } from '@/assets/icons';
import { PAGE_SIZE_OPTIONS } from '../../utils/constants';
import styles from './Pagination.module.css';

interface PaginationProps {
	page: number;
	totalPages: number;
	total: number;
	rowsPerPage: number;
	pageSizeOptions?: readonly number[];
	onPageChange: (page: number) => void;
	onRowsPerPageChange?: (n: number) => void;
	itemLabel?: string;
	// Ẩn dropdown chọn số dòng/trang khi trang đã có control riêng ở nơi khác.
	hideSizeSelect?: boolean;
	// Ghi đè hoàn toàn dòng thông tin bên trái (khi feature cần câu chữ riêng).
	infoText?: string;
}

const SCROLL_MS = 450;
let scrollFrame = 0;
const stopScroll = () => cancelAnimationFrame(scrollFrame);

// Tự chạy từng khung hình thay vì behavior 'smooth': dữ liệu trang mới về giữa chừng làm bảng đổi
// cỡ thì trình duyệt hủy cuộn hoặc giật ngược xuống. Ở đây mỗi khung tính lại đích.
function smoothScrollToFirstRow(table: HTMLTableElement) {
	const boxes: Element[] = [];
	for (let el = table.parentElement; el; el = el.parentElement) boxes.push(el);
	const duration = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : SCROLL_MS;
	const start = performance.now();
	let left = 1; // phần thời gian còn lại, 1 → 0

	const step = () => {
		const nextLeft = duration ? Math.max(0, 1 - (performance.now() - start) / duration) : 0;
		// Phần quãng đường còn lại phải đi ở khung này (chậm dần về cuối)
		const ratio = 1 - (nextLeft / left) ** 3;
		left = nextLeft;
		const from = boxes.map((b) => b.scrollTop);
		// Điện thoại: bảng thành thẻ, <thead> bị ẩn → dòng đầu còn hiện là thẻ đầu tiên
		const firstRow = Array.from(table.rows).find((r) => r.getClientRects().length > 0);
		// Nhảy tới đích để trình duyệt tính hộ (kể cả hộp thoại cuộn lồng nhau), rồi lùi về vị trí
		// của khung này — cùng một khung hình nên không nháy
		firstRow?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
		boxes.forEach((b, i) => {
			const to = b.scrollTop;
			if (to !== from[i]) b.scrollTo({ top: from[i] + (to - from[i]) * ratio, behavior: 'instant' });
		});
		if (left > 0) scrollFrame = requestAnimationFrame(step);
	};
	stopScroll();
	scrollFrame = requestAnimationFrame(step);
	// Người dùng tự cuộn thì thôi, không giành vị trí với họ (đăng ký lại cùng hàm không bị nhân đôi)
	window.addEventListener('wheel', stopScroll, { passive: true });
	window.addEventListener('touchstart', stopScroll, { passive: true });
}

// Đưa đầu bảng ngay trước thanh phân trang vào tầm nhìn; đang thấy sẵn thì đứng yên. Bảng là
// phần tử đứng trước <nav> hoặc trước khung bọc nó — không tìm xa hơn kẻo trúng bảng khác.
function scrollToTableTop(nav: HTMLElement | null) {
	for (const from of [nav, nav?.parentElement]) {
		for (let el = from?.previousElementSibling; el; el = el.previousElementSibling) {
			const table = el instanceof HTMLTableElement ? el : el.querySelector('table');
			if (!table) continue;
			smoothScrollToFirstRow(table);
			return;
		}
	}
}

export function Pagination({
	page,
	totalPages,
	total,
	rowsPerPage,
	pageSizeOptions = PAGE_SIZE_OPTIONS,
	onPageChange,
	onRowsPerPageChange,
	itemLabel = 'mục',
	hideSizeSelect = false,
	infoText,
}: PaginationProps) {
	const navRef = useRef<HTMLElement>(null);
	const goTo = (p: number) => {
		onPageChange(p);
		scrollToTableTop(navRef.current);
	};
	const safe = Math.min(page, Math.max(1, totalPages));
	// Bảng trống: ô trống của bảng đã nói "không có gì" — thêm "Không có … nào"
	// và nút trang 1 là lặp thông tin, còn gợi ý bấm được.
	if (total === 0 && !infoText) return null;
	// Chỉ 1 trang thì không cần nút chuyển trang; ít hơn cỡ trang nhỏ nhất thì
	// đổi số dòng/trang cũng không thay đổi gì.
	const multiPage = totalPages > 1;
	const showSize = !hideSizeSelect && (multiPage || total > Math.min(...pageSizeOptions));

	const info =
		infoText ??
		(total === 0
			? `Không có ${itemLabel} nào`
			: `Hiển thị ${(safe - 1) * rowsPerPage + 1}–${Math.min(safe * rowsPerPage, total)} trong ${total} ${itemLabel}`);

	const pages = Array.from({ length: totalPages }, (_, i) => i + 1)
		.filter((p) => p === 1 || p === totalPages || Math.abs(p - safe) <= 1)
		.reduce<(number | '…')[]>((acc, p, i, arr) => {
			if (i > 0 && p - (arr[i - 1] as number) > 1) acc.push('…');
			acc.push(p);
			return acc;
		}, []);

	return (
		<nav
			ref={navRef}
			className={styles.wrapper}
			aria-label='Phân trang'
		>
			<span className={styles.info}>{info}</span>
			<div className={styles.spacer} />
			{showSize && (
				<select
					className={styles.sizeSelect}
					aria-label='Số dòng mỗi trang'
					value={rowsPerPage}
					onChange={(e) => {
						onRowsPerPageChange?.(Number(e.target.value));
						scrollToTableTop(navRef.current);
					}}
				>
					{pageSizeOptions.map((n) => (
						<option
							key={n}
							value={n}
						>
							{n} / trang
						</option>
					))}
				</select>
			)}
			{multiPage && (
			<div className={styles.buttons}>
				<button
					type='button'
					className={styles.btn}
					onClick={() => goTo(Math.max(1, safe - 1))}
					disabled={safe === 1}
					aria-label='Trang trước'
				>
					<ChevLSvg
						style={{ width: 13, height: 13 }}
						aria-hidden='true'
					/>
				</button>
				{pages.map((p, i) =>
					p === '…' ? (
						<span
							key={`e${i}`}
							className={styles.ellipsis}
							aria-hidden='true'
						>
							…
						</span>
					) : (
						<button
							key={p}
							type='button'
							className={`${styles.btn} ${safe === p ? styles.btnActive : ''}`}
							onClick={() => goTo(p as number)}
							aria-label={`Trang ${p}`}
							aria-current={safe === p ? 'page' : undefined}
						>
							{p}
						</button>
					),
				)}
				<button
					type='button'
					className={styles.btn}
					onClick={() => goTo(Math.min(totalPages, safe + 1))}
					disabled={safe === totalPages}
					aria-label='Trang sau'
				>
					<ChevRSvg
						style={{ width: 13, height: 13 }}
						aria-hidden='true'
					/>
				</button>
			</div>
			)}
		</nav>
	);
}
