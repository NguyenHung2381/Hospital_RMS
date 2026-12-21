// Bảo vệ dữ liệu cá nhân của form đăng ký khóa học — phần cấu hình được và tự xóa (CSDL giả):
//   - Thông báo xử lý dữ liệu: đoạn "ra nước ngoài" + số tháng lưu theo Cấu hình hệ thống,
//     nội dung khác mặc định ⇒ phiên bản có hậu tố băm; kiểm tra giá trị khi admin lưu
//   - trả lời yêu cầu kèm "ẩn danh hồ sơ ngay": chỉ khi đã thực hiện + loại xóa / rút; ẩn danh
//     TRƯỚC khi đóng; thư báo kết quả vẫn tới email lấy từ trước lúc ẩn danh
//   - job hạn lưu: tắt khi 0 tháng (vẫn dọn file mồ côi); mốc cắt đúng số tháng; lỗi 1 đơn không chặn đơn khác
process.env.JWT_SECRET = 'test-secret';
process.env.TOTP_ENC_KEY = 'a'.repeat(64);
process.env.LOG_LEVEL = 'silent';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

// ─── CSDL giả cho registrationDataRequestService ─────────────────────────────
let adminRows = [];
const log = install(async (text) => {
	if (/UPDATE registration_data_requests/.test(text)) return [{ id: '9' }];
	if (/FROM registration_data_requests q/.test(text))
		return [adminRows.shift() ?? adminRows.at(-1)];
	return [];
});
const row = (over = {}) => ({
	id: '9',
	enrollment_id: 'E9',
	request_type: 'delete',
	content: null,
	status: 'open',
	due_at: new Date(),
	created_at: new Date(),
	resolution: null,
	handled_at: null,
	handled_by_name: null,
	registration_code: 'DKMNPQRSTUVW',
	source: 'external',
	verified_email: 'lan@example.com',
	snapshot: JSON.stringify({ full_name: 'Trần Thị Lan' }),
	anonymized_at: null,
	course_id: 'KH1',
	program_id: null,
	enrollment_status: 'pending',
	course_name: 'Khóa 1',
	program_name: null,
	...over,
});

const mails = [];
require('../../src/modules/notifications/mailService').send = async (m) => {
	mails.push(m);
};
const mailQueue = require('../../src/modules/notifications/mailQueue');
const anonymizer = require('../../src/modules/training/registration/registrationAnonymizeService');
const anonCalls = [];
anonymizer.anonymize = async (id, opts) => {
	anonCalls.push({ id, opts });
	return { anonymized: true, files_removed: 2, documents_kept: 0 };
};
const svc = require('../../src/modules/training/registration/registrationDataRequestService');
const {
	privacyNotice,
	PRIVACY_NOTICE_VERSION,
	DEFAULT_CROSS_BORDER,
} = require('../../src/modules/training/registration/registrationPrivacyNotice');
const privacySettings = require('../../src/modules/training/registration/registrationPrivacySettings');

const itemsOf = (notice, title) => notice.sections.find((s) => s.title === title).items;

test('Thông báo: mặc định giữ phiên bản gốc; đổi đoạn ra nước ngoài / số tháng lưu ⇒ nội dung + phiên bản đổi', () => {
	const base = privacyNotice();
	assert.equal(base.version, PRIVACY_NOTICE_VERSION);
	assert.ok(itemsOf(base, 'Bên được tiếp cận dữ liệu').includes(DEFAULT_CROSS_BORDER));
	// cấu hình đúng mặc định (12 tháng, đoạn ra nước ngoài trống) ⇒ vẫn phiên bản gốc
	assert.equal(
		privacyNotice({ crossBorder: null, retentionMonths: 12 }).version,
		PRIVACY_NOTICE_VERSION,
	);
	assert.ok(itemsOf(base, 'Thời gian xử lý và lưu trữ').some((s) => s.includes('sau 12 tháng')));

	const custom = privacyNotice({
		crossBorder: 'Thư gửi qua Brevo (Pháp).\n\n  Chống bot: Cloudflare (Hoa Kỳ).  ',
		retentionMonths: 18,
	});
	const recipients = itemsOf(custom, 'Bên được tiếp cận dữ liệu');
	assert.ok(recipients.includes('Thư gửi qua Brevo (Pháp).'));
	assert.ok(recipients.includes('Chống bot: Cloudflare (Hoa Kỳ).'));
	assert.equal(recipients.includes(DEFAULT_CROSS_BORDER), false);
	assert.ok(itemsOf(custom, 'Thời gian xử lý và lưu trữ').some((s) => s.includes('sau 18 tháng')));
	assert.match(custom.version, new RegExp(`^${PRIVACY_NOTICE_VERSION}\\.[0-9a-f]{8}$`));
	assert.equal(
		privacyNotice({
			crossBorder: 'Thư gửi qua Brevo (Pháp).\nChống bot: Cloudflare (Hoa Kỳ).',
			retentionMonths: 18,
		}).version,
		custom.version,
	);
	// 0 tháng = không tự xóa ⇒ câu chung chung, không hứa số tháng
	assert.equal(
		itemsOf(privacyNotice({ retentionMonths: 0 }), 'Thời gian xử lý và lưu trữ').some((s) =>
			/sau \d+ tháng/.test(s),
		),
		false,
	);
});

test('Cấu hình: số tháng lưu 0 hoặc 3–120; giá trị lạ ⇒ mặc định 12; đoạn ra nước ngoài tối đa 2000 ký tự', () => {
	const v = privacySettings.validateSetting;
	assert.equal(v('TRAINING_REGISTRATION_RETENTION_MONTHS', '0'), null);
	assert.equal(v('TRAINING_REGISTRATION_RETENTION_MONTHS', '12'), null);
	assert.equal(v('TRAINING_REGISTRATION_RETENTION_MONTHS', ''), null);
	for (const bad of ['1', '2', '121', '6.5', '-3', 'abc'])
		assert.ok(v('TRAINING_REGISTRATION_RETENTION_MONTHS', bad), bad);
	assert.equal(v('TRAINING_PRIVACY_CROSS_BORDER', 'x'.repeat(2000)), null);
	assert.ok(v('TRAINING_PRIVACY_CROSS_BORDER', 'x'.repeat(2001)));
	assert.equal(v('KHAC', '1'), null);
	assert.equal(privacySettings.parseRetentionMonths(undefined), 12);
	assert.equal(privacySettings.parseRetentionMonths('0'), 0);
	assert.equal(privacySettings.parseRetentionMonths('24'), 24);
	assert.equal(privacySettings.parseRetentionMonths('1'), 12, 'quá ngắn ⇒ mặc định, không xóa sớm');
	// Đăng ký vào kiểm tra chung của Cấu hình hệ thống
	assert.ok(
		require('../../src/modules/settings/settingRules').validate(
			'TRAINING_REGISTRATION_RETENTION_MONTHS',
			'2',
		),
	);
});

test('resolve + erase: chỉ khi đã thực hiện và loại xóa / rút; loại khác hoặc từ chối ⇒ 400, không ẩn danh', async () => {
	anonCalls.length = 0;
	await assert.rejects(svc.resolve(9, { status: 'rejected', resolution: 'x', erase: true }, 'U1'), {
		statusCode: 400,
	});
	adminRows = [row({ request_type: 'copy' })];
	await assert.rejects(svc.resolve(9, { status: 'done', resolution: 'x', erase: true }, 'U1'), {
		statusCode: 400,
	});
	adminRows = [row({ status: 'done' })];
	await assert.rejects(svc.resolve(9, { status: 'done', resolution: 'x', erase: true }, 'U1'), {
		statusCode: 409,
	});
	assert.equal(anonCalls.length, 0);
	assert.equal(
		log.some((q) => /UPDATE registration_data_requests/.test(q.text)),
		false,
	);
});

test('resolve + erase: ẩn danh trước khi đóng; thư kết quả tới email lấy trước lúc ẩn danh', async () => {
	anonCalls.length = 0;
	mails.length = 0;
	log.length = 0;
	// Lần đọc 1: trước khi ẩn danh; lần 2: sau khi đóng (email đã bị xóa)
	adminRows = [
		row(),
		row({
			status: 'done',
			verified_email: null,
			snapshot: '{"anonymized":true}',
			anonymized_at: new Date(),
		}),
	];
	const out = await svc.resolve(
		9,
		{ status: 'done', resolution: 'Đã xóa toàn bộ giấy tờ', erase: true },
		'U1',
	);
	assert.deepEqual(
		anonCalls.map((c) => c.id),
		['E9'],
	);
	assert.equal(anonCalls[0].opts.actorId, 'U1');
	assert.equal(out.anonymized, true);
	assert.equal(out.erasable, false);
	await mailQueue.drain();
	assert.equal(mails.length, 1);
	assert.equal(mails[0].to, 'lan@example.com');
	assert.match(mails[0].html, /Trần Thị Lan/);
});

test('adminRow.erasable: chỉ loại xóa / rút, chưa ẩn danh, đơn chưa được nhận học', async () => {
	const pick = async (over) => {
		adminRows = [row(over)];
		return (await svc.list({ status: 'all' }))[0].erasable;
	};
	assert.equal(await pick({}), true);
	assert.equal(await pick({ request_type: 'withdraw_consent' }), true);
	assert.equal(await pick({ request_type: 'copy' }), false);
	assert.equal(await pick({ enrollment_status: 'approved' }), false);
	assert.equal(await pick({ anonymized_at: new Date() }), false);
});

// ─── Job hạn lưu ─────────────────────────────────────────────────────────────
// markOnce giả dùng chung: job destructure markOnce lúc nạp ⇒ chỉ vá 1 lần, trước lần nạp đầu
const marked = new Set();
require('../../src/jobs/dedupe').markOnce = async (job, key) => {
	const k = `${job}|${key}`;
	if (marked.has(k)) return false;
	marked.add(k);
	return true;
};

test('job hạn lưu: 0 tháng ⇒ tắt; có hạn ⇒ ẩn danh từng đơn hết hạn, lỗi 1 đơn không chặn đơn khác', async () => {
	let months = 0;
	privacySettings.retentionMonths = async () => months;
	const job = require('../../src/jobs/registrationRetentionJob');

	let listed = null;
	anonymizer.listExpired = async (cutoff, cutoffDate, limit) => {
		listed = { cutoff, cutoffDate, limit };
		return ['E1', 'E2', 'E3'];
	};
	anonCalls.length = 0;
	anonymizer.anonymize = async (id, opts) => {
		anonCalls.push({ id, opts });
		if (id === 'E2') throw new Error('hỏng');
		return { anonymized: true };
	};

	// File hồ sơ mồ côi dọn cả khi tắt tự xóa; lỗi khi dọn không chặn phần ẩn danh
	let purged = 0;
	anonymizer.purgeOrphanDossierFiles = async () => {
		purged++;
		return 4;
	};
	assert.deepEqual(await job.run(), {
		skipped: false,
		disabled: true,
		anonymized: 0,
		orphanFiles: 4,
	});
	assert.equal(purged, 1);
	assert.equal(listed, null);
	anonymizer.purgeOrphanDossierFiles = async () => {
		throw new Error('đĩa lỗi');
	};
	assert.deepEqual(await job.run(), { skipped: true }, 'mỗi ngày 1 lần');

	marked.clear();
	months = 12;
	const out = await job.run({ limit: 3 });
	assert.equal(out.anonymized, 2);
	assert.equal(out.failed, 1);
	assert.equal(out.more, true);
	assert.equal(out.orphanFiles, 0);
	assert.deepEqual(
		anonCalls.map((c) => c.id),
		['E1', 'E2', 'E3'],
	);
	assert.equal(anonCalls[0].opts.actorId, null);
	assert.equal(listed.limit, 3);
	assert.match(listed.cutoffDate, /^\d{4}-\d{2}-\d{2}$/);
	// Mốc cắt ≈ 12 tháng trước
	const days = (Date.now() - listed.cutoff.getTime()) / 86400000;
	assert.ok(days > 360 && days < 370, String(days));
	assert.equal(job.cutoffDateVN(12, new Date(Date.UTC(2027, 2, 15))), '2026-03-15');
	// Cuối tháng: 31/3 lùi 1 tháng = 28/2 (không tràn sang 3/3 ⇒ ẩn danh sớm hơn lời hứa)
	assert.equal(job.cutoffDateVN(1, new Date(Date.UTC(2027, 2, 31))), '2027-02-28');
	assert.equal(job.cutoffDateVN(12, new Date(Date.UTC(2028, 1, 29))), '2027-02-28');
});

test('job hạn lưu: hỏng giữa chừng ⇒ trả lượt để lần gọi sau làm lại; lượt lỗi ghi dấu, thành công thì xóa dấu', async () => {
	marked.clear();
	privacySettings.retentionMonths = async () => 12;
	anonymizer.purgeOrphanDossierFiles = async () => 0;
	const job = require('../../src/jobs/registrationRetentionJob');

	anonymizer.listExpired = async () => {
		throw new Error('mất kết nối');
	};
	log.length = 0;
	await assert.rejects(job.run(), /mất kết nối/);
	const release = log.find(
		(l) =>
			/DELETE FROM job_execution_log/.test(l.text) &&
			l.inputs.job_name === 'registration_retention',
	);
	assert.ok(release, 'phải xóa dòng đang chạy');
	assert.ok(![...marked].some((k) => k.endsWith(':done')), 'chưa được đánh dấu xong');

	// lần gọi sau: dòng đang chạy đã bị xóa (fakeDb không giữ) ⇒ nhận lại được
	marked.clear();
	let listOpts = null;
	anonymizer.listExpired = async (_c, _d, _l, opts) => {
		listOpts = opts;
		return ['E1', 'E2'];
	};
	anonymizer.anonymize = async (id) => {
		if (id === 'E2') throw new Error('hỏng');
		return { anonymized: true };
	};
	log.length = 0;
	const out = await job.run();
	assert.equal(out.anonymized, 1);
	assert.equal(out.failed, 1);
	assert.equal(listOpts.failedJob, job.FAILED_JOB);
	const mark = log.find((l) => /ON CONFLICT/.test(l.text));
	assert.equal(mark.inputs.key, 'E2');
	assert.equal(mark.inputs.job, job.FAILED_JOB);
	const clear = log.find(
		(l) => /DELETE FROM job_execution_log/.test(l.text) && l.inputs.job_name === job.FAILED_JOB,
	);
	assert.equal(clear.inputs.dedupe_key, 'E1');
	assert.ok(
		[...marked].some((k) => k.endsWith(':done')),
		'xong ⇒ đánh dấu :done',
	);

	// dòng đang chạy có sẵn ⇒ chỉ nhận lại khi quá STALE_MINUTES (UPDATE có điều kiện)
	marked.clear();
	marked.add(`registration_retention|${require('../../src/utils/vnDate').todayKeyVN()}`);
	log.length = 0;
	assert.deepEqual(await job.run(), { skipped: true });
	const take = log.find((l) => /UPDATE job_execution_log SET run_at/.test(l.text));
	assert.match(take.text, /make_interval\(mins => @stale\)/);
	assert.equal(take.inputs.stale, job.STALE_MINUTES);
});
