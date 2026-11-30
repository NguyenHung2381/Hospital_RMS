// Bảng điểm (gradebookService) — lưu dở, hoàn tác và tranh chấp:
//   1. lưu điểm thi lại: mỗi lần thi trước lấy BẢN SỬA MỚI NHẤT rồi mới so điểm cao nhất
//      (điểm nhập nhầm 8 đã sửa còn 3 không được giữ lại);
//   2. lượt lưu đang chạy không ghi đè điểm vừa bị cán bộ khác khóa (xem lại khóa trong giao dịch);
//   3. hai yêu cầu mở thi lại chồng nhau chỉ tiêu 1 lượt, lần thi ghi lịch sử lấy từ câu UPDATE;
//   4. khóa bảng chốt kết quả cùng giao dịch; khóa lại tính bù dòng đã khóa còn thiếu kết quả;
//   5. gửi lại thao tác mở khóa không ghi thêm lịch sử khi không dòng nào được mở.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../support/txFakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};

/** @type {any} */
let world;
const resetWorld = () => {
	world = {
		// loadRows: bảng điểm đọc TRƯỚC giao dịch (có thể đã cũ)
		rows: {},
		// ensureGradeRow: dòng grades đọc trong giao dịch
		grades: {},
		// grade_history hiện có
		history: [],
		// lần thi lý thuyết đang lưu trong CSDL (cho câu mở thi lại)
		dbAttempt: 1,
		// dòng trả về từ UPDATE … RETURNING của mở khóa
		unlockReturn: [],
	};
};
resetWorld();

const baseRow = {
	trainee_id: 'T1',
	program_id: 'P1',
	program_name: 'CT',
	theory_hours: 10,
	practice_hours: 0,
	exam_parts: null,
	theory_score: null,
	practice_score: null,
	theory_flag: null,
	practice_flag: null,
	theory_attempt: 1,
	practice_attempt: 1,
	score: null,
	result: null,
	classification: null,
	note: null,
	locked_at: null,
	locked_by: null,
	entrance_score: null,
	certificate_id: null,
};
const LOCKED_AT = new Date('2026-11-01T00:00:00Z');

// Làm theo đúng ý câu SQL tìm điểm tốt nhất các lần trước: có ROW_NUMBER … rn = 1 thì chỉ lấy
// bản ghi mới nhất mỗi lần thi; có lọc 'unlock' thì bỏ ảnh chụp lúc mở khóa.
const bestOf = (/** @type {string} */ text, /** @type {any} */ inputs) => {
	let hs = world.history.filter(
		(/** @type {any} */ h) =>
			h.enrollment_id === inputs.enrollment_id &&
			h.part === inputs.part &&
			h.attempt_no < inputs.attempt_no,
	);
	if (/source <> 'unlock'/.test(text))
		hs = hs.filter((/** @type {any} */ h) => h.source !== 'unlock');
	if (/PARTITION BY h\.attempt_no ORDER BY h\.id DESC/.test(text) && /rn = 1/.test(text)) {
		const last = new Map();
		for (const h of [...hs].sort((a, b) => a.id - b.id)) last.set(h.attempt_no, h);
		hs = [...last.values()];
	}
	const scores = hs.map((/** @type {any} */ h) => h.score).filter((s) => s != null);
	return [{ best: scores.length ? Math.max(...scores) : null }];
};

const fake = install((text, inputs) => {
	if (/SELECT \* FROM system_settings/.test(text)) return [];
	if (/SELECT e\.id AS enrollment_id, e\.trainee_id/.test(text)) {
		const only = Object.keys(inputs)
			.filter((k) => /^e\d+$/.test(k))
			.map((k) => inputs[k]);
		return Object.values(world.rows)
			.filter((r) => !only.length || only.includes(r.enrollment_id))
			.map((r) => ({ ...r }));
	}
	if (/FROM grades g WHERE g\.enrollment_id = @enrollment_id/.test(text)) {
		const g = world.grades[inputs.enrollment_id];
		return g ? [{ ...g }] : [];
	}
	if (/FROM grade_history/.test(text) && /best/.test(text)) return bestOf(text, inputs);
	if (/SELECT course_id FROM course_enrollments WHERE id = @id/.test(text))
		return [{ course_id: 'KH1' }];
	// Mở thi lại: CSDL chỉ tăng khi điều kiện trong câu còn đúng
	if (/UPDATE grades SET theory_attempt = theory_attempt \+ 1/.test(text)) {
		const ok =
			(inputs.attempt === undefined || inputs.attempt === world.dbAttempt) &&
			(inputs.max_attempt === undefined || world.dbAttempt < inputs.max_attempt);
		if (!ok) return [];
		world.dbAttempt += 1;
		return /RETURNING/.test(text) ? [{ attempt: world.dbAttempt }] : undefined;
	}
	if (/UPDATE grades SET locked_at = NULL/.test(text))
		return /RETURNING/.test(text) ? world.unlockReturn : undefined;
	return undefined;
});

require('../../src/modules/training/courses/courseCmeService').syncLecturers = async () => {};
const gradebook = require('../../src/modules/training/courses/gradebookService');

test.beforeEach(() => {
	fake.reset();
	resetWorld();
});

const historyWrites = () => fake.written(/INSERT INTO grade_history/);

test('1. thi lại: lần thi trước lấy bản sửa mới nhất (8 nhập nhầm, sửa còn 3) ⇒ thi lại 6 thì giữ 6', async () => {
	world.rows.E1 = {
		...baseRow,
		enrollment_id: 'E1',
		trainee_name: 'HV1',
		grade_id: 'G1',
		theory_attempt: 2,
	};
	world.grades.E1 = { id: 'G1', locked_at: null, theory_attempt: 2, practice_attempt: 1 };
	world.history = [
		{ id: 1, enrollment_id: 'E1', part: 'theory', attempt_no: 1, score: 8, source: 'manual' },
		{ id: 2, enrollment_id: 'E1', part: 'theory', attempt_no: 1, score: 3, source: 'manual' },
		{ id: 3, enrollment_id: 'E1', part: 'theory', attempt_no: 2, score: null, source: 'retake' },
	];

	assert.deepEqual(
		await gradebook.saveBulk('KH1', [{ enrollment_id: 'E1', theory_score: 6 }], 'U1'),
		{
			saved: 1,
		},
	);
	const [up] = fake.written(/UPDATE grades SET theory_score = @score/);
	assert.equal(up.inputs.score, 6, 'không được lấy lại điểm 8 đã sửa');
	// Lịch sử vẫn ghi điểm thật của lần thi lại
	assert.equal(historyWrites()[0].inputs.score, 6);
	assert.equal(historyWrites()[0].inputs.attempt_no, 2);
});

test('1. thi lại thấp hơn bản sửa cuối của lần trước ⇒ giữ bản sửa cuối (3), không phải 8', async () => {
	world.rows.E1 = {
		...baseRow,
		enrollment_id: 'E1',
		trainee_name: 'HV1',
		grade_id: 'G1',
		theory_attempt: 2,
	};
	world.grades.E1 = { id: 'G1', locked_at: null, theory_attempt: 2, practice_attempt: 1 };
	world.history = [
		{ id: 1, enrollment_id: 'E1', part: 'theory', attempt_no: 1, score: 8, source: 'manual' },
		{ id: 2, enrollment_id: 'E1', part: 'theory', attempt_no: 1, score: 3, source: 'manual' },
	];
	await gradebook.saveBulk('KH1', [{ enrollment_id: 'E1', theory_score: 2 }], 'U1');
	assert.equal(fake.written(/UPDATE grades SET theory_score = @score/)[0].inputs.score, 3);
	assert.equal(historyWrites()[0].inputs.score, 2);
});

test('2. bảng bị khóa sau lúc đọc, trước lúc ghi ⇒ 409, không ghi điểm / ghi chú / lịch sử', async () => {
	// Lúc đọc trước giao dịch: chưa khóa; trong giao dịch (dòng đã giữ khóa): đã khóa
	world.rows.E1 = { ...baseRow, enrollment_id: 'E1', trainee_name: 'HV1', grade_id: 'G1' };
	world.grades.E1 = { id: 'G1', locked_at: LOCKED_AT, theory_attempt: 1, practice_attempt: 1 };

	await assert.rejects(
		gradebook.saveBulk('KH1', [{ enrollment_id: 'E1', theory_score: 7, note: 'x' }], 'U1'),
		(/** @type {any} */ err) => err.statusCode === 409 && /vừa được khóa/.test(err.message),
	);
	assert.deepEqual(fake.written(/UPDATE grades|INSERT INTO grade_history/), []);
	assert.equal(fake.rollbacks, 1);
	// Khóa dòng trong cùng giao dịch: lượt khóa bảng đang chạy phải xong trước khi đọc
	const find = fake.log.find((l) => /FROM grades g WHERE g\.enrollment_id/.test(l.text));
	assert.match(find?.text ?? '', /FOR UPDATE/);
	assert.notEqual(find?.scope, 'pool');

	// Chỉ sửa ghi chú cũng bị chặn
	fake.reset();
	await assert.rejects(
		gradebook.saveBulk('KH1', [{ enrollment_id: 'E1', note: 'ghi chú mới' }], 'U1'),
		(/** @type {any} */ err) => err.statusCode === 409,
	);
	assert.deepEqual(fake.written(/UPDATE grades/), []);
});

test('2. đối chứng: dòng vẫn chưa khóa trong giao dịch ⇒ lưu bình thường', async () => {
	world.rows.E1 = { ...baseRow, enrollment_id: 'E1', trainee_name: 'HV1', grade_id: 'G1' };
	world.grades.E1 = { id: 'G1', locked_at: null, theory_attempt: 1, practice_attempt: 1 };
	assert.deepEqual(
		await gradebook.saveBulk('KH1', [{ enrollment_id: 'E1', theory_score: 7 }], 'U1'),
		{
			saved: 1,
		},
	);
	assert.equal(fake.written(/UPDATE grades SET theory_score = @score/).length, 1);
});

test('3. hai yêu cầu mở thi lại chồng nhau (cùng đọc lần thi 1) ⇒ chỉ tiêu 1 lượt, 1 mục lịch sử', async () => {
	// Cả hai cùng đọc: trượt lý thuyết, lần 1, còn 1 lượt (GRADE_MAX_RETAKES mặc định 1)
	world.rows.E1 = {
		...baseRow,
		enrollment_id: 'E1',
		trainee_name: 'HV1',
		grade_id: 'G1',
		theory_score: 3,
	};
	const results = await Promise.allSettled([
		gradebook.retake('E1', 'theory', 'U1'),
		gradebook.retake('E1', 'theory', 'U2'),
	]);
	assert.deepEqual(results.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
	const failed = /** @type {PromiseRejectedResult} */ (
		results.find((r) => r.status === 'rejected')
	);
	assert.equal(failed.reason.statusCode, 409);
	assert.equal(world.dbAttempt, 2, 'bộ đếm chỉ tăng 1');
	const hist = historyWrites();
	assert.equal(hist.length, 1);
	assert.equal(hist[0].inputs.attempt_no, 2);
	assert.equal(hist[0].inputs.source, 'retake');
	assert.equal(hist[0].inputs.note, 'Thi lại lần 1');
	// Câu tăng lượt có điều kiện: lần thi đã đọc + giới hạn + chưa khóa
	const up = fake.written(/theory_attempt = theory_attempt \+ 1/)[0];
	assert.match(up.text, /theory_attempt = @attempt AND theory_attempt < @max_attempt/);
	assert.match(up.text, /locked_at IS NULL/);
	assert.deepEqual([up.inputs.attempt, up.inputs.max_attempt], [1, 2]);
});

test('3. lần thi ghi lịch sử lấy từ RETURNING của câu UPDATE', async () => {
	world.rows.E1 = {
		...baseRow,
		enrollment_id: 'E1',
		trainee_name: 'HV1',
		grade_id: 'G1',
		theory_score: 3,
	};
	await gradebook.retake('E1', 'theory', 'U1');
	const hist = historyWrites();
	assert.equal(hist.length, 1);
	assert.equal(hist[0].inputs.attempt_no, world.dbAttempt);
});

const lockWorld = () => {
	// E1: chưa khóa; E2: đã khóa nhưng thiếu kết quả (lần khóa cũ lỗi giữa chừng);
	// E3: đã khóa, kết quả đã chốt là Trượt (dù dữ liệu tính ra Đạt) — phải giữ nguyên
	const mk = (/** @type {string} */ e, /** @type {any} */ extra) => ({
		...baseRow,
		enrollment_id: e,
		trainee_name: `HV ${e}`,
		grade_id: `G_${e}`,
		theory_score: 9,
		...extra,
	});
	world.rows = {
		E1: mk('E1', {}),
		E2: mk('E2', { locked_at: LOCKED_AT }),
		E3: mk('E3', { locked_at: LOCKED_AT, score: 4, result: 'fail', classification: null }),
	};
	world.grades = {
		E1: { id: 'G_E1', locked_at: null, theory_attempt: 1, practice_attempt: 1 },
		E2: { id: 'G_E2', locked_at: LOCKED_AT, theory_attempt: 1, practice_attempt: 1 },
		E3: { id: 'G_E3', locked_at: LOCKED_AT, theory_attempt: 1, practice_attempt: 1 },
	};
};

test('4. tính kết quả lỗi khi khóa ⇒ không dòng nào bị khóa (khóa và kết quả cùng giao dịch)', async () => {
	lockWorld();
	fake.failOnce(/UPDATE grades SET score = j\.score/);
	await assert.rejects(gradebook.lock('KH1', 'U1'));
	assert.deepEqual(fake.written(/UPDATE grades SET locked_at/), []);
	assert.deepEqual(fake.written(/UPDATE grades SET score = j\.score/), []);
	assert.equal(fake.rollbacks, 1);
});

test('4. khóa lại: khóa dòng mới + tính bù dòng đã khóa thiếu kết quả, giữ kết quả đã chốt', async () => {
	lockWorld();
	await gradebook.lock('KH1', 'U1');
	const locked = fake.written(/UPDATE grades SET locked_at/);
	assert.deepEqual(
		locked.map((w) => w.inputs.id),
		['G_E1'],
	);
	assert.match(locked[0].text, /locked_at IS NULL/);
	const results = fake.written(/UPDATE grades SET score = j\.score/);
	assert.equal(results.length, 1);
	const rows = JSON.parse(results[0].inputs.rows);
	assert.deepEqual(rows.map((/** @type {any} */ r) => r.id).sort(), ['G_E1', 'G_E2']);
	assert.ok(rows.every((/** @type {any} */ r) => r.result === 'pass'));
	// Kết quả ghi trong CÙNG giao dịch với khóa
	const scopeOf = (/** @type {RegExp} */ re) => fake.log.find((l) => re.test(l.text))?.scope;
	assert.equal(
		scopeOf(/UPDATE grades SET score = j\.score/),
		scopeOf(/UPDATE grades SET locked_at/),
	);
	assert.notEqual(scopeOf(/UPDATE grades SET score = j\.score/), 'pool');
});

test('5. gửi lại mở khóa khi không dòng nào đang khóa ⇒ không thêm lịch sử', async () => {
	world.unlockReturn = [];
	await gradebook.unlock('KH1', 'U1', 'sửa điểm');
	assert.deepEqual(historyWrites(), []);
});

test('5. mở khóa chỉ ghi lịch sử cho đúng dòng vừa được mở', async () => {
	world.unlockReturn = [
		{ enrollment_id: 'E2', theory_attempt: 1, theory_score: '9.0', theory_flag: null },
	];
	await gradebook.unlock('KH1', 'U1', 'sửa điểm');
	const hist = historyWrites();
	assert.equal(hist.length, 1);
	assert.deepEqual(JSON.parse(hist[0].inputs.rows), [
		{ enrollment_id: 'E2', theory_attempt: 1, theory_score: 9, theory_flag: null },
	]);
	assert.equal(hist[0].inputs.note, 'Mở khóa điểm: sửa điểm');
	assert.doesNotMatch(hist[0].text, /FROM grades g/);
	assert.match(
		fake.written(/UPDATE grades SET locked_at = NULL/)[0].text,
		/RETURNING grades\.enrollment_id/,
	);
});
