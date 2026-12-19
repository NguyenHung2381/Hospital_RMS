// Quy tắc cấp / thu hồi chứng chỉ khóa học (certificateService) — test với
// repository giả: không cần DB, không cần khớp chuỗi SQL. Mẫu cho service đã
// tách repository (xem backend/README.md, mục Khuôn module).
const test = require('node:test');
const assert = require('node:assert/strict');
// Thu hồi / xóa chạy trong withTransaction (service destructure lúc nạp) ⇒ CSDL giả có giao dịch,
// cài TRƯỚC khi nạp service. Repository đã thay hàm nên CSDL giả không nhận câu SQL nào.
const fake = require('../support/txFakeDb').install(() => []);

const events = [];
require('../../src/modules/events/eventService').broadcast = (type, payload) =>
	events.push(payload.entity);
const repo = require('../../src/modules/training/courses/certificateRepository');
const service = require('../../src/modules/training/courses/certificateService');
// logger.error gửi cảnh báo (mail / DB) — tắt trong test
const loggedErrors = [];
require('../../src/config/logger').error = (msg) => loggedErrors.push(msg);
// CME đi kèm giấy (courseCmeService) — thay bằng hàm ghi lại lời gọi, không đụng DB
const cme = require('../../src/modules/training/courses/courseCmeService');
const cmeCalls = [];
// Kết quả hoàn thành lấy từ gradebookService.enrollmentOutcome — thay bằng hàm giả
const gradebook = require('../../src/modules/training/courses/gradebookService');
let outcome = { locked: true, result: 'pass', reasons: [] };
gradebook.enrollmentOutcome = async () => outcome;
const LT_COURSE = { course_id: 'KH01', training_type_id: 'TRNTP-DTLT', is_rolling: false };
cme.syncTrainees = async (...args) => cmeCalls.push(['syncTrainees', ...args]);
// Trả số dòng CME đổi (1) như hàm thật; ghi lại `tx` dạng có / không (đối tượng giao dịch giả)
const withdrawMock = async (certId, actorId, { tx, ...opts } = {}) => {
	cmeCalls.push(['withdrawForCertificate', certId, actorId, opts, !!tx]);
	return 1;
};
cme.withdrawForCertificate = withdrawMock;

// Thay toàn bộ hàm của repository cho từng test; ghi lại lời gọi
const fakeRepo = (impl) => {
	impl = { findEnrollmentCourse: () => LT_COURSE, ...impl };
	outcome = { locked: true, result: 'pass', reasons: [] };
	const calls = [];
	for (const name of Object.keys(repo)) {
		repo[name] = async (...args) => {
			calls.push([name, ...args]);
			if (!impl[name]) throw new Error(`repository.${name} không được mong đợi`);
			return impl[name](...args);
		};
	}
	events.length = 0;
	cmeCalls.length = 0;
	fake.reset();
	return calls;
};
const rejectsWith = (p, statusCode, re) =>
	assert.rejects(p, (e) => e.statusCode === statusCode && re.test(e.message));

test('cấp chứng chỉ cho đăng ký đã duyệt: ghi đúng năm hiện tại, phát sự kiện', async () => {
	const calls = fakeRepo({
		findEnrollmentStatus: () => 'approved',
		insert: () => ({ id: 'CERT01', cert_no: 'CC20260001' }),
	});
	const cert = await service.issueCertificate('DK01', 'NV01', '2027-12-31');
	assert.deepEqual(cert, { id: 'CERT01', cert_no: 'CC20260001', cme_error: null });
	assert.deepEqual(calls.at(-1), [
		'insert',
		{
			enrollmentId: 'DK01',
			actorId: 'NV01',
			year: require('../../src/utils/dbTime').vnWall().getUTCFullYear(),
			expiryDate: '2027-12-31',
		},
	]);
	assert.deepEqual(events, ['certificate']);
});

test('năm của số giấy theo giờ VN: 01:00 ngày 1/1/2027 (VN) = 18:00 31/12/2026 UTC ⇒ năm 2027', async () => {
	const calls = fakeRepo({
		findEnrollmentStatus: () => 'approved',
		insert: () => ({ id: 'CERT02', cert_no: 'CC20270001' }),
	});
	const realNow = Date.now;
	Date.now = () => Date.parse('2026-12-31T18:00:00Z');
	try {
		await service.issueCertificate('DK02', 'NV01', null);
	} finally {
		Date.now = realNow;
	}
	assert.equal(calls.at(-1)[1].year, 2027);
});

test('không có đăng ký ⇒ 404; chưa duyệt ⇒ 409; cả hai không ghi gì', async () => {
	let calls = fakeRepo({ findEnrollmentStatus: () => null });
	await rejectsWith(service.issueCertificate('X', 'NV01'), 404, /Không tìm thấy đăng ký/);
	assert.deepEqual(
		calls.map((c) => c[0]),
		['findEnrollmentStatus'],
	);

	calls = fakeRepo({ findEnrollmentStatus: () => 'pending' });
	await rejectsWith(service.issueCertificate('DK02', 'NV01'), 409, /đã được duyệt/);
	assert.deepEqual(
		calls.map((c) => c[0]),
		['findEnrollmentStatus'],
	);
	assert.deepEqual(events, []);
});

test('chưa khóa điểm ⇒ 409, không ghi gì', async () => {
	const calls = fakeRepo({ findEnrollmentStatus: () => 'approved' });
	outcome = { locked: false, result: 'pass', reasons: [] };
	await rejectsWith(service.issueCertificate('DK01', 'NV01'), 409, /chưa được khóa/);
	assert.ok(!calls.some((c) => c[0] === 'insert'));
	assert.deepEqual(events, []);
});

test('chưa đạt / chưa đủ điểm ⇒ 409, kèm lý do', async () => {
	const calls = fakeRepo({ findEnrollmentStatus: () => 'approved' });
	outcome = { locked: true, result: 'fail', reasons: ['Vắng thi lý thuyết'] };
	await rejectsWith(service.issueCertificate('DK01', 'NV01'), 409, /chưa đạt.*Vắng thi lý thuyết/);
	outcome = { locked: true, result: null, reasons: [] };
	await rejectsWith(service.issueCertificate('DK01', 'NV01'), 409, /chưa có đủ điểm/);
	assert.ok(!calls.some((c) => c[0] === 'insert'));
});

test('khóa GPHN / rolling không có bảng điểm ⇒ không áp điều kiện điểm (tiến độ do câu INSERT xét)', async () => {
	for (const course of [
		{ course_id: 'KH02', training_type_id: 'TRNTP-GPHN', is_rolling: false },
		{ course_id: 'KH03', training_type_id: 'TRNTP-CTCV', is_rolling: true },
	]) {
		fakeRepo({
			findEnrollmentCourse: () => course,
			findEnrollmentStatus: () => 'approved',
			insert: () => ({ id: 'CERT09', cert_no: 'CC20260009', course_id: course.course_id }),
		});
		outcome = { locked: false, result: null, reasons: [] };
		assert.equal((await service.issueCertificate('DK09', 'NV01')).id, 'CERT09');
	}
});

test('cấp hàng loạt (verified) không kiểm lại bảng điểm từng người', async () => {
	const calls = fakeRepo({
		findEnrollmentStatus: () => 'approved',
		insert: () => ({ id: 'CERT10', cert_no: 'CC20260010', course_id: 'KH01' }),
	});
	outcome = { locked: false, result: null, reasons: [] };
	await service.issueCertificate('DK10', 'NV01', null, { verified: true });
	assert.ok(!calls.some((c) => c[0] === 'findEnrollmentCourse'));
});

test('đăng ký đã có chứng chỉ (repository trả blocked exists) ⇒ 409, không phát sự kiện', async () => {
	fakeRepo({ findEnrollmentStatus: () => 'approved', insert: () => ({ blocked: 'exists' }) });
	await rejectsWith(service.issueCertificate('DK01', 'NV01'), 409, /đã được cấp chứng chỉ/);
	assert.deepEqual(events, []);
});

test('lỗi 1+4: câu INSERT báo chưa đủ điều kiện ⇒ 409 nêu tên học viên, không ghi CME', async () => {
	fakeRepo({
		findEnrollmentStatus: () => 'approved',
		insert: () => ({ blocked: 'not_completed', trainee_name: 'Nguyễn Văn A', practice: false }),
	});
	// đọc trước giao dịch thấy Đạt (outcome mặc định) nhưng lúc ghi thì không còn
	await rejectsWith(
		service.issueCertificate('DK01', 'NV01'),
		409,
		/cho học viên Nguyễn Văn A: lúc cấp, điểm tổng của học viên chưa khóa hoặc kết quả không còn là Đạt/,
	);
	assert.deepEqual(cmeCalls, []);
	assert.deepEqual(events, []);

	// khóa GPHN: học viên còn đang thực hành
	fakeRepo({
		findEnrollmentCourse: () => ({
			course_id: 'KH02',
			training_type_id: 'TRNTP-GPHN',
			is_rolling: false,
		}),
		findEnrollmentStatus: () => 'approved',
		insert: () => ({ blocked: 'not_completed', trainee_name: 'Trần Thị B', practice: true }),
	});
	await rejectsWith(
		service.issueCertificate('DK02', 'NV01'),
		409,
		/cho học viên Trần Thị B: học viên chưa hoàn thành thực hành/,
	);
	assert.deepEqual(cmeCalls, []);
	assert.deepEqual(events, []);
});

test('thu hồi: không có giấy ⇒ 404; có ⇒ thu hồi trong giao dịch, phát sự kiện', async () => {
	fakeRepo({ lockById: () => null });
	await rejectsWith(service.revokeCertificate('C1', 'cấp nhầm', 'NV01'), 404, /Không tìm thấy/);
	assert.deepEqual(events, []);
	assert.deepEqual(cmeCalls, []);

	const calls = fakeRepo({
		lockById: () => ({ status: 'active', revoke_reason: null }),
		revoke: () => 1,
	});
	assert.deepEqual(await service.revokeCertificate('C1', 'cấp nhầm', 'NV01'), {
		already_revoked: false,
		cme_withdrawn: 1,
	});
	assert.deepEqual(
		calls.map((c) => c.slice(0, 2)),
		[
			['lockById', 'C1'],
			['revoke', { certId: 'C1', reason: 'cấp nhầm', actorId: 'NV01' }],
		],
	);
	// repo.revoke chạy trong đúng giao dịch đã khóa dòng giấy
	assert.ok(calls[1][2], 'revoke phải chạy trong giao dịch');
	assert.equal(calls[1][2], calls[0][2]);
	assert.deepEqual(events, ['certificate', 'cme_record']);
	assert.equal(fake.commits, 1);
});

test('CME đi kèm giấy: cấp ⇒ ghi CME hồ sơ đó; thu hồi / xóa ⇒ CME trong cùng giao dịch, trước khi xóa giấy', async () => {
	fakeRepo({
		findEnrollmentStatus: () => 'approved',
		insert: () => ({ id: 'CERT01', cert_no: 'CC20260001', course_id: 'KH01' }),
	});
	await service.issueCertificate('DK01', 'NV01');
	assert.deepEqual(cmeCalls, [['syncTrainees', 'KH01', 'NV01', { enrollmentId: 'DK01' }]]);

	fakeRepo({ lockById: () => ({ status: 'active', revoke_reason: null }), revoke: () => 1 });
	await service.revokeCertificate('C1', 'cấp nhầm', 'NV01');
	assert.deepEqual(cmeCalls, [
		['withdrawForCertificate', 'C1', 'NV01', { reason: 'cấp nhầm' }, true],
	]);

	const calls = fakeRepo({
		lockById: () => ({ status: 'revoked', revoke_reason: 'cấp nhầm' }),
		deleteById: () => cmeCalls.push(['deleteById']),
	});
	assert.deepEqual(await service.removeCertificate('C1', 'NV01'), { cme_removed: 1 });
	assert.deepEqual(cmeCalls, [
		['withdrawForCertificate', 'C1', 'NV01', { remove: true }, true],
		['deleteById'],
	]);
	assert.deepEqual(
		calls.map((c) => c.slice(0, 2)),
		[
			['lockById', 'C1'],
			['deleteById', 'C1'],
		],
	);
	assert.equal(calls[1][2], calls[0][2]);
	assert.deepEqual(events, ['certificate', 'cme_record']);
});

test('xóa cứng: giấy còn hiệu lực ⇒ 409, không tìm thấy ⇒ 404; không xóa, không đụng CME', async () => {
	const calls = fakeRepo({ lockById: () => ({ status: 'active', revoke_reason: null }) });
	await rejectsWith(service.removeCertificate('C1', 'NV01'), 409, /thu hồi trước/);
	assert.deepEqual(
		calls.map((c) => c[0]),
		['lockById'],
	);
	fakeRepo({ lockById: () => null });
	await rejectsWith(service.removeCertificate('C2', 'NV01'), 404, /Không tìm thấy chứng chỉ/);
	assert.deepEqual(cmeCalls, []);
	assert.deepEqual(events, []);
});

test('ghi CME lỗi không làm hỏng việc cấp giấy', async () => {
	const orig = cme.syncTrainees;
	cme.syncTrainees = async () => {
		throw new Error('DB lỗi');
	};
	try {
		fakeRepo({
			findEnrollmentStatus: () => 'approved',
			insert: () => ({ id: 'CERT02', cert_no: 'CC20260002', course_id: 'KH01' }),
		});
		const cert = await service.issueCertificate('DK02', 'NV01');
		assert.equal(cert.id, 'CERT02');
		assert.equal(cert.cme_error, 'DB lỗi');
		assert.match(loggedErrors.at(-1), /\[course-cme\] cấp giấy: DB lỗi/);
		assert.deepEqual(events, ['certificate']);
	} finally {
		cme.syncTrainees = orig;
	}
});

test('lỗi 2+3: thu hồi / xóa giấy mà bước CME lỗi ⇒ báo lỗi, giao dịch hoàn tác, không phát sự kiện', async () => {
	cme.withdrawForCertificate = async () => {
		throw new Error('CME hỏng');
	};
	try {
		let calls = fakeRepo({
			lockById: () => ({ status: 'active', revoke_reason: null }),
			revoke: () => 1,
		});
		await assert.rejects(service.revokeCertificate('C1', 'x', 'NV01'), /CME hỏng/);
		assert.ok(calls.some((c) => c[0] === 'revoke'));
		assert.deepEqual(
			{ commits: fake.commits, rollbacks: fake.rollbacks },
			{ commits: 0, rollbacks: 1 },
		);
		assert.deepEqual(events, []);

		calls = fakeRepo({
			lockById: () => ({ status: 'revoked', revoke_reason: 'x' }),
			deleteById: () => 1,
		});
		await assert.rejects(service.removeCertificate('C1', 'NV01'), /CME hỏng/);
		// bước CME lỗi ⇒ không tới bước xóa giấy
		assert.ok(!calls.some((c) => c[0] === 'deleteById'));
		assert.deepEqual(
			{ commits: fake.commits, rollbacks: fake.rollbacks },
			{ commits: 0, rollbacks: 1 },
		);
		assert.deepEqual(events, []);
	} finally {
		cme.withdrawForCertificate = withdrawMock;
	}
});

test('lỗi 2: thu hồi lại giấy đã thu hồi — không đổi giấy, vẫn chạy lại bước CME với lý do đã lưu', async () => {
	const calls = fakeRepo({ lockById: () => ({ status: 'revoked', revoke_reason: 'cấp nhầm' }) });
	assert.deepEqual(await service.revokeCertificate('C1', 'lý do mới', 'NV02'), {
		already_revoked: true,
		cme_withdrawn: 1,
	});
	assert.ok(!calls.some((c) => c[0] === 'revoke'), 'không ghi đè lý do / người thu hồi cũ');
	assert.deepEqual(cmeCalls, [
		['withdrawForCertificate', 'C1', 'NV02', { reason: 'cấp nhầm' }, true],
	]);
	// giấy không đổi ⇒ chỉ báo CME đổi
	assert.deepEqual(events, ['cme_record']);
});
