// Tăng cường MỌI bảng danh sách (~80 bảng viết tay ở từng feature, không có
// component Table chung) bằng thuộc tính data-* để CSS trong global.css xử lý:
//
// 1. Điện thoại (≤ 640px) — bảng thành danh sách thẻ (`table[data-cards]`):
//    gắn data-label = tiêu đề cột lên từng <td> để hiện nhãn trước giá trị, và
//    data-card-title lên ô tên/tiêu đề đầu tiên để làm đầu thẻ (không nhãn).
//    Bỏ qua bảng trong hộp thoại (ma trận phân quyền, xem trước import…) và bảng
//    gắn `data-mobile-table` (muốn giữ dạng bảng).
// 2. Màn rộng hơn — bảng tràn khung phải cuộn ngang: gắn data-scroll-x, và
//    data-sticky-end nếu cột cuối là cụm nút thao tác → cột đó dính mép phải.
//
// Bảng render lại thì MutationObserver gắn lại; đổi cỡ thì ResizeObserver đo lại.
const MQ = window.matchMedia('(max-width: 640px)');
const ACTION_HEADER = /^(thao tác|hành động|tác vụ)$/i;
// Cột "tên" đủ nghĩa để làm đầu thẻ mà không cần nhãn cột
const TITLE_HEADER = /^(tên|họ tên|họ và tên|người dùng|tài khoản|tiêu đề|đề tài|khóa học|hội thảo|học viên|nhân viên|giảng viên|cán bộ)\b/i;
const TITLE_CELL = '[class*="_cellTitle_"], [class*="_cellLink_"], [class*="_itemName_"]';
const ACTIONS_CELL = '[data-row-actions], [class*="_actionBtns_"]';
// Ô chứa tên (tối đa 3 lớp lồng, như ô avatar + tên) — Table.module.css giữ bề rộng tối thiểu
const TITLE_NEST = [':scope >', ':scope > * >', ':scope > * > * >'].map((p) => `${p} [class*="_cellTitle_"]`).join(', ');

function headerLabels(table: HTMLTableElement): string[] | null {
	const headRow = table.tHead?.rows[table.tHead.rows.length - 1];
	if (!headRow) return null;
	const labels: string[] = [];
	for (const th of Array.from(headRow.cells)) {
		const text = (th.textContent ?? '').trim();
		for (let i = 0; i < th.colSpan; i++) labels.push(text);
	}
	return labels;
}

function bodyRows(table: HTMLTableElement): HTMLTableRowElement[] {
	return [...Array.from(table.tBodies), table.tFoot].flatMap((s) => Array.from(s?.rows ?? []));
}

function setAttr(el: Element, name: string, on: boolean, value = '') {
	if (on) {
		if (el.getAttribute(name) !== value) el.setAttribute(name, value);
	} else if (el.hasAttribute(name)) el.removeAttribute(name);
}

function labelCards(table: HTMLTableElement, rawLabels: string[]) {
	// Cột nút bấm bỏ nhãn → thành hàng nút tràn hết thẻ
	const labels = rawLabels.map((t) => (ACTION_HEADER.test(t) ? '' : t));
	setAttr(table, 'data-cards', true);
	for (const row of bodyRows(table)) {
		let col = 0;
		let seen = 0;
		let titleCell: HTMLTableCellElement | null = null;
		for (const cell of Array.from(row.cells)) {
			// Ô gộp cột (dòng rỗng, dòng chi tiết mở rộng) → không nhãn, tràn hết thẻ
			const label = cell.colSpan > 1 ? '' : (labels[col] ?? '');
			if (cell.getAttribute('data-label') !== label) cell.setAttribute('data-label', label);
			// Nhãn dài (> ~14 ký tự) được xuống 2 dòng thay vì bị cắt "Đăng nhập /…"
			setAttr(cell, 'data-label-long', label.length > 14);
			col += cell.colSpan;

			// Đầu thẻ = cột tên trong 3 ô có nội dung đầu tiên (bỏ ô chọn, STT, ô nút) —
			// không chỉ ô đầu: bảng đề tài có cột "Mã đề tài" đứng trước "Tên đề tài".
			if (!titleCell && seen < 3 && label && label !== 'STT' && label !== '#' && !cell.querySelector(CHECK_ONLY)) {
				seen += 1;
				if (TITLE_HEADER.test(label) || cell.querySelector(TITLE_CELL)) titleCell = cell;
			}
		}
		for (const cell of Array.from(row.cells)) setAttr(cell, 'data-card-title', cell === titleCell);
		setAttr(row, 'data-card-titled', !!titleCell);
	}
}

/** Phần tử cuộn ngang gần nhất chứa bảng (có thể là chính bảng). */
function findScrollParent(table: HTMLElement): HTMLElement | null {
	for (let el: HTMLElement | null = table; el && el !== document.body; el = el.parentElement) {
		const ox = getComputedStyle(el).overflowX;
		if (ox === 'auto' || ox === 'scroll') return el;
	}
	return null;
}
// Nhớ khung cuộn của từng bảng: dò getComputedStyle cả chuỗi cha mỗi lần đo là đọc style
// đồng bộ — trước đây chạy ở mọi khung hình có thay đổi DOM nên trang khựng khi rê chuột,
// mở menu, gõ phím. Xóa khi đổi breakpoint (overflow có thể đổi theo media query).
const scrollBoxes = new WeakMap<HTMLTableElement, HTMLElement | null>();
function scrollParent(table: HTMLTableElement): HTMLElement | null {
	if (!scrollBoxes.has(table)) scrollBoxes.set(table, findScrollParent(table));
	return scrollBoxes.get(table) ?? null;
}

function measureScroll(table: HTMLTableElement) {
	const box = scrollParent(table);
	const overflowing = !!box && box.scrollWidth > box.clientWidth + 1;
	setAttr(table, 'data-scroll-x', overflowing);
	// Cột cuối là cụm nút thao tác? (xét dòng dữ liệu đầu tiên có đủ ô)
	const row = bodyRows(table).find((r) => r.cells.length > 1);
	const last = row?.cells[row.cells.length - 1];
	// Cột dính mép che các cột dữ liệu bên dưới một khoảng = bề rộng của nó (tới khi cuộn hết
	// dòng). Cột thao tác quá rộng so với khung (nút có chữ, khung hẹp) thì không dính — cuộn
	// ngang tới nút còn hơn che mất 1/3 bảng.
	const narrow = !!last && !!box && last.offsetWidth <= box.clientWidth / 3;
	setAttr(table, 'data-sticky-end', overflowing && narrow && !!last?.querySelector(ACTIONS_CELL));
}

const resizeObserver = new ResizeObserver((entries) => {
	for (const e of entries) {
		const el = e.target as HTMLElement;
		const tables = el instanceof HTMLTableElement ? [el] : Array.from(el.querySelectorAll('table'));
		tables.forEach(measureScroll);
	}
});
const observed = new WeakSet<Element>();

// 3. Mọi bảng — thay cho :has() (Chromium 88–89 của người dùng không hiểu, cả luật bị bỏ):
//    data-title-cell (ô chứa tên), data-check-cell (ô chỉ có ô chọn), data-has-check (dòng có ô chọn).
// Ô chọn đứng thẳng trong ô, hoặc bọc trong <label> nới vùng chạm (SelectCheckbox)
const CHECK = ':scope > input[type="checkbox"], :scope > label > input[type="checkbox"]';
const CHECK_ONLY = ':scope > input[type="checkbox"]:only-child, :scope > label:only-child > input[type="checkbox"]:only-child';

function markCells(table: HTMLTableElement) {
	for (const row of bodyRows(table)) {
		let hasCheck = false;
		for (const cell of Array.from(row.cells)) {
			hasCheck ||= !!cell.querySelector(CHECK);
			setAttr(cell, 'data-check-cell', !!cell.querySelector(CHECK_ONLY));
			setAttr(cell, 'data-title-cell', !!cell.querySelector(TITLE_NEST));
		}
		setAttr(row, 'data-has-check', hasCheck);
	}
}

function enhance(table: HTMLTableElement) {
	markCells(table);
	if (table.hasAttribute('data-mobile-table') || table.closest('[class*="modalBackdrop"]')) return;
	const labels = headerLabels(table);
	if (!labels) return;

	if (MQ.matches) labelCards(table, labels);
	else setAttr(table, 'data-cards', false);

	if (!observed.has(table)) {
		observed.add(table);
		resizeObserver.observe(table);
		const box = scrollParent(table);
		if (box && box !== table && !observed.has(box)) {
			observed.add(box);
			resizeObserver.observe(box);
		}
	}
	measureScroll(table);
}

// Chỉ xử lý lại các bảng THỰC SỰ đổi (dirty) thay vì mọi bảng ở mỗi thay đổi DOM: tooltip,
// menu, toast, chữ gõ trong ô nhập… nằm ngoài bảng thì không kích quét nào.
const dirty = new Set<HTMLTableElement>();
let scanAll = false;
let queued = false;
function scan() {
	queued = false;
	const list = scanAll ? Array.from(document.querySelectorAll('table')) : Array.from(dirty);
	scanAll = false;
	dirty.clear();
	for (const t of list) if (t.isConnected) enhance(t);
}
function schedule(table?: HTMLTableElement) {
	if (table) dirty.add(table);
	else scanAll = true;
	if (queued) return;
	queued = true;
	requestAnimationFrame(scan);
}

// Bảng bị ảnh hưởng bởi 1 thay đổi DOM: bảng mới gắn vào trang, dòng / ô trong bảng thêm
// bớt (dữ liệu nạp xong, đổi trang), hoặc chữ tiêu đề cột đổi. Chữ trong ô dữ liệu đổi thì
// không cần gắn nhãn lại; cỡ bảng đổi thì ResizeObserver đã đo.
function onMutations(records: MutationRecord[]) {
	for (const r of records) {
		if (r.type === 'characterData') {
			const t = r.target.parentElement?.closest('thead')?.closest('table');
			if (t) schedule(t as HTMLTableElement);
			continue;
		}
		const inTable = (r.target as Element).closest?.('table');
		if (inTable) schedule(inTable as HTMLTableElement);
		r.addedNodes.forEach((n) => {
			if (n.nodeType !== 1) return;
			const el = n as Element;
			if (el.tagName === 'TABLE') schedule(el as HTMLTableElement);
			else if (el.firstElementChild) el.querySelectorAll('table').forEach((t) => schedule(t));
		});
	}
}

export function initMobileTableCards() {
	new MutationObserver(onMutations).observe(document.body, { childList: true, subtree: true, characterData: true });
	MQ.addEventListener('change', () => {
		document.querySelectorAll('table').forEach((t) => scrollBoxes.delete(t));
		schedule();
	});
	schedule();
}
