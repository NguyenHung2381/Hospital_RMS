import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CalendarSvg, CheckCircleSvg, ChevLSvg, ChevRSvg, ClockSvg, QrSvg, XCircleSvg } from '@/assets/icons';
import { ApiError } from '@/shared/api/http';
import { InlineLoading } from '../../../shared/components/Loading';
import { formatTimeVN, todayVN } from '@/shared/utils/formatDate';
import { useRealtimeUpdate } from '../../../layouts/hooks/useRealtime';
import { seminarWhen } from '../../public/utils/seminarWhen';
import { checkInTicket, getCheckInCounts, getSeminar, getSeminars, type TicketCheckIn } from '../api/seminarApi';
import { TicketCamera } from '../components/ticket-scan/TicketCamera';
import { useHardwareScanner } from '../components/ticket-scan/useHardwareScanner';
import {
	beep,
	primeAudio,
	readSoundPref,
	vibrate,
	writeSoundPref,
	type ScanTone,
} from '../components/ticket-scan/feedback';
import type { Seminar } from '../types/seminar.type';
import styles from './TicketScan.module.css';

// Trang quét vé đại biểu (không sidebar), dùng được trên điện thoại, máy tính bảng
// và máy tính: /admin/quet-ve → chọn hội nghị, /admin/quet-ve/:id → camera + bộ đếm.

// transient: lỗi mạng / máy chủ — vé có thể vẫn hợp lệ, đừng báo "Vé không hợp lệ"
type Result = { ok: true; row: TicketCheckIn } | { ok: false; msg: string; transient?: boolean };
type Entry = Result & { key: number; at: Date };

type Source = 'camera' | 'device';

// Vé QR chứa link .../hoi-nghi/ve/<32 hex> — lấy mã ở cuối link.
const codeOf = (text: string) => text.trim().match(/([a-f0-9]{32})\/?$/i)?.[1]?.toLowerCase() ?? null;

// Máy quét gõ phím như bàn phím → bộ gõ Telex đang bật biến "aa", "ee", "dd" trong mã hex
// thành â, ê, đ. Đổi ngược lại; mã hỏng kiểu khác (VNI, "aaa"…) sẽ thiếu ký tự → báo tắt bộ gõ.
const undoTelex = (text: string) =>
	text.replace(/[âÂ]/g, 'aa').replace(/[êÊ]/g, 'ee').replace(/[đĐ]/g, 'dd');
const hasNonAscii = (text: string) => /[^\x20-\x7e]/.test(text);

// Máy quét đọc 2 lần khi bấm đúp / chế độ tự quét — bỏ qua cùng mã trong khoảng này.
const DEVICE_REPEAT_MS = 1500;
// Camera đọc lại cùng 1 vé ~16 lần/giây khi vé còn trong khung: mỗi lần đọc được lại gia
// hạn, nên vé chỉ được kiểm tra lại khi đã rời khung lâu hơn chừng này.
const CAMERA_REPEAT_MS = 5000;
// Camera tạm ngừng nhận mã trong lúc chờ kết quả — mạng chậm/treo thì đừng để camera
// "đứng" mãi: quá hạn này thì báo và cho quét lại (điểm danh lặp lại vô hại, server
// trả "đã điểm danh").
const CHECKIN_TIMEOUT_MS = 8000;
// Lỗi mạng / máy chủ: vé vẫn nằm trước camera — chờ chừng này rồi mới tự thử lại,
// tránh kêu bíp lỗi liên tục.
const RETRY_AFTER_MS = 3000;

class SlowNetwork extends Error {}

const withTimeout = <T,>(p: Promise<T>, ms: number) =>
	new Promise<T>((resolve, reject) => {
		const t = window.setTimeout(() => reject(new SlowNetwork()), ms);
		p.then(resolve, reject).finally(() => window.clearTimeout(t));
	});

const holderOf = (r: { title_prefix: string | null; full_name: string }) =>
	`${r.title_prefix ? `${r.title_prefix} ` : ''}${r.full_name}`;

// hợp lệ (xanh) · đã điểm danh trước (vàng) · không hợp lệ (đỏ)
const toneOf = (r: Result): ScanTone => (!r.ok ? 'bad' : r.row.already ? 'warn' : 'ok');

const clock = (d: Date) => d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });

export default function TicketScan() {
	const { id } = useParams();
	return id ? <Scanner id={id} /> : <Picker />;
}

const day = (d: string | null) => d?.slice(0, 10) ?? null;

type Avail = 'ongoing' | 'upcoming' | 'undated';

/** Hội nghị còn quét vé được — cùng quy tắc nhận đăng ký ở backend (REG_OPEN_SQL):
 * ngày kết thúc (thiếu thì ngày bắt đầu) chưa qua; chưa có ngày thì coi như còn. */
function availability(s: Seminar, today: string): Avail | null {
	const start = day(s.start_date);
	const end = day(s.end_date) ?? start;
	if (!end) return 'undated';
	if (end < today) return null;
	return start && start > today ? 'upcoming' : 'ongoing';
}

const AVAIL_LABEL: Record<Avail, string> = {
	ongoing: 'Đang diễn ra',
	upcoming: 'Sắp diễn ra',
	undated: 'Chưa có ngày',
};
const AVAIL_ORDER: Record<Avail, number> = { ongoing: 0, upcoming: 1, undated: 2 };

function Picker() {
	const [list, setList] = useState<{ s: Seminar; avail: Avail }[] | null>(null);
	const [error, setError] = useState('');

	useEffect(() => {
		// API xếp theo ngày bắt đầu giảm dần → hội nghị sắp/đang diễn ra nằm đầu danh sách
		getSeminars({ scope: 'hosted', limit: 100 })
			.then((r) => {
				const today = todayVN();
				setList(
					r.data
						.map((s) => ({ s, avail: availability(s, today) }))
						.filter((x): x is { s: Seminar; avail: Avail } => x.avail !== null)
						// Đang diễn ra trước, rồi sắp diễn ra gần nhất, cuối cùng là chưa có ngày
						.sort(
							(a, b) =>
								AVAIL_ORDER[a.avail] - AVAIL_ORDER[b.avail] ||
								(day(a.s.start_date) ?? '').localeCompare(day(b.s.start_date) ?? ''),
						),
				);
			})
			.catch((e) => setError(e instanceof Error ? e.message : 'Không tải được danh sách hội nghị'));
	}, []);

	return (
		<div className={styles.page}>
			<header className={styles.header}>
				<div className={styles.headerInner}>
					<Link to='/admin/seminars' className={styles.iconBtn} aria-label='Về danh sách hội thảo'>
						<ChevLSvg />
					</Link>
					<div className={styles.headerText}>
						<div className={styles.title}>Quét vé điểm danh</div>
						<div className={styles.sub}>Chọn hội nghị đang hoặc sắp diễn ra</div>
					</div>
				</div>
			</header>
			<main className={styles.pickerMain}>
				{error && (
					<div className={`${styles.result} ${styles.bad}`} role='alert'>
						<XCircleSvg className={styles.resultIcon} />
						<div className={styles.resultBody}>{error}</div>
					</div>
				)}
				{!list && !error && <InlineLoading />}
				{list?.length === 0 && (
					<div className={styles.emptyBox}>
						<CalendarSvg />
						<p className={styles.emptyTitle}>Không có hội nghị nào đang hoặc sắp diễn ra</p>
						<p className={styles.empty}>
							Chỉ hội nghị do bệnh viện tổ chức và chưa kết thúc mới quét vé được ở đây.
						</p>
					</div>
				)}
				<div className={styles.list}>
					{list?.map(({ s, avail }) => (
						<Link key={s.id} to={`/admin/quet-ve/${s.id}`} className={styles.item}>
							<span className={styles.itemIcon}>
								<QrSvg />
							</span>
							<span className={styles.itemText}>
								<span className={`${styles.badge} ${styles[`badge_${avail}`]}`}>{AVAIL_LABEL[avail]}</span>
								<span className={styles.itemTitle}>{s.title}</span>
								{(avail !== 'undated' || s.date_text || s.location) && (
									<span className={styles.itemSub}>
										<CalendarSvg />
										{[avail !== 'undated' || s.date_text ? seminarWhen(s) : null, s.location]
											.filter(Boolean)
											.join(' · ')}
									</span>
								)}
							</span>
							<ChevRSvg className={styles.itemChev} />
						</Link>
					))}
				</div>
			</main>
		</div>
	);
}

function SoundSvg({ on }: { on: boolean }) {
	return (
		<svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>
			<path d='M11 5 6 9H3v6h3l5 4V5Z' />
			{on ? <path d='M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13' /> : <path d='m16 9 6 6M22 9l-6 6' />}
		</svg>
	);
}

function ScannerSvg() {
	return (
		<svg viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth='2' strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>
			<path d='M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2' />
			<path d='M7 8v8M10.5 8v8M14 8v8M17 8v8' />
		</svg>
	);
}

function ResultCard({ entry }: { entry: Entry | undefined }) {
	if (!entry)
		return (
			<div className={`${styles.result} ${styles.idle}`}>
				<QrSvg className={styles.resultIcon} />
				<div className={styles.resultBody}>
					<div className={styles.resultStatus}>Chưa quét vé nào</div>
					<div className={styles.resultMeta}>
						Quét bằng camera, hoặc cắm máy quét mã cầm tay (USB/Bluetooth) vào là quét được ngay.
					</div>
				</div>
			</div>
		);
	const tone = toneOf(entry);
	return (
		<div className={`${styles.result} ${styles[tone]}`} role='status' aria-live='assertive' key={entry.key}>
			{tone === 'ok' ? (
				<CheckCircleSvg className={styles.resultIcon} />
			) : tone === 'warn' ? (
				<ClockSvg className={styles.resultIcon} />
			) : (
				<XCircleSvg className={styles.resultIcon} />
			)}
			<div className={styles.resultBody}>
				<div className={styles.resultHead}>
					<span className={styles.resultStatus}>
						{tone === 'ok'
							? 'Điểm danh thành công'
							: entry.ok
								? `Đã điểm danh lúc ${formatTimeVN(entry.row.checked_in_at)}`
								: entry.transient
								? 'Chưa điểm danh được'
								: 'Vé không hợp lệ'}
					</span>
					<time className={styles.resultTime}>{clock(entry.at)}</time>
				</div>
				{entry.ok ? (
					<>
						<div className={styles.resultName}>{holderOf(entry.row)}</div>
						{entry.row.organization && <div className={styles.resultOrg}>{entry.row.organization}</div>}
					</>
				) : (
					<div className={styles.resultMeta}>{entry.msg}</div>
				)}
			</div>
		</div>
	);
}

/** Tiêu đề hội nghị (tải 1 lần) + bộ đếm điểm danh. Bộ đếm tải lại khi có SSE 'seminar'
 * (mọi máy quét cùng hội nghị) bằng API đếm nhẹ — KHÔNG dùng useSeminarDetail: hook đó tải
 * lại cả hội nghị kèm danh sách đại biểu + bài kiểm tra sau mỗi lượt quét (2 lần: gọi trực
 * tiếp + SSE), làm máy quét (nhất là điện thoại) khựng khi quét liên tục. */
function useScanCounter(id: string) {
	const [seminar, setSeminar] = useState<Seminar | null>(null);
	const [notFound, setNotFound] = useState(false);
	const [counts, setCounts] = useState<{ total: number; checked: number } | null>(null);
	const reqRef = useRef(0);

	useEffect(() => {
		let alive = true;
		getSeminar(id)
			.then((s) => {
				if (!alive) return;
				if (s) setSeminar(s);
				else setNotFound(true);
			})
			.catch((e) => {
				if (alive && e instanceof ApiError && (e.status === 404 || e.status === 403)) setNotFound(true);
			});
		return () => {
			alive = false;
		};
	}, [id]);

	const reload = useCallback(() => {
		const req = ++reqRef.current;
		getCheckInCounts(id)
			.then((c) => {
				// Phản hồi đến lệch thứ tự → chỉ nhận lần gọi mới nhất
				if (req === reqRef.current) setCounts(c);
			})
			.catch(() => {
				// giữ số cũ — lần quét / sự kiện sau sẽ tải lại
			});
	}, [id]);

	useEffect(reload, [reload]);
	useRealtimeUpdate('seminar', reload);

	// Vừa điểm danh xong trên máy này: tăng ngay, khỏi chờ SSE
	const bump = useCallback(() => setCounts((c) => c && { ...c, checked: Math.min(c.total, c.checked + 1) }), []);

	return { seminar, notFound, counts, bump };
}

function Scanner({ id }: { id: string }) {
	const { seminar, notFound, counts, bump } = useScanCounter(id);
	const [busy, setBusy] = useState(false);
	const [results, setResults] = useState<Entry[]>([]);
	const [sound, setSound] = useState(readSoundPref);
	const seqRef = useRef(0);
	const inflightRef = useRef(0);
	// Mã đã quét gần đây: at = lần cuối đọc được; retryAt = lần trước lỗi mạng/máy chủ →
	// được kiểm tra lại đúng vé này từ thời điểm đó dù vé vẫn nằm trước camera
	const seenRef = useRef(new Map<string, { at: number; retryAt?: number }>());
	// Mã đang chờ server trả lời — không gửi trùng
	const pendingRef = useRef(new Set<string>());

	const total = counts?.total ?? 0;
	const checked = counts?.checked ?? 0;
	const pct = total ? Math.round((checked / total) * 100) : 0;

	const push = (r: Result) => {
		const tone = toneOf(r);
		vibrate(tone);
		if (sound) beep(tone);
		setResults((prev) => [{ ...r, key: ++seqRef.current, at: new Date() }, ...prev].slice(0, 20));
	};

	const handleScan = async (text: string, src: Source) => {
		// Quét liên tục: vé kế tiếp được kiểm tra ngay cả khi vé trước chưa có kết quả.
		const code = codeOf(undoTelex(text));
		const key = code ?? text.trim();
		const seen = seenRef.current;
		const prev = seen.get(key);
		const now = Date.now();
		if (pendingRef.current.has(key)) {
			if (prev) prev.at = now;
			return;
		}
		if (prev) {
			if (src === 'camera') {
				const retry = prev.retryAt != null && now >= prev.retryAt;
				if (!retry && now - prev.at < CAMERA_REPEAT_MS) {
					prev.at = now;
					return;
				}
			} else if (now - prev.at < DEVICE_REPEAT_MS) return;
		}
		seen.set(key, { at: now });
		if (seen.size > 100) for (const [k, v] of seen) if (now - v.at > 60_000) seen.delete(k);
		if (!code) {
			push({
				ok: false,
				msg:
					src === 'device' && hasNonAscii(text)
						? 'Máy quét gõ ra chữ có dấu. Tắt bộ gõ tiếng Việt (Unikey/EVKey → chế độ E) rồi quét lại.'
						: 'Mã QR không phải vé hội nghị.',
			});
			return;
		}
		inflightRef.current++;
		pendingRef.current.add(key);
		setBusy(true);
		try {
			const row = await withTimeout(checkInTicket(id, code), CHECKIN_TIMEOUT_MS);
			push({ ok: true, row });
			if (!row.already) bump();
		} catch (e) {
			// Vé sai / khác hội nghị (4xx) thì giữ chặn đọc lại; lỗi mạng, máy chủ, quá hạn
			// thì cho quét lại đúng vé này
			const transient = !(e instanceof ApiError && (e.status ?? 500) < 500);
			const entry = seen.get(key);
			if (transient && entry) entry.retryAt = Date.now() + RETRY_AFTER_MS;
			push({
				ok: false,
				transient,
				msg:
					e instanceof SlowNetwork
						? 'Mạng chậm, chưa nhận được kết quả. Quét lại vé này để kiểm tra.'
						: e instanceof Error
							? e.message
							: 'Điểm danh thất bại',
			});
		} finally {
			pendingRef.current.delete(key);
			if (--inflightRef.current === 0) setBusy(false);
		}
	};

	const device = useHardwareScanner((text) => {
		// Đang trong sự kiện phím (thao tác người dùng) → mở khóa âm báo kịp cho kết quả
		if (sound) primeAudio();
		void handleScan(text, 'device');
	});

	const toggleSound = () => {
		const next = !sound;
		if (next) primeAudio();
		setSound(next);
		writeSoundPref(next);
	};

	if (notFound)
		return (
			<div className={styles.page}>
				<div className={styles.notFound}>
					<XCircleSvg />
					<p>Không tìm thấy hội nghị.</p>
					<Link to='/admin/quet-ve' className={styles.btnPrimary}>
						Chọn hội nghị khác
					</Link>
				</div>
			</div>
		);

	const latest = results[0];
	const earlier = results.slice(1);
	return (
		<div className={`${styles.page} ${styles.scanPage}`}>
			<header className={styles.header}>
				<div className={styles.headerInner}>
					<Link to='/admin/quet-ve' className={styles.iconBtn} aria-label='Chọn hội nghị khác'>
						<ChevLSvg />
					</Link>
					<div className={styles.headerText}>
						<div className={styles.title}>{seminar?.title ?? 'Đang tải…'}</div>
						{seminar && <div className={styles.sub}>{seminarWhen(seminar)}</div>}
					</div>
					{device.seen && (
						<span
							className={`${styles.device} ${device.focused ? '' : styles.deviceOff}`}
							role='status'
							title={
								device.focused
									? 'Máy quét mã cầm tay: sẵn sàng nhận mã'
									: 'Cửa sổ này đang không được chọn — máy quét sẽ gõ vào ứng dụng khác. Bấm vào trang để nhận lại.'
							}
						>
							<ScannerSvg />
							<span className={styles.deviceText}>{device.focused ? 'Máy quét' : 'Bấm vào trang'}</span>
						</span>
					)}
					<button
						type='button'
						className={styles.iconBtn}
						onClick={toggleSound}
						aria-pressed={sound}
						aria-label={sound ? 'Tắt âm báo' : 'Bật âm báo'}
						title={sound ? 'Tắt âm báo' : 'Bật âm báo'}
					>
						<SoundSvg on={sound} />
					</button>
				</div>
			</header>

			<main className={styles.scanMain}>
				<section className={styles.counter} aria-live='polite' aria-label='Tiến độ điểm danh'>
					<div className={styles.counterRow}>
						<div className={styles.count}>
							<strong>{counts ? checked : '—'}</strong>
							<span>/{counts ? total : '—'}</span>
						</div>
						<div className={styles.countLabel}>
							đã điểm danh
							<span>
								còn {counts ? total - checked : '—'} · {pct}%
							</span>
						</div>
					</div>
					<div className={styles.bar}>
						<div className={styles.barFill} style={{ width: `${pct}%` }} />
					</div>
				</section>

				<div className={styles.camera}>
					<TicketCamera
						onScan={(t) => void handleScan(t, 'camera')}
						checking={busy}
						flash={latest ? { id: latest.key, tone: toneOf(latest) } : null}
					/>
				</div>

				<div className={styles.latest}>
					<ResultCard entry={latest} />
				</div>

				<section className={`${styles.history} ${earlier.length ? '' : styles.historyEmpty}`}>
					<h2 className={styles.historyTitle}>
						Lượt quét trước
						{earlier.length > 0 && <span>{earlier.length}</span>}
					</h2>
					{earlier.length === 0 ? (
						<p className={styles.historyNone}>Chưa có lượt quét nào khác.</p>
					) : (
						<ul className={styles.historyList}>
							{earlier.map((r) => {
								const tone = toneOf(r);
								return (
									<li key={r.key} className={styles[`h_${tone}`]}>
										<span className={styles.hDot} aria-hidden='true' />
										<span className={styles.hText}>
											<span className={styles.hName}>{r.ok ? holderOf(r.row) : r.transient ? 'Chưa điểm danh được' : 'Vé không hợp lệ'}</span>
											<span className={styles.hMeta}>
												{r.ok ? (r.row.already ? 'Đã điểm danh trước' : 'Điểm danh thành công') : r.msg}
											</span>
										</span>
										<time className={styles.hTime}>{clock(r.at)}</time>
									</li>
								);
							})}
						</ul>
					)}
				</section>
			</main>
		</div>
	);
}
