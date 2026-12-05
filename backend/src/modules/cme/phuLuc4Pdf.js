/**
 * phuLuc4Pdf.js — "Thông báo cơ sở cập nhật kiến thức y khoa liên tục trong khám bệnh, chữa
 * bệnh" theo mẫu Phụ lục IV Thông tư 32/2023/TT-BYT (áp dụng cho cơ sở tổ chức khóa đào tạo,
 * bồi dưỡng ngắn hạn — khoản 5 Điều 9). A4 dọc, nhiều trang khi nội dung dài.
 */
const fs = require('fs');
const path = require('path');
const { lazyRequire } = require('../../utils/lazyRequire');
const { dateKey } = require('../../utils/vnDate');

/** @type {typeof import('pdf-lib')} */
const PDFLib = lazyRequire('pdf-lib');
/** @type {any} */
const fontkit = lazyRequire('@pdf-lib/fontkit');

const FONT_DIR = path.join(__dirname, '../../assets/fonts');
let fontBytes;
const fonts = () =>
	(fontBytes ??= {
		regular: fs.readFileSync(path.join(FONT_DIR, 'Inter-Regular.ttf')),
		bold: fs.readFileSync(path.join(FONT_DIR, 'Inter-Bold.ttf')),
	});

const dmy = (v) => {
	const k = dateKey(v);
	return k ? `${k.slice(8, 10)}/${k.slice(5, 7)}/${k.slice(0, 4)}` : '';
};
const longDate = (v) => {
	const k = dateKey(v);
	return k
		? `ngày ${k.slice(8, 10)} tháng ${k.slice(5, 7)} năm ${k.slice(0, 4)}`
		: 'ngày .... tháng .... năm ......';
};

/**
 * @param {{
 *   facility_name: string, facility_address?: string|null, facility_phone?: string|null,
 *   head_name?: string|null, notice_no?: string|null, notice_date: unknown, place: string,
 *   programs: { name: string, version?: string|null, issue_decision_no?: string|null,
 *     issue_decision_date?: unknown, source_org?: string|null, documents: string[] }[],
 *   lecturers_summary?: string|null, capability?: string|null, management?: string|null,
 *   signer_title: string,
 * }} n
 * @returns {Promise<Buffer>}
 */
const renderPhuLuc4 = async (n) => {
	const { PDFDocument, rgb } = PDFLib;
	const doc = await PDFDocument.create();
	doc.registerFontkit(fontkit);
	const f = fonts();
	const regular = await doc.embedFont(f.regular, { subset: true });
	const bold = await doc.embedFont(f.bold, { subset: true });
	doc.setTitle('Thông báo cơ sở cập nhật kiến thức y khoa liên tục');
	doc.setAuthor(n.facility_name);
	doc.setSubject('Phụ lục IV Thông tư 32/2023/TT-BYT');

	const W = 595.28;
	const H = 841.89;
	const M = 62;
	const BOTTOM = 60;
	const ink = rgb(0.08, 0.09, 0.11);
	let page = doc.addPage([W, H]);
	let y = H - 64;
	const width = (s, font, size) => font.widthOfTextAtSize(String(s), size);
	const ensure = (h) => {
		if (y - h < BOTTOM) {
			page = doc.addPage([W, H]);
			y = H - 64;
		}
	};
	const text = (s, x, yy, font = regular, size = 12) =>
		page.drawText(String(s), { x, y: yy, size, font, color: ink });
	const centerIn = (s, x0, x1, yy, font = regular, size = 12) =>
		text(s, x0 + (x1 - x0 - width(s, font, size)) / 2, yy, font, size);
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
	/** Đoạn văn: nhãn đậm (tùy chọn) + nội dung, xuống dòng thụt `indent` */
	const para = (label, value, { indent = 0, size = 12, gap = 6, line = 17 } = {}) => {
		const x = M + indent;
		const max = W - M - x;
		if (label) {
			const lw = width(label, bold, size);
			const lines = wrap(value || '', regular, size, max - lw - 4);
			ensure(line);
			text(label, x, y, bold, size);
			text(lines[0] ?? '', x + lw + 4, y, regular, size);
			y -= line;
			// Các dòng sau thụt về đầu đoạn
			const rest = wrap(lines.slice(1).join(' '), regular, size, max);
			for (const l of rest.filter(Boolean)) {
				ensure(line);
				text(l, x, y, regular, size);
				y -= line;
			}
		} else {
			for (const l of wrap(value || '', regular, size, max)) {
				ensure(line);
				text(l, x, y, regular, size);
				y -= line;
			}
		}
		y -= gap;
	};

	// Quốc hiệu
	centerIn('CỘNG HÒA XÃ HỘI CHỦ NGHĨA VIỆT NAM', 0, W, y, bold, 12);
	y -= 16;
	const motto = 'Độc lập - Tự do - Hạnh phúc';
	centerIn(motto, 0, W, y, bold, 12.5);
	const mw = width(motto, bold, 12.5);
	page.drawLine({
		start: { x: (W - mw) / 2, y: y - 4 },
		end: { x: (W + mw) / 2, y: y - 4 },
		thickness: 0.6,
		color: ink,
	});
	y -= 40;
	for (const l of wrap(
		'THÔNG BÁO CƠ SỞ CẬP NHẬT KIẾN THỨC Y KHOA LIÊN TỤC TRONG KHÁM BỆNH, CHỮA BỆNH',
		bold,
		14,
		W - M * 2,
	)) {
		centerIn(l, 0, W, y, bold, 14);
		y -= 19;
	}
	centerIn(
		'(Áp dụng đối với cơ sở tổ chức các khóa đào tạo, bồi dưỡng ngắn hạn)',
		0,
		W,
		y,
		regular,
		11,
	);
	y -= 18;
	if (n.notice_no) {
		centerIn(`Số: ${n.notice_no}`, 0, W, y, regular, 11);
		y -= 16;
	}
	y -= 14;

	para('I. Thông tin đơn vị', '', { size: 12.5, gap: 4 });
	para('1. Tên cơ sở cập nhật kiến thức y khoa liên tục:', n.facility_name, { indent: 14 });
	para('2. Địa chỉ:', n.facility_address || '', { indent: 14 });
	para('3. Điện thoại:', n.facility_phone || '', { indent: 14 });
	para('4. Người đứng đầu:', n.head_name || '', { indent: 14 });
	para('5. Ngày cập nhật:', dmy(n.notice_date), { indent: 14, gap: 12 });

	para('II. Năng lực tổ chức các khóa đào tạo, bồi dưỡng ngắn hạn', '', { size: 12.5, gap: 4 });
	para('1. Chương trình:', n.programs.length ? '' : '(chưa gắn chương trình)', {
		indent: 14,
		gap: 2,
	});
	n.programs.forEach((p, i) => {
		const parts = [
			p.version ? `phiên bản ${p.version}` : '',
			p.issue_decision_no
				? `${p.source_org ? 'áp dụng theo' : 'ban hành theo'} quyết định số ${p.issue_decision_no}${p.issue_decision_date ? ` ngày ${dmy(p.issue_decision_date)}` : ''}`
				: '',
			p.source_org ? `chương trình của ${p.source_org}` : '',
		].filter(Boolean);
		para(`${i + 1})`, `${p.name}${parts.length ? ` (${parts.join('; ')})` : ''}`, {
			indent: 28,
			gap: 2,
		});
	});
	y -= 4;
	para('2. Tài liệu:', '', { indent: 14, gap: 2 });
	n.programs.forEach((p, i) => {
		para(
			`${i + 1})`,
			p.documents.length
				? `${p.name}: ${p.documents.join('; ')}`
				: `${p.name}: (chưa có tài liệu trong hệ thống)`,
			{ indent: 28, gap: 2 },
		);
	});
	y -= 4;
	para('3. Giảng viên:', n.lecturers_summary || '', { indent: 14 });
	para('4. Năng lực chuyên môn:', n.capability || '', { indent: 14 });
	para('5. Tổ chức quản lý:', n.management || '', { indent: 14, gap: 18 });

	// Chữ ký
	ensure(150);
	const sx0 = W / 2 - 10;
	const sx1 = W - 40;
	centerIn(`${n.place}, ${longDate(n.notice_date)}`, sx0, sx1, y, regular, 12);
	y -= 20;
	for (const l of wrap(n.signer_title.toUpperCase(), bold, 12.5, sx1 - sx0)) {
		centerIn(l, sx0, sx1, y, bold, 12.5);
		y -= 16;
	}
	centerIn('(Ký tên, đóng dấu, ghi rõ họ tên)', sx0, sx1, y, regular, 10.5);
	if (n.head_name) centerIn(n.head_name, sx0, sx1, y - 90, bold, 12.5);

	return Buffer.from(await doc.save());
};

module.exports = { renderPhuLuc4 };
