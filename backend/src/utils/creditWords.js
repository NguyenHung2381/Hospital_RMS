// Số giờ tín chỉ → chữ / chuỗi hiển thị. Dùng chung cho giấy chứng nhận hội thảo
// (seminars) và Phụ lục 2 (cme).

// ─── Số → chữ (giờ tín chỉ) ─────────────────────────────────────────────────
const DIGITS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu', 'bảy', 'tám', 'chín'];

// 0..999 → chữ (đủ cho số tín chỉ)
const below1000 = (n) => {
	const h = Math.floor(n / 100);
	const t = Math.floor((n % 100) / 10);
	const u = n % 10;
	const parts = [];
	if (h) parts.push(DIGITS[h], 'trăm');
	if (t > 1) parts.push(DIGITS[t], 'mươi');
	else if (t === 1) parts.push('mười');
	else if (h && u) parts.push('lẻ');
	if (u) {
		if (u === 1 && t > 1) parts.push('mốt');
		else if (u === 5 && t > 0) parts.push('lăm');
		else if (u === 4 && t > 1) parts.push('tư');
		else parts.push(DIGITS[u]);
	}
	return parts.join(' ') || DIGITS[0];
};

const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** 3 → "Ba"; 1.5 → "Một phẩy năm"; 12 → "Mười hai" */
const creditsInWords = (n) => {
	if (n == null || !Number.isFinite(Number(n))) return '';
	const [int, dec] = String(Math.round(Number(n) * 100) / 100).split('.');
	let s = below1000(Number(int) % 1000);
	if (dec) s += ' phẩy ' + [...dec].map((d) => DIGITS[+d]).join(' ');
	return capitalize(s);
};

/** 3 → "3"; 1.5 → "1,5" */
const formatCredits = (n) =>
	n == null || !Number.isFinite(Number(n))
		? ''
		: String(Math.round(Number(n) * 100) / 100).replace('.', ',');

module.exports = { creditsInWords, formatCredits };
