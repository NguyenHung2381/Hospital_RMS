// Hardening H2 — nhật ký hoạt động.
//   H020  che query string của route nội bộ: từ khóa tìm kiếm, giá trị dạng CCCD/SĐT
//   H106  mọi trường lấy từ request có trần (referer, X-Forwarded-For, params, tên file...);
//         file log xoay theo cả kích thước (LOG_MAX_FILE_SIZE), không chỉ theo ngày
process.env.LOG_LEVEL = 'silent';
process.env.LOG_STDOUT = '1';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { redactUrl } = require('../../src/utils/logRedact');

// ─── H020 ────────────────────────────────────────────────────────────────────
test('H020: từ khóa tìm kiếm trên route nội bộ bị che', () => {
	assert.equal(
		redactUrl('/api/v1/trainees?page=2&search=Nguy%E1%BB%85n%20V%C4%83n%20A&limit=20'),
		'/api/v1/trainees?page=2&search=[hidden]&limit=20',
	);
	assert.equal(redactUrl('/api/v1/users/lookup?q=0912345678'), '/api/v1/users/lookup?q=[hidden]');
	assert.equal(
		redactUrl('/api/v1/x?keyword=abc&name_search=b&year=2026'),
		'/api/v1/x?keyword=[hidden]&name_search=[hidden]&year=2026',
	);
});

test('H020: giá trị dạng CCCD / SĐT bị che dù tên tham số là gì; ID, năm, trang giữ nguyên', () => {
	assert.equal(
		redactUrl('/api/v1/trainees?filter=001203004567&department_id=12&year=2026&page=3'),
		'/api/v1/trainees?filter=[hidden]&department_id=12&year=2026&page=3',
	);
	assert.equal(redactUrl('/api/v1/x?f=091%20234%205678'), '/api/v1/x?f=[hidden]');
	// Referer (URL trang SPA) cũng được che
	assert.equal(
		redactUrl('https://rms.vn/hoc-vien?search=001203004567'),
		'https://rms.vn/hoc-vien?search=[hidden]',
	);
});

// ─── H106: trần từng trường ─────────────────────────────────────────────────
test('H106: referer / X-Forwarded-For / params / tên file khổng lồ bị cắt — 1 dòng log có trần', () => {
	const auditLogger = require('../../src/config/auditLogger');
	const lines = [];
	auditLogger.info = (obj) => lines.push(obj);
	const activityLogger = require('../../src/middlewares/activityLogger');

	const handlers = {};
	const res = {
		statusCode: 200,
		writableFinished: true,
		json: (x) => x,
		getHeader: () => undefined,
		on: (ev, fn) => (handlers[ev] = fn),
	};
	const huge = 'a'.repeat(200_000);
	activityLogger(
		{
			method: 'POST',
			originalUrl: `/api/v1/topics/${huge}`,
			params: { id: huge, [`k${huge}`]: 'x' },
			headers: {
				referer: `https://x.vn/${huge}`,
				'user-agent': huge,
				'x-forwarded-for': '10.0.0.1, '.repeat(20_000),
			},
			body: { username: huge },
			files: [{ originalname: `${huge}.pdf`, size: 1, mimetype: huge }],
			ip: '10.0.0.1',
		},
		res,
		() => {},
	);
	handlers.close();
	const line = lines[0];
	assert.ok(line.referer.length <= 501, `referer ${line.referer.length}`);
	assert.ok(line.forwarded_for.length <= 301, `xff ${line.forwarded_for.length}`);
	assert.ok(line.params.id.length <= 201);
	assert.ok(Object.keys(line.params).every((k) => k.length <= 51));
	assert.ok(line.files[0].name.length <= 201);
	assert.ok(line.actor_username.length <= 101);
	assert.ok(line.path.length <= 501);
	assert.ok(JSON.stringify(line).length < 10_000, `dòng log ${JSON.stringify(line).length} ký tự`);
});

// ─── H106: xoay theo kích thước ─────────────────────────────────────────────
test('H106: auditLogger xoay file theo kích thước (LOG_MAX_FILE_SIZE)', () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rms-audit-roll-'));
	const script = `
		const log = require(${JSON.stringify(path.join(__dirname, '../../src/config/auditLogger'))});
		const write = () => { for (let i = 0; i < 50; i++) log.info({ i, pad: 'x'.repeat(200) }, 'activity'); };
		write();
		setTimeout(() => { write(); setTimeout(() => log.flush(() => process.exit(0)), 700); }, 700);
	`;
	const r = spawnSync(process.execPath, ['-e', script], {
		env: {
			...process.env,
			LOG_STDOUT: '',
			LOG_DIR: dir,
			LOG_MAX_FILE_SIZE: '1k',
		},
		timeout: 20_000,
	});
	assert.equal(r.status, 0, String(r.stderr));
	const files = fs.readdirSync(dir).filter((f) => f.startsWith('audit'));
	fs.rmSync(dir, { recursive: true, force: true });
	assert.ok(files.length >= 2, `cần ≥ 2 file, có: ${files}`);
});
