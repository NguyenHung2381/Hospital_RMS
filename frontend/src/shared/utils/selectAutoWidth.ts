// Giữ độ rộng ổn định cho <select> khi trình duyệt dùng danh sách tự vẽ
// (`appearance: base-select`, xem styles/select.css). Ở chế độ này ô chọn chỉ
// rộng bằng chữ của mục ĐANG chọn → select không đặt width (thanh lọc…) co giãn
// mỗi lần đổi lựa chọn. Select gốc thì luôn rộng bằng mục dài nhất — ở đây đặt
// min-width theo mục dài nhất để giữ đúng hành vi đó.
// - Chỉ chạy khi base-select thực sự được áp dụng (Chrome/Edge 135+, dùng chuột).
// - min(…, 100%) để không tràn khung hẹp; tôn trọng max-width của module.
// - Số đo cũng ghi vào biến `--select-fit`: phần 100% bị tính là 0 khi flex-wrap
//   đo kích thước nội tại → select phình sau khi xếp dòng, đẩy phần tử kế bên
//   rớt dòng. Thanh lọc của bảng ghi đè bằng giá trị px (Table.module.css).
const MQ = window.matchMedia('(hover: hover) and (pointer: fine)');
const SUPPORTED = typeof CSS !== 'undefined' && CSS.supports('appearance', 'base-select');

const ctx = document.createElement('canvas').getContext('2d');
const signatures = new WeakMap<HTMLSelectElement, string>();

function fit(select: HTMLSelectElement) {
	if (!ctx || select.multiple) return;
	const cs = getComputedStyle(select);
	if (cs.appearance !== 'base-select') {
		if (select.style.minWidth) select.style.minWidth = '';
		select.style.removeProperty('--select-fit');
		signatures.delete(select);
		return;
	}
	const texts = Array.from(select.options, (o) => o.text);
	const font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
	const sig = `${font}|${texts.join('\u0001')}`;
	if (signatures.get(select) === sig) return;
	signatures.set(select, sig);

	ctx.font = font;
	const widest = Math.max(0, ...texts.map((t) => ctx.measureText(t).width));
	const chrome =
		parseFloat(cs.paddingLeft) +
		parseFloat(cs.paddingRight) +
		parseFloat(cs.borderLeftWidth) +
		parseFloat(cs.borderRightWidth);
	let px = Math.ceil(widest + chrome + 2);
	const max = parseFloat(cs.maxWidth);
	if (!Number.isNaN(max)) px = Math.min(px, max);
	select.style.minWidth = `min(${px}px, 100%)`;
	select.style.setProperty('--select-fit', `${px}px`);
}

// Chỉ đo lại các select THỰC SỰ đổi (thêm vào trang, đổi danh sách mục, data-active) —
// trước đây mọi thay đổi DOM (tooltip, menu, gõ phím) đều đọc getComputedStyle mọi select.
const dirty = new Set<HTMLSelectElement>();
let scanAll = false;
let queued = false;
function scan() {
	queued = false;
	const list = scanAll ? Array.from(document.querySelectorAll('select')) : Array.from(dirty);
	scanAll = false;
	dirty.clear();
	for (const s of list) if (s.isConnected) fit(s);
}
function schedule(select?: HTMLSelectElement) {
	if (select) dirty.add(select);
	else scanAll = true;
	if (queued) return;
	queued = true;
	requestAnimationFrame(scan);
}

function onMutations(records: MutationRecord[]) {
	for (const r of records) {
		const target = (r.type === 'characterData' ? r.target.parentElement : r.target) as Element | null;
		const own = target?.closest?.('select');
		if (own) schedule(own as HTMLSelectElement);
		r.addedNodes.forEach((n) => {
			if (n.nodeType !== 1) return;
			const el = n as Element;
			if (el.tagName === 'SELECT') schedule(el as HTMLSelectElement);
			else if (el.firstElementChild) el.querySelectorAll('select').forEach((s) => schedule(s));
		});
		// data-active trên phần tử bọc (thanh lọc) đổi kiểu chữ của select bên trong
		if (r.type === 'attributes' && target && !own) target.querySelectorAll('select').forEach((s) => schedule(s));
	}
}

export function initSelectAutoWidth() {
	if (!SUPPORTED) return;
	new MutationObserver(onMutations).observe(document.body, {
		childList: true,
		subtree: true,
		characterData: true,
		attributes: true,
		attributeFilter: ['data-active'],
	});
	MQ.addEventListener('change', () => schedule());
	// Font Inter nạp sau (swap) → đo lại
	document.fonts?.ready.then(() => {
		document.querySelectorAll('select').forEach((s) => signatures.delete(s));
		schedule();
	});
	schedule();
}
