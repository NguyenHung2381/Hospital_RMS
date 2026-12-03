/** Lấy chữ viết tắt từ họ tên (VD: "Nguyễn Văn A" → "NA") */
export function getInitials(name: string | null | undefined): string {
	if (!name) return '?';
	return name
		.replace(/^(GS\.|PGS\.|TS\.|ThS\.|BS\.|KS\.|CN\.|ĐD\.|DS\.)\s*/i, '')
		.split(/\s+/)
		.filter(Boolean)
		.slice(-2)
		.map((w) => w[0])
		.join('')
		.toUpperCase();
}

/** Bỏ dấu tiếng Việt (dùng để tìm kiếm không phân biệt dấu) */
export function removeDiacritics(str: string): string {
	return str
		.normalize('NFD')
		.replace(/[̀-ͯ]/g, '')
		.replace(/đ/g, 'd')
		.replace(/Đ/g, 'D');
}

/** Khóa so khớp khi tìm kiếm: bỏ dấu + chữ thường ("Đinh Văn" → "dinh van") */
export function foldText(str: string): string {
	return removeDiacritics(str).toLowerCase();
}

/** "Mã — Tên chương trình" (chỉ tên nếu không có mã; rỗng nếu chưa gán chương trình) */
export function programLabel(p: { program_code?: string | null; program_name?: string | null }): string {
	if (!p.program_name) return '';
	return p.program_code ? `${p.program_code} — ${p.program_name}` : p.program_name;
}

let tempSeq = 0;
/** Id tạm cho dòng mới chưa lưu (làm key React): "new-<thời điểm>-<số thứ tự>" */
export const nextTempId = () => `new-${Date.now()}-${tempSeq++}`;

/** Chuyển số sang chữ số La Mã (VD: 3 → "III") */
export function toRoman(n: number): string {
	const vals = [1000, 900, 500, 400, 100, 90, 50, 40, 10, 9, 5, 4, 1];
	const syms = [
		'M',
		'CM',
		'D',
		'CD',
		'C',
		'XC',
		'L',
		'XL',
		'X',
		'IX',
		'V',
		'IV',
		'I',
	];
	let result = '';
	for (let i = 0; i < vals.length; i++) {
		while (n >= vals[i]) {
			result += syms[i];
			n -= vals[i];
		}
	}
	return result;
}
