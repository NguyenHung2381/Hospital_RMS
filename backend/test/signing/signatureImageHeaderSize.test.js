// NV19: kích thước ảnh chữ ký phải được kiểm từ header (PNG IHDR / JPEG SOFn / WEBP
// VP8·VP8L·VP8X) TRƯỚC khi loadImage giải mã cả bitmap vào bộ nhớ native.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const { createCanvas, loadImage } = require('@napi-rs/canvas');
const {
	normalizeSignatureImage,
	decodeInput,
	headerSize,
} = require('../../src/modules/signing/signatureImage');

const crcTable = Array.from({ length: 256 }, (_, n) => {
	let c = n;
	for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
	return c >>> 0;
});
const crc32 = (buf) => {
	let c = 0xffffffff;
	for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(td));
	return Buffer.concat([len, td, crc]);
};
// PNG xám 1-bit toàn 0 — nén từng dòng nên không cấp phát cả ảnh khi dựng
const grayPng1bit = (w, h) =>
	new Promise((resolve) => {
		const ihdr = Buffer.alloc(13);
		ihdr.writeUInt32BE(w, 0);
		ihdr.writeUInt32BE(h, 4);
		ihdr[8] = 1; // bit depth
		const def = zlib.createDeflate({ level: 9 });
		const parts = [];
		def.on('data', (d) => parts.push(d));
		const row = Buffer.alloc(Math.ceil(w / 8) + 1);
		for (let y = 0; y < h; y++) def.write(row);
		def.end(() =>
			resolve(
				Buffer.concat([
					Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
					chunk('IHDR', ihdr),
					chunk('IDAT', Buffer.concat(parts)),
					chunk('IEND', Buffer.alloc(0)),
				]),
			),
		);
	});

const dataUrl = (mime, buf) => `data:${mime};base64,${buf.toString('base64')}`;
const isTooBig = (e) => e.statusCode === 400 && /nhỏ hơn 5000×5000/.test(e.message);

test('PNG 1-bit nhỏ khai 20000×20000 ⇒ 400 trước khi giải mã, RSS không tăng', async () => {
	const png = await grayPng1bit(20000, 20000);
	assert.ok(png.length < 200 * 1024, `file thử phải nhỏ, được ${png.length} byte`);
	const before = process.memoryUsage().rss;
	await assert.rejects(normalizeSignatureImage(dataUrl('image/png', png)), isTooBig);
	// Giải mã thật cần ~400MB native; chặn ở header thì gần như không đổi
	const grew = process.memoryUsage().rss - before;
	assert.ok(grew < 64 * 1024 * 1024, `RSS tăng ${(grew / 1048576).toFixed(1)}MB`);
});

test('headerSize đọc đúng kích thước PNG / JPEG / WEBP thật do Skia xuất', async () => {
	const c = createCanvas(321, 123);
	const g = c.getContext('2d');
	g.fillStyle = '#fff';
	g.fillRect(0, 0, 321, 123);
	for (const fmt of ['png', 'jpeg', 'webp']) {
		const buf = await c.encode(/** @type {any} */ (fmt));
		assert.deepEqual(headerSize(buf), { width: 321, height: 123 }, fmt);
	}
});

const riffWebp = (fourcc, body) => {
	const len = Buffer.alloc(4);
	len.writeUInt32LE(body.length);
	const riff = Buffer.alloc(4);
	riff.writeUInt32LE(12 + body.length);
	return Buffer.concat([
		Buffer.from('RIFF'),
		riff,
		Buffer.from('WEBP'),
		Buffer.from(fourcc),
		len,
		body,
	]);
};

test('WEBP VP8 (lossy) và VP8L (lossless) — đọc đúng kích thước khai', () => {
	// VP8: frame tag 3 byte, mã 9D 01 2A, rộng/cao 14 bit LE
	const vp8 = Buffer.alloc(10);
	vp8.set([0x9d, 0x01, 0x2a], 3);
	vp8.writeUInt16LE(16000, 6);
	vp8.writeUInt16LE(300, 8);
	const lossy = riffWebp('VP8 ', vp8);
	assert.deepEqual(headerSize(lossy), { width: 16000, height: 300 });
	assert.throws(() => decodeInput(dataUrl('image/webp', lossy)), isTooBig);
	// VP8L: chữ ký 0x2F, rồi (rộng−1) 14 bit, (cao−1) 14 bit
	const vp8l = Buffer.alloc(5);
	vp8l[0] = 0x2f;
	vp8l.writeUInt32LE((320 - 1) | ((7000 - 1) << 14), 1);
	const lossless = riffWebp('VP8L', vp8l);
	assert.deepEqual(headerSize(lossless), { width: 320, height: 7000 });
	assert.throws(() => decodeInput(dataUrl('image/webp', lossless)), isTooBig);
});

test('JPEG khai SOF 20000×20000 (sau đoạn APP0) ⇒ 400 trước khi giải mã', () => {
	const app0 = Buffer.from([
		0xff,
		0xe0,
		0x00,
		0x10,
		...Buffer.from('JFIF\0'),
		1,
		1,
		0,
		0,
		1,
		0,
		1,
		0,
		0,
	]);
	const sof = Buffer.from([0xff, 0xc2, 0x00, 0x0b, 8, 0x4e, 0x20, 0x4e, 0x20, 1, 1, 0x11, 0]);
	const jpg = Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xd9])]);
	assert.deepEqual(headerSize(jpg), { width: 20000, height: 20000 });
	assert.throws(() => decodeInput(dataUrl('image/jpeg', jpg)), isTooBig);
});

test('WEBP VP8X khai canvas 20000×20000 ⇒ 400', () => {
	const body = Buffer.alloc(10);
	body.writeUIntLE(19999, 4, 3);
	body.writeUIntLE(19999, 7, 3);
	const vp8x = Buffer.concat([Buffer.from('VP8X'), Buffer.from([10, 0, 0, 0]), body]);
	const riff = Buffer.alloc(4);
	riff.writeUInt32LE(4 + vp8x.length);
	const webp = Buffer.concat([Buffer.from('RIFF'), riff, Buffer.from('WEBP'), vp8x]);
	assert.deepEqual(headerSize(webp), { width: 20000, height: 20000 });
	assert.throws(() => decodeInput(dataUrl('image/webp', webp)), isTooBig);
});

test('header cụt / hỏng ⇒ 400 "Không đọc được"', () => {
	const cut = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49]);
	assert.equal(headerSize(cut), null);
	assert.throws(
		() => decodeInput(dataUrl('image/png', cut)),
		(e) => e.statusCode === 400 && /Không đọc được/.test(e.message),
	);
	const jpgNoSof = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02, 0xff, 0xd9]);
	assert.equal(headerSize(jpgNoSof), null);
});

// Skia luôn bọc WEBP trong VP8X (vì gắn ICC profile), nhưng luồng VP8 / VP8L bên trong
// là dữ liệu libwebp thật. Tách ra thành WEBP dạng đơn giản (RIFF + một chunk) — đúng
// bố cục cwebp xuất — để thử headerSize trên file thật thay vì header tự dựng.
const innerChunk = (b, fourcc) => {
	let p = 12;
	while (p + 8 <= b.length) {
		const len = b.readUInt32LE(p + 4);
		const end = p + 8 + len + (len & 1);
		if (b.toString('ascii', p, p + 4) === fourcc) return b.subarray(p, end);
		p = end;
	}
	return null;
};
const simpleWebp = (ch) => {
	const riff = Buffer.alloc(4);
	riff.writeUInt32LE(4 + ch.length);
	return Buffer.concat([Buffer.from('RIFF'), riff, Buffer.from('WEBP'), ch]);
};
const realWebps = async (w, h) => {
	const c = createCanvas(w, h);
	const g = c.getContext('2d');
	g.fillStyle = '#fbfbf8';
	g.fillRect(0, 0, w, h);
	g.strokeStyle = '#1a2a6c';
	g.lineWidth = Math.max(1, Math.min(w, h) / 10);
	g.beginPath();
	g.moveTo(w * 0.2, h * 0.6);
	g.lineTo(w * 0.8, h * 0.4);
	g.stroke();
	const out = {};
	for (const [q, kind] of [
		[80, 'VP8 '],
		[100, 'VP8L'],
	]) {
		const wrapped = await c.encode('webp', q);
		const ch = innerChunk(wrapped, kind);
		assert.ok(ch, `Skia không xuất chunk ${kind}`);
		out[kind] = { wrapped, simple: simpleWebp(ch) };
	}
	return out;
};

test('WEBP thật (VP8 lossy, VP8L lossless): header khớp Skia, sát ngưỡng 5000/5001', async () => {
	for (const [w, h, accept] of [
		[321, 123, true],
		[4999, 7, true],
		[5001, 3, false],
		[3, 5001, false],
	]) {
		const files = await realWebps(w, h);
		for (const [kind, { wrapped, simple }] of Object.entries(files)) {
			const label = `${kind} ${w}×${h}`;
			const img = await loadImage(simple); // file tách ra là WEBP hợp lệ
			assert.deepEqual([img.width, img.height], [w, h], label);
			assert.deepEqual(headerSize(simple), { width: w, height: h }, label);
			assert.deepEqual(headerSize(wrapped), { width: w, height: h }, `${label} (VP8X)`);
			const url = dataUrl('image/webp', simple);
			if (accept) assert.ok(decodeInput(url), label);
			else assert.throws(() => decodeInput(url), isTooBig, label);
		}
	}
});

test('ảnh chữ ký WEBP thật dạng đơn giản đi trọn normalizeSignatureImage', async () => {
	const files = await realWebps(600, 300);
	for (const kind of ['VP8 ', 'VP8L']) {
		const b64 = await normalizeSignatureImage(dataUrl('image/webp', files[kind].simple));
		assert.equal(Buffer.from(b64, 'base64').readUInt32BE(0), 0x89504e47, kind);
	}
});
