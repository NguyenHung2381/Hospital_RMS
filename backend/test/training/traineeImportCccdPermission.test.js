// POST /trainees/import-excel: học viên có sẵn chỉ khớp theo CCCD, nên cả xem trước lẫn nhập thật
// đều cho biết CCCD nào đã có hồ sơ. File có CCCD chỉ nhận từ người có trainees:read_sensitive
// (hoặc system:manage) — chặn 403 trước khi đọc / ghi bảng trainees. File không có CCCD vẫn nhập.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { install } = require('../auth/fakeDb');

const KNOWN = '079088005678';
const log = install(async (text) => {
	if (/FROM trainees WHERE national_id IS NOT NULL/.test(text))
		return [{ id: 'HV_KNOWN', national_id: KNOWN, hidden_at: null }];
	return [];
});
const traineeService = require('../../src/modules/training/trainees/traineeService');
const written = [];
traineeService.create = async (data) => {
	written.push(['create', data.full_name]);
	return { id: `HV_NEW${written.length}` };
};
traineeService.update = async (id) => {
	written.push(['update', id]);
	return { id };
};
const router = require('../../src/modules/training/trainees/trainees.routes');

const layer = router.stack.find((l) => l.route?.path === '/import-excel' && l.route.methods.post);
const ctrl = layer.route.stack.at(-1).handle;

const sheet = async (cccds) => {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('S');
	ws.addRow(['Họ và tên', 'CCCD']);
	cccds.forEach((c, i) => ws.addRow([`Thử ${i + 1}`, c]));
	return Buffer.from(await wb.xlsx.writeBuffer());
};

// Trả { status, data } hoặc { err } (lỗi chuyển cho next)
const call = async (user, buffer, dryRun) =>
	new Promise((resolve) => {
		const res = {
			statusCode: 200,
			status(c) {
				this.statusCode = c;
				return this;
			},
			json(b) {
				resolve({ status: this.statusCode, data: b.data });
				return this;
			},
		};
		ctrl({ user, file: { buffer }, body: { dry_run: dryRun ? '1' : '0' } }, res, (err) =>
			resolve({ err }),
		);
	});

const actor = (perms) => ({ id: 'U_IMPORTER', permissions: new Set(perms) });
const touchedTrainees = (from) => log.slice(from).filter((q) => /\btrainees\b/.test(q.text));

test.beforeEach(() => {
	written.length = 0;
});

test('thiếu read_sensitive + file có CCCD ⇒ 403 cả xem trước lẫn nhập thật, không đọc / ghi trainees', async () => {
	const buffer = await sheet(['001088005678', KNOWN]);
	for (const dryRun of [true, false]) {
		const from = log.length;
		const out = await call(actor(['trainees:import']), buffer, dryRun);
		assert.equal(out.err?.statusCode, 403);
		assert.match(out.err.message, /CCCD/);
		assert.deepEqual(touchedTrainees(from), []);
	}
	assert.deepEqual(written, []);
});

test('thiếu read_sensitive + file không có CCCD ⇒ vẫn nhập được, mọi dòng thêm mới', async () => {
	const buffer = await sheet([null, null]);
	const preview = await call(actor(['trainees:import']), buffer, true);
	assert.equal(preview.status, 200);
	assert.deepEqual(
		preview.data.rows.map((r) => r.action),
		['new', 'new'],
	);
	const out = await call(actor(['trainees:import']), buffer, false);
	assert.equal(out.data.inserted, 2);
	assert.equal(out.data.updated, 0);
	assert.deepEqual(
		written.map((w) => w[0]),
		['create', 'create'],
	);
});

test('có trainees:read_sensitive (hoặc system:manage) ⇒ file có CCCD khớp hồ sơ như trước', async () => {
	const buffer = await sheet(['001088005678', KNOWN]);
	for (const perms of [['trainees:import', 'trainees:read_sensitive'], ['system:manage']]) {
		const out = await call(actor(perms), buffer, true);
		const hit = out.data.rows.find((r) => r.action === 'update');
		assert.equal(hit.trainee_id, 'HV_KNOWN');
		assert.equal(out.data.summary.update, 1);
	}
});
