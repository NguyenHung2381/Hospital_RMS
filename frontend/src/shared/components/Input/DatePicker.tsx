import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import styles from './DatePicker.module.css';
import { markFieldControl, type FieldControlProps } from './fieldControl';

const POPOVER_WIDTH = 310;
const POPOVER_HEIGHT = 360; // ước lượng trước khi đo được chiều cao thật
const GAP = 6;
const EDGE = 8; // khoảng cách tối thiểu tới mép màn hình

interface DatePickerProps extends Omit<FieldControlProps, 'id'> {
	value?: string; // 'YYYY-MM-DD'
	onChange: (val: string) => void;
	placeholder?: string;
	disabled?: boolean;
	min?: string;
	max?: string;
	/** Faint context band (inclusive), e.g. the parent round's period. 'YYYY-MM-DD' */
	rangeStart?: string;
	rangeEnd?: string;
	/** Stronger band for the currently chosen sub-range, e.g. this milestone's start → deadline. 'YYYY-MM-DD' */
	activeStart?: string;
	activeEnd?: string;
	hasError?: boolean;
	id?: string;
	className?: string;
	style?: React.CSSProperties;
	align?: 'left' | 'right' | 'auto';
}

const WEEKDAY_FULL = ['Chủ nhật', 'Thứ hai', 'Thứ ba', 'Thứ tư', 'Thứ năm', 'Thứ sáu', 'Thứ bảy'];

/** Nhãn đọc cho ô ngày, vd "Thứ hai, 05 tháng 10 năm 2026". */
function dayLabel(year: number, month: number, day: number): string {
	const wd = WEEKDAY_FULL[new Date(year, month, day).getDay()];
	return `${wd}, ${String(day).padStart(2, '0')} tháng ${month + 1} năm ${year}`;
}

const MONTH_NAMES = [
	'Tháng 1',
	'Tháng 2',
	'Tháng 3',
	'Tháng 4',
	'Tháng 5',
	'Tháng 6',
	'Tháng 7',
	'Tháng 8',
	'Tháng 9',
	'Tháng 10',
	'Tháng 11',
	'Tháng 12',
];

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

// Helper to format ISO string 'YYYY-MM-DD' to Vietnamese 'DD/MM/YYYY'
function formatVN(isoStr: string): string {
	if (!isoStr) return '';
	// Chấp nhận cả timestamp đầy đủ ('2026-10-26T00:00:00.000Z') — chỉ lấy phần ngày.
	const parts = isoStr.slice(0, 10).split('-');
	if (parts.length !== 3) return isoStr;
	const [y, m, d] = parts;
	return `${d.padStart(2, '0')}/${m.padStart(2, '0')}/${y}`;
}

// Helper to pad number with leading zero
function pad2(num: number): string {
	return String(num).padStart(2, '0');
}

/**
 * Định dạng chữ đang gõ theo khuôn DD/MM/YYYY: chỉ giữ số và '/', đổi '-' '.' ' ' thành '/',
 * ngày / tháng tối đa 2 chữ số rồi tự chèn '/', năm tối đa 4 chữ số.
 * Gõ liền "12052026" → "12/05/2026"; gõ "5/3/2026" vẫn được.
 */
function maskDate(raw: string, autoSlash: boolean): string {
	const segs: string[] = [''];
	for (const ch of raw.replace(/[-.\s]/g, '/')) {
		const i = segs.length - 1;
		if (ch === '/') {
			if (segs[i] && i < 2) segs.push('');
		} else if (/\d/.test(ch)) {
			if (i < 2 && segs[i].length === 2) {
				segs.push(ch);
			} else if (i === 2 && segs[i].length === 4) {
				break;
			} else {
				segs[i] += ch;
			}
		}
	}
	let out = segs.join('/');
	// Vừa gõ đủ 2 số ngày / tháng thì chèn sẵn '/'
	const last = segs[segs.length - 1];
	if (autoSlash && segs.length < 3 && last.length === 2) out += '/';
	return out;
}

// Màn cảm ứng (điện thoại / máy tính bảng): chạm ô nhập chỉ bật bàn phím số để gõ DD/MM/YYYY
// (tự chèn '/'), KHÔNG tự mở lịch — bàn phím + lịch (~360px) cùng lúc thì lịch đè lên ô nhập.
// Mở lịch bằng nút biểu tượng lịch (ô nhập mất focus ⇒ bàn phím đóng trước).
const isTouch = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches;

/** Đọc ngày gõ tay "d/m/yyyy", "d/m/yy", "d/m" (năm nay) → 'YYYY-MM-DD'; rỗng → ''; sai → null. */
function parseTypedDate(raw: string): string | null {
	const s = maskDate(raw.trim(), false).replace(/\/$/, '');
	if (!s) return '';
	const m = s.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{2}|\d{4}))?$/);
	if (!m) return null;
	const d = Number(m[1]);
	const mo = Number(m[2]);
	const thisYear = new Date().getFullYear();
	let y = m[3] ? Number(m[3]) : thisYear;
	if (m[3]?.length === 2) {
		// 2 chữ số năm: lấy thế kỷ 20xx, trừ khi rơi quá xa tương lai (ngày sinh "15/04/85" → 1985)
		y = 2000 + y > thisYear + 15 ? 1900 + y : 2000 + y;
	}
	const dt = new Date(y, mo - 1, d);
	if (dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d) return null;
	return `${y}-${pad2(mo)}-${pad2(d)}`;
}

export function DatePicker({
	value = '',
	onChange,
	placeholder = 'Chọn ngày (DD/MM/YYYY)',
	disabled = false,
	min,
	max,
	rangeStart,
	rangeEnd,
	activeStart,
	activeEnd,
	hasError = false,
	id,
	className,
	style,
	align = 'auto',
	'aria-label': ariaLabel,
	'aria-describedby': ariaDescribedBy,
	'aria-invalid': ariaInvalid,
	'aria-required': ariaRequired,
}: DatePickerProps) {
	const [isOpen, setIsOpen] = useState(false);
	const popoverId = useId();
	// Chữ đang gõ tay — null = đang hiện đúng giá trị
	const [draft, setDraft] = useState<string | null>(null);
	const containerRef = useRef<HTMLDivElement>(null);

	// Parse initial value or default to today
	const today = new Date();
	const todayISO = `${today.getFullYear()}-${pad2(today.getMonth() + 1)}-${pad2(today.getDate())}`;

	// When there is no value yet, open on the month of the allowed range / band
	// rather than today, so the highlighted period is visible immediately.
	const fallbackAnchor = value || activeStart || min || rangeStart || '';
	const parsedDate = fallbackAnchor ? new Date(fallbackAnchor) : null;
	const initialYear =
		parsedDate && !isNaN(parsedDate.getTime())
			? parsedDate.getFullYear()
			: today.getFullYear();
	const initialMonth =
		parsedDate && !isNaN(parsedDate.getTime())
			? parsedDate.getMonth()
			: today.getMonth();

	const [viewYear, setViewYear] = useState<number>(initialYear);
	const [viewMonth, setViewMonth] = useState<number>(initialMonth);
	// Tọa độ popover (position: fixed, render qua portal) — để không bị modal / vùng cuộn cắt mất.
	const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
	const popoverRef = useRef<HTMLDivElement>(null);

	// Sync view month/year when the selected value changes.
	// Điều chỉnh state ngay khi render (thay vì trong effect) để tránh cascading render.
	const [prevValue, setPrevValue] = useState(value);
	if (value !== prevValue) {
		setPrevValue(value);
		if (value) {
			const d = new Date(value);
			if (!isNaN(d.getTime())) {
				setViewYear(d.getFullYear());
				setViewMonth(d.getMonth());
			}
		}
	}

	// Tính vị trí popover theo viewport: mở xuống dưới, hết chỗ thì lật lên trên;
	// căn trái theo ô nhập, tràn mép phải thì căn phải.
	useLayoutEffect(() => {
		if (!isOpen || !containerRef.current) return;

		const updatePosition = () => {
			if (!containerRef.current) return;
			const rect = containerRef.current.getBoundingClientRect();
			const popoverHeight = popoverRef.current?.offsetHeight || POPOVER_HEIGHT;
			const popoverWidth = Math.min(POPOVER_WIDTH, window.innerWidth - 2 * EDGE);
			const spaceBelow = window.innerHeight - rect.bottom;
			const spaceAbove = rect.top;
			const openUp = spaceBelow < popoverHeight + GAP && spaceAbove > spaceBelow;

			let left = rect.left;
			if (align === 'right' || (align === 'auto' && rect.left + popoverWidth > window.innerWidth - EDGE)) {
				left = rect.right - popoverWidth;
			}
			left = Math.max(EDGE, Math.min(left, window.innerWidth - popoverWidth - EDGE));

			setPos(
				openUp
					? { left, bottom: window.innerHeight - rect.top + GAP }
					: { left, top: rect.bottom + GAP },
			);
		};

		updatePosition();
		window.addEventListener('resize', updatePosition);
		window.addEventListener('scroll', updatePosition, true);

		return () => {
			window.removeEventListener('resize', updatePosition);
			window.removeEventListener('scroll', updatePosition, true);
		};
	}, [isOpen, align]);

	// Close on click outside
	useEffect(() => {
		function handleClickOutside(e: MouseEvent) {
			const t = e.target as Node;
			if (containerRef.current?.contains(t) || popoverRef.current?.contains(t)) return;
			setIsOpen(false);
		}
		function handleKeyDown(e: KeyboardEvent) {
			if (e.key === 'Escape') {
				e.preventDefault();
				setDraft(null);
				setIsOpen(false);
			}
		}
		if (isOpen) {
			document.addEventListener('mousedown', handleClickOutside);
			// Pha capture + preventDefault: chạy trước bẫy focus của Modal (cũng nghe ở document) để Esc chỉ đóng ô chọn, không đóng luôn Modal chứa nó
			document.addEventListener('keydown', handleKeyDown, true);
		}
		return () => {
			document.removeEventListener('mousedown', handleClickOutside);
			document.removeEventListener('keydown', handleKeyDown, true);
		};
	}, [isOpen]);

	// Month Navigation
	const prevMonth = () => {
		if (viewMonth === 0) {
			setViewMonth(11);
			setViewYear((y) => y - 1);
		} else {
			setViewMonth((m) => m - 1);
		}
	};

	const nextMonth = () => {
		if (viewMonth === 11) {
			setViewMonth(0);
			setViewYear((y) => y + 1);
		} else {
			setViewMonth((m) => m + 1);
		}
	};

	// Generate Calendar Grid Days (Monday start)
	const firstDayOfMonth = new Date(viewYear, viewMonth, 1);
	const daysInCurrentMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
	const daysInPrevMonth = new Date(viewYear, viewMonth, 0).getDate();

	// Monday-based day of week (0 = Monday, ..., 6 = Sunday)
	const startDayOfWeek = (firstDayOfMonth.getDay() + 6) % 7;

	const gridCells: {
		day: number;
		month: number; // 0-11
		year: number;
		isCurrentMonth: boolean;
		iso: string;
	}[] = [];

	// Previous month padding days
	for (let i = startDayOfWeek - 1; i >= 0; i--) {
		const dayNum = daysInPrevMonth - i;
		const prevM = viewMonth === 0 ? 11 : viewMonth - 1;
		const prevY = viewMonth === 0 ? viewYear - 1 : viewYear;
		gridCells.push({
			day: dayNum,
			month: prevM,
			year: prevY,
			isCurrentMonth: false,
			iso: `${prevY}-${pad2(prevM + 1)}-${pad2(dayNum)}`,
		});
	}

	// Current month days
	for (let d = 1; d <= daysInCurrentMonth; d++) {
		gridCells.push({
			day: d,
			month: viewMonth,
			year: viewYear,
			isCurrentMonth: true,
			iso: `${viewYear}-${pad2(viewMonth + 1)}-${pad2(d)}`,
		});
	}

	// Next month padding days to fill 35 or 42 grid cells
	const remainingCells = (7 - (gridCells.length % 7)) % 7;
	for (let d = 1; d <= remainingCells; d++) {
		const nextM = viewMonth === 11 ? 0 : viewMonth + 1;
		const nextY = viewMonth === 11 ? viewYear + 1 : viewYear;
		gridCells.push({
			day: d,
			month: nextM,
			year: nextY,
			isCurrentMonth: false,
			iso: `${nextY}-${pad2(nextM + 1)}-${pad2(d)}`,
		});
	}

	// Select day
	const handleSelectDay = (cellIso: string) => {
		setDraft(null);
		onChange(cellIso);
		setIsOpen(false);
	};

	// Gõ tay: tự chèn '/', gõ đủ ngày hợp lệ thì lịch nhảy tới tháng đó
	const handleType = (e: React.ChangeEvent<HTMLInputElement>) => {
		const el = e.target;
		const prev = draft ?? formatVN(value);
		// Chỉ tự định dạng khi gõ thêm ở cuối; đang xóa / sửa giữa chừng thì để nguyên vị trí con trỏ
		const atEnd = el.selectionStart === el.value.length;
		const next = atEnd ? maskDate(el.value, el.value.length > prev.length) : el.value;
		setDraft(next);
		if (!isOpen && !isTouch()) setIsOpen(true);
		if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(next)) {
			const iso = parseTypedDate(next);
			if (iso) {
				setViewYear(Number(iso.slice(0, 4)));
				setViewMonth(Number(iso.slice(5, 7)) - 1);
			}
		}
	};

	// Chốt chữ đã gõ: hợp lệ (và trong khoảng min / max) thì nhận, sai thì trả lại giá trị cũ
	const commitDraft = () => {
		if (draft === null) return;
		const iso = parseTypedDate(draft);
		setDraft(null);
		if (iso === null || (iso && isDateDisabled(iso))) return;
		if (iso !== value.slice(0, 10)) onChange(iso);
	};

	// Năm: lùi 100 năm (đủ cho ngày sinh) tới +15 năm, luôn chứa năm đang xem
	const currentYearNum = today.getFullYear();
	const yearOptions: number[] = [];
	const firstYear = Math.min(currentYearNum - 100, viewYear);
	const lastYear = Math.max(currentYearNum + 15, viewYear);
	for (let y = firstYear; y <= lastYear; y++) {
		yearOptions.push(y);
	}

	const isDateDisabled = (iso: string) => {
		if (min && iso < min) return true;
		if (max && iso > max) return true;
		return false;
	};

	// Normalise a [start, end] pair so start <= end regardless of prop order.
	// Only treated as a band when BOTH ends are present.
	const normaliseBand = (a?: string, b?: string): [string, string] | null => {
		if (!a || !b) return null;
		return a <= b ? [a, b] : [b, a];
	};
	const ctxBand = normaliseBand(rangeStart, rangeEnd);
	const activeBand = normaliseBand(activeStart, activeEnd);
	const inCtxBand = (iso: string) =>
		!!ctxBand && iso >= ctxBand[0] && iso <= ctxBand[1];
	const inActiveBand = (iso: string) =>
		!!activeBand && iso >= activeBand[0] && iso <= activeBand[1];

	return (
		<div
			ref={containerRef}
			className={`${styles.container} ${className || ''}`}
			style={style}
		>
			<div className={styles.inputWrapper}>
				<input
					id={id}
					type='text'
					inputMode='numeric'
					autoComplete='off'
					aria-label={ariaLabel}
					aria-describedby={ariaDescribedBy}
					aria-invalid={ariaInvalid ?? (hasError || undefined)}
					aria-required={ariaRequired}
					aria-haspopup='dialog'
					aria-expanded={isOpen}
					aria-controls={isOpen ? popoverId : undefined}
					maxLength={10}
					disabled={disabled}
					value={draft ?? formatVN(value)}
					placeholder={placeholder}
					onFocus={() => !disabled && !isTouch() && setIsOpen(true)}
					onClick={() => !disabled && !isTouch() && setIsOpen(true)}
					onChange={handleType}
					onBlur={(e) => {
						commitDraft();
						// Tab sang ô khác thì đóng lịch (bấm vào ô chọn tháng / năm trong lịch thì không)
						if (!popoverRef.current?.contains(e.relatedTarget as Node | null)) setIsOpen(false);
					}}
					onKeyDown={(e) => {
						if (e.key === 'Enter') {
							e.preventDefault();
							commitDraft();
							setIsOpen(false);
						}
					}}
					className={`${styles.input} ${isOpen ? styles.isOpen : ''} ${
						hasError ? styles.hasError : ''
					}`}
				/>

				{/* Calendar Icon — bấm để mở / đóng lịch (trên điện thoại là cách duy nhất mở lịch) */}
				<button
					type='button'
					className={styles.calendarIcon}
					aria-label={isOpen ? 'Đóng lịch' : 'Mở lịch chọn ngày'}
					tabIndex={-1}
					disabled={disabled}
					// Không lấy focus khỏi ô nhập trên máy tính (giữ nguyên hành vi gõ + lịch)
					onMouseDown={(e) => !isTouch() && e.preventDefault()}
					onClick={() => {
						if (isTouch()) (document.activeElement as HTMLElement | null)?.blur();
						setIsOpen((o) => !o);
					}}
				>
					<svg
						width='16'
						height='16'
						viewBox='0 0 24 24'
						fill='none'
						stroke='currentColor'
						strokeWidth='2'
						strokeLinecap='round'
						strokeLinejoin='round'
					>
						<rect
							x='3'
							y='4'
							width='18'
							height='18'
							rx='2'
							ry='2'
						/>
						<line
							x1='16'
							y1='2'
							x2='16'
							y2='6'
						/>
						<line
							x1='8'
							y1='2'
							x2='8'
							y2='6'
						/>
						<line
							x1='3'
							y1='10'
							x2='21'
							y2='10'
						/>
					</svg>
				</button>

				{/* Clear Button */}
				{value && !disabled && (
					<button
						type='button'
						className={styles.clearBtn}
						title='Xóa ngày'
						aria-label='Xóa ngày'
						onClick={(e) => {
							e.stopPropagation();
							setDraft(null);
							onChange('');
						}}
					>
						<svg
							width='14'
							height='14'
							viewBox='0 0 24 24'
							fill='none'
							stroke='currentColor'
							strokeWidth='2'
							strokeLinecap='round'
							strokeLinejoin='round'
							aria-hidden='true'
						>
							<line
								x1='18'
								y1='6'
								x2='6'
								y2='18'
							/>
							<line
								x1='6'
								y1='6'
								x2='18'
								y2='18'
							/>
						</svg>
					</button>
				)}
			</div>

			{/* Popover Calendar */}
			{isOpen && pos && createPortal(
				<div
					ref={popoverRef}
					id={popoverId}
					role='dialog'
					aria-label='Chọn ngày'
					className={`${styles.popover} ${
						pos.bottom !== undefined ? styles.placementTop : ''
					}`}
					style={{ left: pos.left, top: pos.top, bottom: pos.bottom }}
					// Giữ focus ở ô nhập khi bấm ngày / nút trong lịch (ô chọn tháng, năm cần focus để mở danh sách)
					onMouseDown={(e) => {
						if ((e.target as HTMLElement).tagName !== 'SELECT') e.preventDefault();
					}}
				>
					{/* Header */}
					<div className={styles.header}>
						<div className={styles.headerSelectors}>
							{/* Month Select */}
							<select
								className={styles.select}
								aria-label='Tháng'
								value={viewMonth}
								onChange={(e) => setViewMonth(Number(e.target.value))}
							>
								{MONTH_NAMES.map((m, idx) => (
									<option
										key={m}
										value={idx}
									>
										{m}
									</option>
								))}
							</select>

							{/* Year Select */}
							<select
								className={styles.select}
								aria-label='Năm'
								value={viewYear}
								onChange={(e) => setViewYear(Number(e.target.value))}
							>
								{yearOptions.map((y) => (
									<option
										key={y}
										value={y}
									>
										{y}
									</option>
								))}
							</select>
						</div>

						{/* Prev / Next buttons */}
						<div className={styles.navGroup}>
							<button
								type='button'
								className={styles.navBtn}
								onClick={prevMonth}
								title='Tháng trước'
								aria-label='Tháng trước'
							>
								<svg
									width='14'
									height='14'
									viewBox='0 0 24 24'
									fill='none'
									stroke='currentColor'
									strokeWidth='2.2'
									strokeLinecap='round'
									strokeLinejoin='round'
									aria-hidden='true'
								>
									<polyline points='15 18 9 12 15 6' />
								</svg>
							</button>
							<button
								type='button'
								className={styles.navBtn}
								onClick={nextMonth}
								title='Tháng sau'
								aria-label='Tháng sau'
							>
								<svg
									width='14'
									height='14'
									viewBox='0 0 24 24'
									fill='none'
									stroke='currentColor'
									strokeWidth='2.2'
									strokeLinecap='round'
									strokeLinejoin='round'
									aria-hidden='true'
								>
									<polyline points='9 18 15 12 9 6' />
								</svg>
							</button>
						</div>
					</div>

					{/* Weekdays */}
					<div
						className={styles.weekdays}
						aria-hidden='true'
					>
						{WEEKDAYS.map((wd, i) => (
							<div
								key={wd}
								className={`${styles.weekday} ${
									i === 6 ? styles.weekdayIsWeekend : ''
								}`}
							>
								{wd}
							</div>
						))}
					</div>

					{/* Days Grid */}
					<div className={styles.daysGrid}>
						{gridCells.map((cell) => {
							const isSelected = value === cell.iso;
							const isToday = todayISO === cell.iso;
							const disabledCell = isDateDisabled(cell.iso);

							const inCtx = inCtxBand(cell.iso);
							const ctxStartCell = !!ctxBand && cell.iso === ctxBand[0];
							const ctxEndCell = !!ctxBand && cell.iso === ctxBand[1];

							const inActive = inActiveBand(cell.iso);
							const isActiveStartDay =
								!!activeStart && cell.iso === activeStart;
							const isActiveEndDay = !!activeEnd && cell.iso === activeEnd;
							// Rounded caps only when the full band is drawn (both ends set).
							const activeStartCell = !!activeBand && isActiveStartDay;
							const activeEndCell = !!activeBand && isActiveEndDay;
							// Lone marker so a single chosen end still shows — e.g. the
							// start day seen from the deadline field's picker.
							const activeMarkCell =
								!activeBand && (isActiveStartDay || isActiveEndDay);

							return (
								<button
									key={cell.iso}
									type='button'
									disabled={disabledCell}
									// aria-selected chỉ hợp lệ với gridcell/option — nút ngày nói "đang chọn" ngay trong nhãn
									aria-label={`${dayLabel(cell.year, cell.month, cell.day)}${isSelected ? ', đang chọn' : ''}`}
									aria-current={isToday ? 'date' : undefined}
									onClick={() => handleSelectDay(cell.iso)}
									className={`${styles.dayCell} ${
										!cell.isCurrentMonth ? styles.otherMonth : ''
									} ${isToday ? styles.isToday : ''} ${
										inCtx ? styles.inRange : ''
									} ${ctxStartCell ? styles.rangeStart : ''} ${
										ctxEndCell ? styles.rangeEnd : ''
									} ${inActive ? styles.inActiveRange : ''} ${
										activeStartCell ? styles.activeRangeStart : ''
									} ${activeEndCell ? styles.activeRangeEnd : ''} ${
										activeMarkCell ? styles.activeEndpoint : ''
									} ${isSelected ? styles.isSelected : ''} ${
										disabledCell ? styles.isDisabled : ''
									}`}
								>
									{cell.day}
								</button>
							);
						})}
					</div>

					{/* Footer Quick Actions */}
					<div className={styles.footer}>
						<button
							type='button'
							className={styles.todayBtn}
							onClick={() => handleSelectDay(todayISO)}
						>
							Hôm nay
						</button>
						{value && (
							<button
								type='button'
								className={styles.clearTextBtn}
								onClick={() => {
									setDraft(null);
									onChange('');
									setIsOpen(false);
								}}
							>
								Xóa chọn
							</button>
						)}
					</div>
				</div>,
				document.body,
			)}
		</div>
	);
}

markFieldControl(DatePicker);
