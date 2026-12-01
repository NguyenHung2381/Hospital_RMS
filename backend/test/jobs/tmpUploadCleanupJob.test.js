// Hardening H060: uploads/_tmp/public không có job dọn — file tạm bị bỏ lại khi tiến trình
// chết giữa request (OOM, kill) không bao giờ được thu hồi.
process.env.LOG_LEVEL = 'silent';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const job = require('../../src/jobs/tmpUploadCleanupJob');

test('H060: xóa file tạm cũ hơn hạn, giữ file mới và thư mục con', async () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rms-tmp-public-'));
	try {
		const old = path.join(dir, 'old.pdf');
		const fresh = path.join(dir, 'fresh.pdf');
		fs.writeFileSync(old, 'x');
		fs.writeFileSync(fresh, 'x');
		fs.mkdirSync(path.join(dir, 'sub'));
		const tenHoursAgo = (Date.now() - 10 * 3600_000) / 1000;
		fs.utimesSync(old, tenHoursAgo, tenHoursAgo);
		fs.utimesSync(path.join(dir, 'sub'), tenHoursAgo, tenHoursAgo);

		const r = await job.run({ dir });
		assert.equal(r.deleted, 1);
		assert.equal(fs.existsSync(old), false);
		assert.equal(fs.existsSync(fresh), true);
		assert.equal(fs.existsSync(path.join(dir, 'sub')), true);
	} finally {
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

test('H060: thư mục chưa tồn tại thì bỏ qua; job được lên lịch trong jobs/index.js', async () => {
	assert.deepEqual(await job.run({ dir: path.join(os.tmpdir(), 'rms-khong-co-thu-muc-nay') }), {
		deleted: 0,
	});
	assert.equal(job.TMP_DIR.endsWith(path.join('_tmp', 'public')), true);
	const src = fs.readFileSync(path.join(__dirname, '../../src/jobs/index.js'), 'utf8');
	assert.match(src, /tmpUploadCleanupJob\.run/);
});
