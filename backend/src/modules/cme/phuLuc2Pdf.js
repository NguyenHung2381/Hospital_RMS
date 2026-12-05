/**
 * phuLuc2Pdf.js — giấy chứng nhận tham gia cập nhật kiến thức y khoa liên tục theo mẫu
 * Phụ lục II Thông tư 32/2023/TT-BYT (A4 dọc). Dùng cho:
 *   - học viên hoàn thành khóa đào tạo, bồi dưỡng ngắn hạn (Điều 4 khoản 1 điểm i) — kể cả
 *     học viên ngoài viện, không cần tài khoản;
 *   - hoạt động ghi nhận độc lập đã được duyệt (vd học ở nước ngoài — Điều 8 khoản 2).
 * Hội nghị, hội thảo in theo mẫu PDF riêng của từng hội nghị (seminarCertificateService).
 * Font Inter đóng kèm (src/assets/fonts) — đủ dấu tiếng Việt.
 */
const fs = require('fs');
const path = require('path');
const { lazyRequire } = require('../../utils/lazyRequire');
const { dateKey } = require('../../utils/vnDate');
const { creditsInWords, formatCredits } = require('../seminars/certificate/certificateRender');

/** @type {typeof import('pdf-lib')} */
const PDFLib = lazyRequire('pdf-lib');
/** @type {any} */
const fontkit = lazyRequire('@pdf-lib/fontkit');

const FONT_DIR = path.join(__dirname, '../../assets/fonts');
/** @type {{ regular: Buffer, bold: Buffer } | undefined} */
let fontBytes;
const fonts = () =>
	(fontBytes ??= {
		regular: fs.readFileSync(path.join(FONT_DIR, 'Inter-Regular.ttf')),
		bold: fs.readFileSync(path.join(FONT_DIR, 'Inter-Bold.ttf')),
	});

/** 'YYYY-MM-DD' | Date → { d, m, y } (chuỗi rỗng khi không có ngày) */
const parts = (v) => {
	const k = dateKey(v);
	if (!k) return { d: '....', m: '....', y: '......' };
	return { d: k.slice(8, 10), m: k.slice(5, 7), y: k.slice(0, 4) };
};
const longDate = (v) => {
	const p = parts(v);
	return `ngày ${p.d} tháng ${p.m} năm ${p.y}`;
};

/** Ông / Bà theo giới tính lưu trong hồ sơ ('male' / 'female' / 'Nam' / 'Nữ'…); không rõ ⇒ "Ông/Bà". */
const titleOf = (gender) => {
	const g = String(gender ?? '')
		.trim()
		.toLowerCase();
	if (['male', 'nam', 'm'].includes(g)) return 'Ông';
	if (['female', 'nữ', 'nu', 'f'].includes(g)) return 'Bà';
	return 'Ông/Bà';
};

/**
 * @typedef {{
 *   facility: string, cert_no: string, gender?: string|null, full_name: string,
 *   dob?: unknown, organization?: string|null,
 *   form: string, content?: string|null, responsible?: string|null,
 *   from_date?: unknown, to_date?: unknown, lessons?: number|null, credits: number|null,
 *   place: string, issue_date?: unknown, signer_title: string, signer_name?: string|null,
 * }} PhuLuc2Data
 */

/**
 * Dựng 1 giấy (1 trang). `lessons` null ⇒ dòng "Số tiết" ghi "—" (không phải khóa ngắn hạn).
 * @param {PhuLuc2Data} c
 * @returns {Promise<Buffer>}
 */
const renderPhuLuc2 = async (c) => {
	const { PDFDocument, rgb } = PDFLib;
	const doc = await PDFDocument.create();
	doc.registerFontkit(fontkit);
	const f = fonts();
	const regular = await doc.embedFont(f.regular, { subset: true });
	const bold = await doc.embedFont(f.bold, { subset: true });
	doc.setTitle(`Giấy chứng nhận CME ${c.cert_no}`);
	doc.setAuthor(c.facility);
	doc.setSubject('Phụ lục II Thông tư 32/2023/TT-BYT');

	const W = 595.28;
	const H = 841.89;
	const page = doc.addPage([W, H]);
	const ink = rgb(0.08, 0.09, 0.11);
	const M = 62; // lề trái/phải phần nội dung

	// Khung viền đôi
	const frame = (inset, thickness) =>
		page.drawRectangle({
			x: inset,
			y: inset,
			width: W - inset * 2,
			height: H - inset * 2,
			borderColor: ink,
			borderWidth: thickness,
		});
	frame(24, 1.6);
	frame(29, 0.5);

	const width = (s, font, size) => font.widthOfTextAtSize(String(s), size);
	const text = (s, x, y, { font = regular, size = 12 } = {}) =>
		page.drawText(String(s), { x, y, size, font, color: ink });
	const centerIn = (s, x0, x1, y, opts = {}) => {
		const font = opts.font ?? regular;
		const size = opts.size ?? 12;
		text(s, x0 + (x1 - x0 - width(s, font, size)) / 2, y, opts);
	};
	/** Cắt chuỗi thành các dòng vừa `max` */
	const wrap = (s, font, size, max) => {
		const out = [];
		for (const para of String(s ?? '').split(/\r?\n/)) {
			let line = '';
			for (const w of para.split(/\s+/).filter(Boolean)) {
				const next = line ? `${line} ${w}` : w;
				if (width(next, font, size) > max && line) {
					out.push(line);
					line = w;
				} else line = next;
			}
			out.push(line);
		}
		return out;
	};

	// ── Phần đầu: tên cơ sở + số (trái), quốc hiệu (phải)
	const leftX0 = 40;
	const leftX1 = 250;
	const rightX0 = 250;
	const rightX1 = W - 40;
	let yl = H - 70;
	// Tên cơ sở: thu nhỏ chữ (tới 9pt) để nằm 1 dòng; vẫn dài thì xuống dòng
	const facility = c.facility.toUpperCase();
	let fs = 11;
	while (fs > 9 && width(facility, bold, fs) > leftX1 - leftX0) fs -= 0.5;
	for (const line of wrap(facility, bold, fs, leftX1 - leftX0)) {
		centerIn(line, leftX0, leftX1, yl, { font: bold, size: fs });
		yl -= 15;
	}
	page.drawLine({
		start: { x: (leftX0 + leftX1) / 2 - 30, y: yl + 6 },
		end: { x: (leftX0 + leftX1) / 2 + 30, y: yl + 6 },
		thickness: 0.6,
		color: ink,
	});
	yl -= 12;
	centerIn(`Số: ${c.cert_no}`, leftX0, leftX1, yl, { size: 11.5 });

	let yr = H - 70;
	centerIn('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', rightX0, rightX1, yr, { font: bold, size: 11 });
	yr -= 15;
	const motto = 'Độc lập - Tự do - Hạnh phúc';
	centerIn(motto, rightX0, rightX1, yr, { font: bold, size: 12 });
	const mw = width(motto, bold, 12);
	const mx = rightX0 + (rightX1 - rightX0 - mw) / 2;
	page.drawLine({
		start: { x: mx, y: yr - 4 },
		end: { x: mx + mw, y: yr - 4 },
		thickness: 0.6,
		color: ink,
	});

	// ── Tiêu đề
	let y = Math.min(yl, yr) - 62;
	centerIn('GIẤY CHỨNG NHẬN', 0, W, y, { font: bold, size: 22 });
	y -= 26;
	centerIn('THAM GIA CẬP NHẬT KIẾN THỨC Y KHOA LIÊN TỤC', 0, W, y, { font: bold, size: 13.5 });
	y -= 18;
	centerIn('TRONG KHÁM BỆNH, CHỮA BỆNH', 0, W, y, { font: bold, size: 13.5 });
	y -= 44;

	// ── Nội dung: "Nhãn: giá trị", giá trị dài xuống dòng thẳng cột với giá trị
	const SIZE = 12.5;
	const LINE = 19;
	const field = (label, value, { boldValue = false, gap = 7 } = {}) => {
		const lw = width(label, regular, SIZE);
		text(label, M, y, { size: SIZE });
		const font = boldValue ? bold : regular;
		const vx = M + lw + 4;
		// Dòng sau thẳng cột giá trị; nhãn dài (mục 3) thì thụt nhẹ từ lề
		const cx = vx - M <= 130 ? vx : M + 18;
		const words = String(value || '').split(/\s+/).filter(Boolean);
		let line = '';
		let x = vx;
		for (const w of words) {
			const next = line ? `${line} ${w}` : w;
			if (width(next, font, SIZE) > W - M - x && line) {
				text(line, x, y, { font, size: SIZE });
				y -= LINE;
				x = cx;
				line = w;
			} else line = next;
		}
		text(line, x, y, { font, size: SIZE });
		y -= LINE + gap;
	};

	field('Chứng nhận:', `${titleOf(c.gender)} ${c.full_name}`, { boldValue: true });
	const dob = dateKey(c.dob);
	field('Sinh ngày:', dob ? `${dob.slice(8, 10)}/${dob.slice(5, 7)}/${dob.slice(0, 4)}` : '');
	field('Đơn vị công tác:', c.organization || '');
	y -= 4;
	for (const line of wrap(
		'Đã hoàn thành cập nhật kiến thức y khoa liên tục với các nội dung như sau:',
		regular,
		SIZE,
		W - M * 2,
	)) {
		text(line, M, y, { size: SIZE });
		y -= LINE;
	}
	y -= 7;
	field('1. Hình thức:', c.form);
	field('2. Nội dung/chủ đề:', c.content || '');
	field('3. Đơn vị/cá nhân chịu trách nhiệm:', c.responsible || '');
	const from = parts(c.from_date);
	const to = parts(c.to_date ?? c.from_date);
	field(
		'4. Thời gian',
		`từ ngày ${from.d} tháng ${from.m} năm ${from.y} đến ngày ${to.d} tháng ${to.m} năm ${to.y}`,
	);
	field(
		'5. Số tiết:',
		c.lessons === null || c.lessons === undefined ? '—' : formatCredits(c.lessons),
	);
	y -= 6;
	const credits = formatCredits(c.credits);
	field('Quy đổi tương đương:', credits ? `${credits} giờ tín chỉ` : '', { boldValue: true, gap: 2 });
	if (credits) field('(Bằng chữ:', `${creditsInWords(c.credits)} giờ tín chỉ)`);

	// ── Nơi, ngày cấp + chữ ký (phải)
	const sx0 = W / 2 - 10;
	const sx1 = W - 40;
	let ys = Math.min(y - 18, 250);
	centerIn(`${c.place}, ${longDate(c.issue_date)}`, sx0, sx1, ys, { size: 12 });
	ys -= 20;
	for (const line of wrap(c.signer_title.toUpperCase(), bold, 12.5, sx1 - sx0)) {
		centerIn(line, sx0, sx1, ys, { font: bold, size: 12.5 });
		ys -= 16;
	}
	centerIn('(Ký tên, đóng dấu, ghi rõ họ tên)', sx0, sx1, ys, { size: 10.5 });
	if (c.signer_name) centerIn(c.signer_name, sx0, sx1, ys - 92, { font: bold, size: 12.5 });

	return Buffer.from(await doc.save());
};

module.exports = { renderPhuLuc2, titleOf, _test: { parts, longDate } };
