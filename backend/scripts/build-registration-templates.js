#!/usr/bin/env node
/**
 * build-registration-templates.js — dựng 2 mẫu Word của form đăng ký khóa đào tạo
 * liên tục từ bản gốc của phòng Đào tạo (chỉ có dòng chấm "……………", không phải mẫu
 * trộn thư). Đổi các cụm dòng chấm thành thẻ docxtemplater ({ten_the}) NGAY TRONG run
 * cũ nên phông, cỡ chữ, lề, độ rộng bảng giữ nguyên.
 *
 * Dùng: node scripts/build-registration-templates.js [thư-mục-mẫu-gốc] [thư-mục-xuất] [mẫu…]
 *   mặc định: gốc = templates/training/goc, xuất = templates/training; [mẫu…] = application,
 *   external, proposal (bỏ trống = dựng hết) — dựng lẻ 1 mẫu khi chỉ có bản gốc của mẫu đó
 * Mẫu gốc đã bị xóa khỏi repo sau khi chuyển (xem lịch sử git, thư mục goc/);
 * script giữ lại để dựng lại khi phòng Đào tạo đổi mẫu.
 *
 * Thẻ trong mẫu (khai báo ở registrationDocumentService.js):
 *   Đơn (BMĐT.11.011 bản 1.3): kinh_gui ho_ten_hoa ma_nhan_vien ngay_sinh dia_chi_thuong_tru cccd ngay_cap noi_cap
 *        dia_chi dien_thoai email truong_tot_nghiep nam_tn chuyen_nganh_tn khoa_phong
 *        khoa_hoc ngay thang nam ho_ten
 *   Đơn ngoại viện (mẫu "đăng ký đào tạo online" — gửi BGĐ + TT ĐT-CĐT, cam kết học phí):
 *        ho_ten_thuong ngay_sinh dia_chi_thuong_tru cccd ngay_cap noi_cap dia_chi dien_thoai email
 *        truong_tot_nghiep nam_tn trinh_do co_quan khoa_hoc ngay thang nam ho_ten
 *   Tờ trình: khoa_hoa khoa nam ten_lop tu_ngay den_ngay kinh_phi
 *        {#people}stt staff_number full_name birth_year qualification{/people}
 *        ky_thuat co_chung_chi de_xuat khoa_khac ly_do
 */
const fs = require('fs');
const path = require('path');
const PizZip = require('pizzip');

const SRC = process.argv[2] || path.join(__dirname, '../templates/training/goc');
const OUT = process.argv[3] || path.join(__dirname, '../templates/training');

const DOT_RUN = /…[….]*/g;
const WT = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g;
const PARA = /<w:p[ >][\s\S]*?<\/w:p>/g;

const paragraphText = (p) => [...p.matchAll(WT)].map((m) => m[1]).join('');

/** Sửa danh sách đoạn <w:p> theo chỉ số; mỗi sửa kiểm tra đoạn đúng nội dung mong đợi. */
const makeEditor = (xml) => {
	const paras = [...xml.matchAll(PARA)].map((m) => ({ start: m.index, text: m[0] }));
	const edits = new Map();
	const edit = (idx, expect, fn) => {
		const p = paras[idx];
		if (!p) throw new Error(`Không có đoạn ${idx}`);
		if (!paragraphText(p.text).includes(expect))
			throw new Error(`Đoạn ${idx} không chứa "${expect}": "${paragraphText(p.text)}"`);
		edits.set(idx, fn(p.text));
	};
	const build = () => {
		let out = '';
		let pos = 0;
		paras.forEach((p, i) => {
			out += xml.slice(pos, p.start);
			out += edits.has(i) ? edits.get(i) : p.text;
			pos = p.start + p.text.length;
		});
		return out + xml.slice(pos);
	};
	return { edit, build, count: paras.length };
};

/** Thay từng cụm dòng chấm bằng thẻ kế tiếp trong danh sách (null = xóa cụm). */
const dotsToTags = (tags, { gap = '   ' } = {}) => {
	return (p) => {
		const queue = [...tags];
		const result = p.replace(WT, (whole, text) => {
			const next = text.replace(DOT_RUN, (run, offset) => {
				if (!queue.length) throw new Error(`Thiếu thẻ cho cụm dòng chấm: "${text}"`);
				const tag = queue.shift();
				if (tag === null) return '';
				const before = text[offset - 1];
				const after = text[offset + run.length];
				// Cụm chấm dính liền chữ/dấu hai chấm phía trước ⇒ thêm 1 dấu cách để giá trị không dính nhãn
				const lead = before && /[\p{L}:]/u.test(before) ? ' ' : '';
				const trail = after && /\p{L}/u.test(after) ? gap : '';
				return `${lead}{${tag}}${trail}`;
			});
			return `<w:t xml:space="preserve">${next}</w:t>`;
		});
		if (queue.length) throw new Error(`Còn thẻ chưa dùng: ${queue.join(', ')}`);
		return result;
	};
};

/** Thay chữ trong <w:t> bằng hàm — giữ nguyên run. */
const mapTexts = (fn) => (p) =>
	p.replace(WT, (whole, text, offset) => `<w:t xml:space="preserve">${fn(text, offset)}</w:t>`);

/**
 * Điền chữ vào đoạn trống: dùng đúng định dạng "dấu đoạn" (pPr/rPr) làm định dạng chữ,
 * vì ô trống của mẫu mang cỡ chữ ở đó. `tweak` chỉnh định dạng nếu cần.
 */
const fillEmpty =
	(content, tweak = (s) => s) =>
	(p) => {
		if (/<w:t[ >]/.test(p)) throw new Error('Đoạn không trống');
		const m = p.match(/<w:pPr>[\s\S]*?<w:rPr>([\s\S]*?)<\/w:rPr><\/w:pPr>/);
		const inner = tweak(m ? m[1] : '');
		const run = `<w:r><w:rPr>${inner}<w:rtl w:val="0"/></w:rPr><w:t xml:space="preserve">${content}</w:t></w:r>`;
		// Thay run trống đầu tiên; đoạn không có run thì chèn trước </w:p>
		if (/<w:r[ >]/.test(p)) return p.replace(/<w:r[ >][\s\S]*?<\/w:r>/, run);
		return p.replace('</w:p>', `${run}</w:p>`);
	};

const RUN = /<w:r[ >][\s\S]*?<\/w:r>/g;

/** Thêm 1 run chữ cuối đoạn, cùng định dạng run cuối (mẫu chỉ có nhãn "Ngày sinh:", không dòng chấm). */
const appendText = (content) => (p) => {
	const runs = [...p.matchAll(RUN)];
	if (!runs.length) throw new Error('Đoạn không có run để chép định dạng');
	const last = runs[runs.length - 1][0];
	const rPr = (last.match(/<w:rPr>[\s\S]*?<\/w:rPr>/) || [''])[0];
	const lead = /\S$/.test(paragraphText(p)) ? ' ' : '';
	return p.replace(
		/<\/w:p>$/,
		`<w:r>${rPr}<w:t xml:space="preserve">${lead}${content}</w:t></w:r></w:p>`,
	);
};

/** Run toàn khoảng trắng dài (chỗ chừa để viết tay) đầu tiên ⇒ thẻ. */
const blankToTag = (content) => (p) => {
	let done = false;
	const out = mapTexts((t) => {
		if (done || !/^ {5,}$/.test(t)) return t;
		done = true;
		return content;
	})(p);
	if (!done) throw new Error(`Không thấy khoảng trống để đặt "${content}"`);
	return out;
};

/** Căn giữa đoạn (bỏ thụt lề trái) và bỏ các run chỉ có khoảng trắng dùng để canh tay. */
const centerParagraph = (p) => {
	const centered = p.replace(/<w:pPr>([\s\S]*?)<\/w:pPr>/, (whole, inner) => {
		const x = inner.replace(/<w:ind [^>]*\/>/, '').replace(/<w:jc [^>]*\/>/, '');
		// Thứ tự phần tử pPr theo lược đồ OOXML: … spacing, ind, …, jc, …, rPr ⇒ chèn ngay trước rPr
		const at = x.indexOf('<w:rPr>') < 0 ? x.length : x.indexOf('<w:rPr>');
		return `<w:pPr>${x.slice(0, at)}<w:ind w:left="0"/><w:jc w:val="center"/>${x.slice(at)}</w:pPr>`;
	});
	// Run chỉ gồm khoảng trắng (mọi <w:t> của run đều trống) ⇒ bỏ
	return centered.replace(RUN, (r) => {
		const texts = [...r.matchAll(WT)].map((m) => m[1]);
		return texts.length && texts.every((t) => !t.trim()) ? '' : r;
	});
};

const readDocument = (file) => {
	const zip = new PizZip(fs.readFileSync(path.join(SRC, file)));
	return { zip, xml: zip.file('word/document.xml').asText() };
};

const writeTemplate = (zip, xml, file) => {
	zip.file('word/document.xml', xml);
	fs.writeFileSync(
		path.join(OUT, file),
		zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }),
	);
	console.log(`Đã ghi ${file}`);
};

// ---------------------------------------------------------------- Đơn đăng ký
const buildApplication = () => {
	// Mẫu BMĐT.11.011 bản 1.3 (2026-12): bỏ Dân tộc, gộp "Cơ quan / Chuyên ngành đang công tác"
	// thành "Khoa/Phòng/TT đang công tác", không còn dòng mã đăng ký
	const { zip, xml } = readDocument('don-dang-ky-dtlt.goc.docx');
	const ed = makeEditor(xml);
	if (ed.count !== 39) throw new Error(`Mẫu đơn đổi cấu trúc: ${ed.count} đoạn (mong đợi 39)`);

	// "Khoa/Phòng/TT" + cụm chấm (2 run) ⇒ cả cụm do code dựng theo khoa của người đăng ký
	ed.edit(
		10,
		'Khoa/Phòng/TT',
		mapTexts((t) => (t.startsWith('Khoa/Phòng/TT') ? '{kinh_gui}' : /^…[….]*$/.test(t) ? '' : t)),
	);
	// Bản 1.3 tách nhãn và dòng chấm thành run riêng ⇒ dotsToTags không thấy chữ ở trước / sau:
	// thẻ đứng đầu run thì thêm 1 dấu cách, thẻ trường tốt nghiệp thêm khoảng cách trước "Năm TN"
	const spaced = (tags) => (p) =>
		mapTexts((t) => (t.startsWith('{') ? ` ${t}` : t))(dotsToTags(tags)(p));
	ed.edit(12, 'Họ và tên', dotsToTags(['ho_ten_hoa', null]));
	// Thêm dòng "Mã nhân viên" trên "Ngày sinh": chép đoạn đó, bỏ paraId vì mỗi đoạn phải có mã riêng
	ed.edit(13, 'Ngày sinh', (p) => {
		const staff = mapTexts((t) => t.replace('Ngày sinh', 'Mã nhân viên'))(
			spaced(['ma_nhan_vien', null])(p),
		);
		return staff.replace(/ w14:paraId="[^"]*"/, '') + spaced(['ngay_sinh', null])(p);
	});
	// Phòng Đào tạo đổi "Quê quán" thành "Địa chỉ thường trú", bỏ dòng "Thâm niên công tác" (2026-12-25)
	ed.edit(14, 'Quê quán', (p) =>
		mapTexts((t) => t.replace('Quê quán', 'Địa chỉ thường trú'))(
			spaced(['dia_chi_thuong_tru', null])(p),
		),
	);
	ed.edit(15, 'CCD', dotsToTags(['cccd', null]));
	ed.edit(16, 'ơi cấp', (p) =>
		mapTexts((t) => (t === '{noi_cap}' ? ' {noi_cap}' : t))(
			dotsToTags(['ngay_cap', 'noi_cap', null])(p),
		),
	);
	ed.edit(17, 'Địa chỉ liên hệ', dotsToTags(['dia_chi', null]));
	ed.edit(18, 'Điện thoại', spaced(['dien_thoai', null]));
	ed.edit(19, 'Email', spaced(['email', null]));
	ed.edit(20, 'Năm TN', (p) =>
		mapTexts((t) =>
			t === '{truong_tot_nghiep}' ? '{truong_tot_nghiep}   ' : t === '{nam_tn}' ? ' {nam_tn}' : t,
		)(dotsToTags(['truong_tot_nghiep', 'nam_tn', null])(p)),
	);
	// Dòng chấm chia 3 run, 2 run cuối chỉ có dấu "." ⇒ bỏ
	ed.edit(23, '………', (p) =>
		mapTexts((t) => (/^\.+$/.test(t) ? '' : t))(dotsToTags(['chuyen_nganh_tn'])(p)),
	);
	ed.edit(24, 'đang công tác', dotsToTags(['khoa_phong']));
	ed.edit(25, 'Thâm niên', () => '');
	ed.edit(26, 'Khóa đào tạo', dotsToTags(['khoa_hoc', null]));
	// Ngày lập đơn: 2 run ("Nghệ An" + ", ngày … năm") ⇒ run đầu mang cả câu, run sau để trống
	ed.edit(33, 'Nghệ An', (p) => {
		let first = true;
		return mapTexts(() => {
			if (!first) return '';
			first = false;
			return 'Nghệ An, ngày {ngay} tháng {thang} năm {nam}';
		})(centerParagraph(p));
	});
	// Mẫu thụt trái 2 dòng này, dòng tên thì không ⇒ căn giữa cùng lề cho thẳng hàng
	ed.edit(34, 'Người làm đơn', centerParagraph);
	ed.edit(35, 'Ký tên', centerParagraph);
	// Tên in dưới chỗ ký: đoạn trống cuối của ô ký, chữ đậm, chừa chỗ ký phía trên
	ed.edit(36, '', (p) =>
		fillEmpty('{ho_ten}', (x) => x.replace('<w:i/>', '<w:b/><w:bCs/>'))(p).replace(
			'<w:pStyle w:val="ListParagraph"/><w:ind w:left="0"/>',
			// ListParagraph có contextualSpacing: không tắt thì Word bỏ khoảng chừa chỗ ký
			'<w:pStyle w:val="ListParagraph"/><w:spacing w:before="1100"/><w:ind w:left="0"/><w:contextualSpacing w:val="0"/>',
		),
	);

	writeTemplate(zip, ed.build(), 'don-dang-ky-dtlt.docx');
};

// ------------------------------------------------------------------- Tờ trình
const buildProposal = () => {
	const { zip, xml } = readDocument('to-trinh-dtlt.goc.docx');
	const ed = makeEditor(xml);
	if (ed.count !== 87) throw new Error(`Mẫu tờ trình đổi cấu trúc: ${ed.count} đoạn (mong đợi 87)`);

	ed.edit(2, 'KHOA:', dotsToTags(['khoa_hoa']));
	ed.edit(
		8,
		'năm 2026',
		mapTexts((t) => t.replace('2026', '{nam}')),
	);
	ed.edit(12, 'tại Bệnh viện', dotsToTags(['ten_lop'], { gap: ' ' }));
	ed.edit(19, 'năm 2026', (p) =>
		dotsToTags(['khoa'], { gap: ' ' })(mapTexts((t) => t.replace('2026', '{nam}'))(p)),
	);
	ed.edit(21, 'kính trình', dotsToTags(['ten_lop', 'khoa', 'khoa'], { gap: ' ' }));
	ed.edit(33, 'Nội dung lớp học', dotsToTags(['ten_lop']));
	ed.edit(34, 'Từ ngày', dotsToTags(['tu_ngay', 'den_ngay'], { gap: ' ' }));
	ed.edit(
		35,
		'Kinh phí',
		mapTexts((t) => (t.trim().startsWith('…') ? ' {kinh_phi} ' : t)),
	);
	// Mẫu viết "Khoa.………" (dấu chấm thay dấu cách) ⇒ "Khoa {khoa}"
	ed.edit(37, 'đã bố trí', (p) =>
		dotsToTags(['khoa'], { gap: ' ' })(mapTexts((t) => t.replace('Khoa.…', 'Khoa …'))(p)),
	);

	// Bảng danh sách: dòng 2 là dòng lặp ({#people} ô đầu … {/people} ô cuối)
	ed.edit(28, '', fillEmpty('{#people}{stt}'));
	ed.edit(29, '', fillEmpty('{staff_number}'));
	ed.edit(30, '', fillEmpty('{full_name}'));
	ed.edit(31, '', fillEmpty('{birth_year}'));
	ed.edit(32, '', fillEmpty('{qualification}{/people}'));

	// Bảng phân tích nhu cầu: 2 ô đầu (nhân lực hiện có / đang đào tạo) khoa tự ghi
	ed.edit(79, '', fillEmpty('{ten_lop}'));
	ed.edit(80, '', fillEmpty('{ky_thuat}'));
	ed.edit(81, '', fillEmpty('{co_chung_chi}'));
	ed.edit(82, '', fillEmpty('{de_xuat}'));
	ed.edit(83, '', fillEmpty('{khoa_khac}'));
	ed.edit(84, '', fillEmpty('{ly_do}'));

	writeTemplate(zip, ed.build(), 'to-trinh-dtlt.docx');
};

// ------------------------------------------- Đơn ngoại viện (đăng ký đào tạo online)
const buildExternalApplication = () => {
	const { zip, xml } = readDocument('don-dang-ky-ngoai-vien.goc.docx');
	const ed = makeEditor(xml);
	if (ed.count !== 35)
		throw new Error(`Mẫu đơn ngoại viện đổi cấu trúc: ${ed.count} đoạn (mong đợi 35)`);

	ed.edit(10, 'Họ và tên', blankToTag('{ho_ten_thuong}'));
	ed.edit(11, 'Ngày sinh', appendText('{ngay_sinh}'));
	ed.edit(12, 'Địa chỉ thường trú', appendText('{dia_chi_thuong_tru}'));
	ed.edit(13, 'CCCD', appendText('{cccd}'));
	ed.edit(14, 'Nơi cấp', (p) => appendText('{noi_cap}')(blankToTag('{ngay_cap}      ')(p)));
	ed.edit(15, 'Địa chỉ liên hệ', appendText('{dia_chi}'));
	ed.edit(16, 'Điện thoại', appendText('{dien_thoai}'));
	ed.edit(17, 'Email', appendText('{email}'));
	ed.edit(18, 'Năm TN', (p) => appendText('{nam_tn}')(blankToTag(' {truong_tot_nghiep}      ')(p)));
	ed.edit(19, 'Trình độ chuyên môn', appendText('{trinh_do}'));
	ed.edit(20, 'Cơ quan đang công tác', appendText('{co_quan}'));
	ed.edit(21, 'ký học', appendText('{khoa_hoc}'));
	// Ngày lập đơn: mẫu tách "…" thành nhiều run ⇒ run đầu mang cả câu, các run sau để trống
	ed.edit(29, 'Nghệ An', (p) => {
		let first = true;
		return mapTexts(() => {
			if (!first) return '';
			first = false;
			return 'Nghệ An, ngày {ngay} tháng {thang} năm {nam}';
		})(centerParagraph(p));
	});
	// Ô ký: mẫu canh "Người làm đơn" bằng dấu cách ⇒ căn giữa cả 3 dòng cho tên in thẳng hàng
	ed.edit(30, 'Người làm đơn', centerParagraph);
	ed.edit(31, 'Ký tên', centerParagraph);
	ed.edit(32, '', (p) =>
		fillEmpty('{ho_ten}', (s) => s.replace('<w:i/>', '<w:b/><w:bCs/>'))(p).replace(
			'<w:pStyle w:val="ListParagraph"/><w:ind w:left="0"/>',
			// ListParagraph có contextualSpacing: không tắt thì Word bỏ khoảng chừa chỗ ký
			'<w:pStyle w:val="ListParagraph"/><w:spacing w:before="1100"/><w:ind w:left="0"/><w:contextualSpacing w:val="0"/>',
		),
	);
	// Mã đăng ký đã bỏ khỏi đơn (2026-12) — đoạn trống sau bảng ký để nguyên

	writeTemplate(zip, ed.build(), 'don-dang-ky-ngoai-vien.docx');
};

const BUILDERS = {
	application: buildApplication,
	external: buildExternalApplication,
	proposal: buildProposal,
};
const only = process.argv.slice(4);
for (const name of only) if (!BUILDERS[name]) throw new Error(`Không có mẫu "${name}"`);
for (const [name, build] of Object.entries(BUILDERS))
	if (!only.length || only.includes(name)) build();
