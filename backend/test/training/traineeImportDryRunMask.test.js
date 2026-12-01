// Dry-run nhập học viên (POST /trainees/import-excel, dry_run=1) cho người KHÔNG có
// trainees:read_sensitive: không được cho biết CCCD trong file có khớp học viên nào không
// (bỏ action / trainee_id / cảnh báo hồ sơ ẩn, che CCCD) — nếu không, tải file thử nhiều CCCD
// là dò ra CCCD đầy đủ, điều mà danh sách học viên đã cố ý chặn.
const test = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');
const { install } = require('../auth/fakeDb');

const KNOWN = '079088005678';
const log = install(async (text) => {
	if (/FROM trainees WHERE national_id IS NOT NULL/.test(text))
		return [{ id: 'HV_KNOWN', national_id: KNOWN, hidden_at: new Date('2026-01-01T00:00:00Z') }];
	return [];
});
const router = require('../../src/modules/training/trainees/trainees.routes');

const layer = router.stack.find((l) => l.route?.path === '/import-excel' && l.route.methods.post);
const ctrl = layer.route.stack.at(-1).handle;

const call = async (user) => {
	const wb = new ExcelJS.Workbook();
	const ws = wb.addWorksheet('S');
	ws.addRow(['Họ và tên', 'CCCD']);
	for (const c of ['001088005678', KNOWN, '079099005678']) ws.addRow(['Thử', c]);
	const buffer = Buffer.from(await wb.xlsx.writeBuffer());
	return new Promise((resolve, reject) => {
		const res = {
			statusCode: 200,
			status(c) {
				this.statusCode = c;
				return this;
			},
			json(b) {
				resolve(b.data);
				return this;
			},
		};
		ctrl({ user, file: { buffer }, body: { dry_run: '1' } }, res, (e) =>
			e ? reject(e) : resolve(null),
		);
	});
};

const actor = (perms) => ({ id: 'U_IMPORTER', permissions: new Set(perms) });

test('chỉ có trainees:import: dry-run không lộ CCCD nào khớp, không ghi gì', async () => {
	const from = log.length;
	const out = await call(actor(['trainees:import']));
	assert.equal(out.dry_run, true);
	assert.equal(out.masked, true);
	assert.equal(out.rows.length, 3);
	for (const r of out.rows) {
		assert.equal('action' in r, false);
		assert.equal('trainee_id' in r, false);
		assert.equal(r.national_id, '••••5678');
		assert.deepEqual(r.warnings, []);
	}
	// Hàng khớp và không khớp giống hệt nhau (trừ số dòng)
	const strip = ({ row: _r, ...x }) => x;
	assert.deepEqual(strip(out.rows[1]), strip(out.rows[0]));
	assert.equal(out.summary.total, 3);
	assert.equal('new' in out.summary, false);
	assert.equal('update' in out.summary, false);
	assert.deepEqual(out.warnings, []);
	assert.ok(!JSON.stringify(out).includes(KNOWN));
	assert.ok(!JSON.stringify(out).includes('HV_KNOWN'));
	assert.equal(log.slice(from).filter((q) => /INSERT|UPDATE|DELETE/i.test(q.text)).length, 0);
});

test('có trainees:read_sensitive (hoặc system:manage): dry-run đầy đủ như trước', async () => {
	for (const perms of [['trainees:import', 'trainees:read_sensitive'], ['system:manage']]) {
		const out = await call(actor(perms));
		const hit = out.rows.find((r) => r.action === 'update');
		assert.equal(hit.trainee_id, 'HV_KNOWN');
		assert.equal(hit.national_id, KNOWN);
		assert.match(hit.warnings.join(' '), /đang bị ẩn/);
		assert.equal(out.summary.update, 1);
		assert.equal(out.summary.new, 2);
	}
});
