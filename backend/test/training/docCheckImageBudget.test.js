// Hồi quy C01: ảnh "bom giải nén" (file vài trăm KB, giải nén ra hàng trăm MB) phải bị bỏ qua TRƯỚC
// khi mupdf giải nén, và luồng kiểm hồ sơ không được giữ bộ nhớ WASM sau mỗi việc.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { PDFDocument, PDFName } = require('pdf-lib');
const { analyze } = require('../../src/modules/training/registration/docCheck/docCheckAnalyzer');

const RUNNER = require.resolve('../../src/modules/training/registration/docCheck/docCheckRunner');

const crcTable = (() => {
	const t = new Uint32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c >>> 0;
	}
	return t;
})();
const crc32 = (/** @type {Buffer} */ buf) => {
	let c = 0xffffffff;
	for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
	return (c ^ 0xffffffff) >>> 0;
};
const chunk = (/** @type {string} */ type, /** @type {Buffer} */ data) => {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(td));
	return Buffer.concat([len, td, crc]);
};

/** Nén `rows` dòng giống hệt nhau theo luồng (không giữ cả ảnh đã giải nén trong bộ nhớ). */
const deflateRows = (/** @type {Buffer} */ row, /** @type {number} */ rows) =>
	new Promise((resolve, reject) => {
		const d = zlib.createDeflate({ level: 9 });
		/** @type {Buffer[]} */
		const parts = [];
		d.on('data', (c) => parts.push(c));
		d.on('error', reject);
		d.on('end', () => resolve(Buffer.concat(parts)));
		let y = 0;
		const pump = () => {
			while (y < rows) {
				y++;
				if (!d.write(row)) return void d.once('drain', pump);
			}
			d.end();
		};
		pump();
	});

/** PNG xám 8-bit side×side, toàn điểm ảnh `value`. */
const makePng = async (/** @type {number} */ side, value = 0) => {
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(side, 0);
	ihdr.writeUInt32BE(side, 4);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 0; // xám
	const row = Buffer.alloc(side + 1, value);
	row[0] = 0; // bộ lọc None
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', await deflateRows(row, side)),
		chunk('IEND', Buffer.alloc(0)),
	]);
};

let dir;
test.before(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), 'doccheck-budget-'));
});
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const write = (/** @type {string} */ name, /** @type {Buffer} */ buf) => {
	const p = path.join(dir, name);
	fs.writeFileSync(p, buf);
	return p;
};

test('PNG 12000×12000 (vài trăm KB, giải nén ~137 MB) ⇒ skipped image_too_large, không giải nén', async () => {
	const png = await makePng(12000);
	assert.ok(png.length < 1024 * 1024, `bom nhỏ: ${png.length} byte`);
	const before = process.memoryUsage().rss;
	const res = await analyze({
		filePath: write('bomb.png', png),
		mime: 'image/png',
		kind: 'degree',
		source: 'registration',
	});
	assert.equal(res.status, 'skipped');
	assert.equal(res.reason, 'image_too_large');
	assert.match(res.sha256, /^[0-9a-f]{64}$/);
	// Đã giải nén thì RSS tăng hàng trăm MB; chặn trước khi giải nén thì không
	assert.ok(process.memoryUsage().rss - before < 100 * 1024 * 1024);
});

test('PNG mang đuôi .pdf vẫn bị chặn theo nội dung; hồ sơ học viên (chỉ kiểm chữ ký) cũng vậy', async () => {
	const png = await makePng(12000);
	const res = await analyze({
		filePath: write('bomb.pdf', png),
		mime: 'application/pdf',
		kind: 'trainee_document',
		source: 'trainee_document',
		signature: true,
	});
	assert.equal(res.status, 'skipped');
	assert.equal(res.reason, 'image_too_large');
});

test('JPEG khai 20000×20000 trong SOF ⇒ skipped trước khi giải mã', async () => {
	const sof = Buffer.from([
		0xff, 0xc0, 0x00, 0x0b, 0x08, 0x4e, 0x20, 0x4e, 0x20, 0x01, 0x01, 0x11, 0x00,
	]);
	const jpg = Buffer.concat([Buffer.from([0xff, 0xd8]), sof, Buffer.from([0xff, 0xd9])]);
	const res = await analyze({
		filePath: write('bomb.jpg', jpg),
		mime: 'image/jpeg',
		kind: 'degree',
		source: 'registration',
	});
	assert.equal(res.status, 'skipped');
	assert.equal(res.reason, 'image_too_large');
});

test('PDF nhúng ảnh 7000×7000 ⇒ skipped image_too_large', async () => {
	const doc = await PDFDocument.create();
	const page = doc.addPage([300, 200]);
	const side = 7000;
	const data = await deflateRows(Buffer.alloc(side), side);
	const img = doc.context.register(
		doc.context.stream(data, {
			Type: 'XObject',
			Subtype: 'Image',
			Width: side,
			Height: side,
			ColorSpace: 'DeviceGray',
			BitsPerComponent: 8,
			Filter: 'FlateDecode',
		}),
	);
	page.node.setXObject(PDFName.of('Im1'), img);
	const content = doc.context.register(doc.context.stream('q 300 0 0 200 0 0 cm /Im1 Do Q', {}));
	page.node.set(PDFName.of('Contents'), content);
	const pdf = Buffer.from(await doc.save({ useObjectStreams: false }));
	const res = await analyze({
		filePath: write('bomb-embedded.pdf', pdf),
		mime: 'application/pdf',
		kind: 'degree',
		source: 'registration',
	});
	assert.equal(res.status, 'skipped');
	assert.equal(res.reason, 'image_too_large');
});

test('ảnh nhỏ bình thường vẫn được kiểm (không bị chặn nhầm)', async () => {
	const res = await analyze({
		filePath: write('small.png', await makePng(600, 255)),
		mime: 'image/png',
		kind: 'degree',
		source: 'registration',
	});
	assert.equal(
		res.status === 'done' || res.reason === 'ocr_unavailable',
		true,
		JSON.stringify(res),
	);
	assert.notEqual(res.reason, 'image_too_large');
});

test('docCheckRunner: mỗi việc một luồng, xong việc là dừng luồng (trả bộ nhớ WASM)', async () => {
	const wt = require('worker_threads');
	const Orig = wt.Worker;
	let created = 0;
	let exited = 0;
	wt.Worker = class extends Orig {
		constructor(...args) {
			super(...args);
			created++;
			this.once('exit', () => exited++);
		}
	};
	delete require.cache[RUNNER];
	let runner;
	try {
		runner = require(RUNNER);
	} finally {
		wt.Worker = Orig;
	}
	try {
		const file = write('runner.png', await makePng(600, 255));
		for (let i = 0; i < 2; i++) {
			const res = await runner.run({
				filePath: file,
				mime: 'image/png',
				kind: 'degree',
				source: 'registration',
			});
			assert.match(res.sha256, /^[0-9a-f]{64}$/);
		}
		const deadline = Date.now() + 10_000;
		while (exited < created && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
		assert.equal(created, 2, 'mỗi việc tạo luồng mới');
		assert.equal(exited, 2, 'luồng đã dừng sau khi xong việc');
	} finally {
		await runner.stop();
		delete require.cache[RUNNER];
	}
});
