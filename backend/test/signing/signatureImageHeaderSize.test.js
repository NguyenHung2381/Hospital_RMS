// NV19: kích thước ảnh chữ ký phải được kiểm từ header (PNG IHDR / JPEG SOFn / WEBP
// VP8·VP8L·VP8X) TRƯỚC khi loadImage giải mã cả bitmap vào bộ nhớ native.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('zlib');
const { createCanvas } = require('@napi-rs/canvas');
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
