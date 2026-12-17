// docxMerge.js — ghép nhiều .docx sinh từ cùng 1 mẫu thành 1 file (mỗi bản sang trang mới).
const { lazyRequire } = require('./lazyRequire');
/** @type {typeof import('pizzip')} */
const PizZip = lazyRequire('pizzip');

/**
 * Ghép nhiều .docx sinh từ CÙNG 1 mẫu thành 1 file, mỗi bản sang trang mới (để in 1 lần).
 * Cùng mẫu ⇒ chung styles/rels/media, chỉ cần nối phần thân; id hình vẽ đánh lại cho khỏi trùng.
 */
const mergeDocx = (buffers) => {
	const zip = new PizZip(buffers[0]);
	const parts = buffers.map((b) => {
		const xml = new PizZip(b).file('word/document.xml').asText();
		const m = /^([\s\S]*?<w:body>)([\s\S]*)(<\/w:body>[\s\S]*)$/.exec(xml);
		if (!m) throw new Error('Mẫu .docx không có <w:body>');
		return { head: m[1], inner: m[2], tail: m[3] };
	});
	const bodies = parts.map(({ inner }, i) => {
		if (i === parts.length - 1) return inner;
		// sectPr của thân = cái CUỐI (mẫu trộn thư còn sectPr trong đoạn ngắt section phía trên)
		const at = inner.lastIndexOf('<w:sectPr');
		const bodySect =
			at >= 0 && /^<w:sectPr\b[\s\S]*<\/w:sectPr>\s*$/.test(inner.slice(at)) ? inner.slice(at) : '';
		// Bỏ sectPr cuối thân + các đoạn trống sau nó
		let content = inner
			.slice(0, inner.length - bodySect.length)
			.replace(/(?:<w:p\b[^>]*\/>|<w:p\b[^>]*>\s*<\/w:p>)+$/, '');
		// Chưa kết thúc bằng ngắt section ⇒ thêm ngắt sang trang mới (theo khổ giấy của mẫu)
		if (!/<\/w:sectPr><\/w:pPr><\/w:p>$/.test(content))
			content += `<w:p><w:pPr>${bodySect.replace(/<w:type\b[^>]*\/>/, '')}</w:pPr></w:p>`;
		return content;
	});
	let docPr = 0;
	let spid = 0;
	const body = bodies
		.map((b, i) =>
			i === 0
				? b
				: b
						.replace(/\sw14:(?:paraId|textId)="[^"]*"/g, '')
						.replace(/<w:bookmark(?:Start|End)\b[^>]*\/>/g, ''),
		)
		.join('')
		.replace(/(<wp:docPr\b[^>]*?\bid=")\d+"/g, (_, p) => `${p}${++docPr}"`)
		.replace(/o:spid="_x0000_s\d+"/g, () => `o:spid="_x0000_s${1025 + ++spid}"`);
	zip.file('word/document.xml', parts[0].head + body + parts[0].tail);
	return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' });
};

module.exports = { mergeDocx };
