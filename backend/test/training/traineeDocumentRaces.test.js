// Duyệt / nộp / xóa giấy tờ học viên khi có thao tác chen nhau hoặc lỗi giữa chừng
// (traineeRecordService.reviewDocument, traineeService.addDocument / removeDocument,
// registrationFileService.attach) trên CSDL giả có giao dịch (test/support/txFakeDb).
//
// Dữ liệu nằm trong các Map dưới đây; câu ghi sửa Map ngay khi chạy, giao dịch rollback thì
// trả Map về ảnh chụp lúc bắt đầu giao dịch. lockResource thay bằng khóa thật trong bộ nhớ
// (nhả khi giao dịch kết thúc) để thử 2 lượt nộp chạy song song.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { install } = require('../support/txFakeDb');

/** @type {Map<string, { status: string, file_id: string, trainee_id: string, doc_type: string, review_note?: string | null }>} */
let docs = new Map();
/** @type {Map<string, { file_url: string, is_deleted: boolean }>} */
let files = new Map();
/** @type {Map<string, { file_id: string, trainee_document_id: string | null }>} */
let crf = new Map();
/** Chạy ngay sau câu đọc trạng thái bản cũ (giả lập cán bộ thao tác xen giữa) */
let afterStatusRead = null;

const fake = install(async (text, inputs) => {
	if (/SELECT file_id, trainee_document_id FROM course_registration_files/.test(text)) {
		const row = crf.get(`${inputs.id}:${inputs.kind}`);
		return row ? [{ ...row }] : [];
	}
	if (/INSERT INTO course_registration_files/.test(text)) {
		crf.set(`${inputs.id}:${inputs.kind}`, {
			file_id: inputs.file_id,
			trainee_document_id: inputs.doc_id,
		});
		return [{ uploaded_at: new Date('2026-11-30T08:00:00Z') }];
	}
	if (/INSERT INTO training_files/.test(text)) {
		files.set(inputs.new_id, { file_url: inputs.file_url, is_deleted: false });
		return undefined;
	}
	if (/SELECT \* FROM training_files WHERE id = @id/.test(text)) {
		const f = files.get(inputs.id);
		if (!f || (/is_deleted = 'false'/.test(text) && f.is_deleted)) return [];
		return [{ id: inputs.id, ...f }];
	}
	if (/UPDATE training_files SET is_deleted = 'true'/.test(text)) {
		const f = files.get(inputs.id);
		if (!f) return [];
		f.is_deleted = true;
		return undefined;
	}
	if (/INSERT INTO trainee_documents/.test(text)) {
		docs.set(inputs.new_id, {
			status: inputs.status ?? 'pending',
			file_id: inputs.file_id,
			trainee_id: inputs.trainee_id,
			doc_type: inputs.doc_type,
		});
		return undefined;
	}
	if (/SELECT status FROM trainee_documents WHERE id = @id/.test(text)) {
		const d = docs.get(inputs.id);
		const out = d ? [{ status: d.status }] : [];
		if (afterStatusRead) {
			const fn = afterStatusRead;
			afterStatusRead = null;
			fn();
		}
		return out;
	}
	if (/DELETE FROM trainee_documents WHERE id = @id/.test(text)) {
		const d = docs.get(inputs.id);
		if (!d) return [];
		if (/status = 'pending'/.test(text) && d.status !== 'pending') return [];
		docs.delete(inputs.id);
		return [{ file_id: d.file_id }];
	}
	if (/UPDATE trainee_documents SET status = @status/.test(text)) {
		const d = docs.get(inputs.id);
		if (!d) return [];
		if (/status = 'pending'/.test(text) && d.status !== 'pending') return [];
		d.status = inputs.status;
		d.review_note = inputs.note;
		return undefined;
	}
	return [];
});

// ─── Khóa thật theo tên + rollback dữ liệu trong bộ nhớ ─────────────────────────
const db = require('../../src/config/db');
const held = new Map(); // tên khóa → Promise nhả khóa
const lockCalls = [];
db.lockResource = async (tx, key) => {
	lockCalls.push(key);
	while (held.has(key)) await held.get(key);
	let release;
	held.set(
		key,
		new Promise((r) => {
			release = r;
		}),
	);
	/** @type {any} */ (tx).releases.push(() => {
		held.delete(key);
		release();
	});
	return true;
};
const clone = () => ({
	docs: new Map([...docs].map(([k, v]) => [k, { ...v }])),
	files: new Map([...files].map(([k, v]) => [k, { ...v }])),
	crf: new Map([...crf].map(([k, v]) => [k, { ...v }])),
});
const fakeWithTransaction = db.withTransaction;
db.withTransaction = async (fn) => {
	const snap = clone();
	let t = null;
	try {
		return await fakeWithTransaction(async (tx) => {
			t = /** @type {any} */ (tx);
			t.releases = [];
			return fn(tx);
		});
	} catch (err) {
		({ docs, files, crf } = snap);
		throw err;
	} finally {
		for (const r of t?.releases ?? []) r();
	}
};

// ─── Ngoài CSDL: file vật lý, realtime, tự kiểm tra file — vá TRƯỚC khi nạp service ──
const removedFromDisk = [];
require('../../src/utils/uploadPaths').removeUploadedFile = (url) => {
	if (url) removedFromDisk.push(url);
};
require('../../src/modules/events/eventService').broadcast = () => {};
const docCheckService = require('../../src/modules/training/registration/docCheck/docCheckService');
docCheckService.enqueue = async () => false;
docCheckService.enqueueTraineeDocument = async () => false;

const traineeService = require('../../src/modules/training/trainees/traineeService');
const recordService = require('../../src/modules/training/trainees/traineeRecordService');
const regFiles = require('../../src/modules/training/registration/registrationFileService');

const reset = () => {
	fake.reset();
	docs = new Map();
	files = new Map();
	crf = new Map();
	afterStatusRead = null;
	removedFromDisk.length = 0;
	lockCalls.length = 0;
};
/** Giấy tờ cũ của học viên HV1 đã nộp qua đơn E1 (loại CCCD) */
const seedOldDoc = (status = 'pending') => {
	files.set('TF_OLD', {
		file_url: '/uploads/training/trainee_document/HV1/old.pdf',
		is_deleted: false,
	});
	docs.set('HS_OLD', { status, file_id: 'TF_OLD', trainee_id: 'HV1', doc_type: 'national_id' });
	crf.set('E1:national_id', { file_id: 'TF_OLD', trainee_document_id: 'HS_OLD' });
};
const EXT = { enrollment_id: 'E1', source: 'external', trainee_id: 'HV1' };
const INT = { enrollment_id: 'E1', source: 'internal', trainee_id: null };
const pdf = (name) => ({
	originalname: name,
	filename: `x-${name}`,
	mimetype: 'application/pdf',
	size: 10,
});
const pendingOf = (traineeId, docType) =>
	[...docs.entries()].filter(
		([, d]) => d.trainee_id === traineeId && d.doc_type === docType && d.status === 'pending',
	);

// ─── 1. Duyệt: người bấm sau không ghi đè quyết định của người trước ─────────────
test('reviewDocument: A từ chối rồi B duyệt trên màn hình cũ ⇒ 409, giữ nguyên quyết định của A', async () => {
	reset();
	seedOldDoc('pending');
	await recordService.reviewDocument('HS_OLD', 'rejected', 'Thiếu trang 2', 'CB_A');
	assert.equal(docs.get('HS_OLD')?.status, 'rejected');

	await assert.rejects(recordService.reviewDocument('HS_OLD', 'approved', null, 'CB_B'), {
		statusCode: 409,
		message:
			'Hồ sơ này đã được từ chối trước đó (có thể do cán bộ khác) — tải lại trang để xem kết quả mới nhất.',
	});
	assert.equal(docs.get('HS_OLD')?.status, 'rejected');
	assert.equal(docs.get('HS_OLD')?.review_note, 'Thiếu trang 2');
	const upd = fake.written(/UPDATE trainee_documents SET status/);
	assert.equal(upd.length, 1, 'chỉ quyết định của A được ghi');
	assert.match(upd[0].text, /WHERE id = @id AND status = 'pending'/);

	// Đã duyệt rồi bấm từ chối cũng vậy
	docs.get('HS_OLD').status = 'approved';
	await assert.rejects(recordService.reviewDocument('HS_OLD', 'rejected', 'x', 'CB_B'), {
		statusCode: 409,
		message: /đã được duyệt trước đó/,
	});
});

test('reviewDocument: hồ sơ không còn ⇒ 404; trạng thái sai ⇒ 400', async () => {
	reset();
	await assert.rejects(recordService.reviewDocument('HS_X', 'approved', null, 'CB'), {
		statusCode: 404,
	});
	await assert.rejects(recordService.reviewDocument('HS_X', 'pending', null, 'CB'), {
		statusCode: 400,
	});
	assert.equal(fake.written(/UPDATE trainee_documents/).length, 0);
});

// ─── 2. Thay bản cũ: cán bộ duyệt xen giữa ⇒ giữ bản đã duyệt ─────────────────
test('attach ngoại viện: cán bộ duyệt bản cũ giữa lúc đọc trạng thái và lúc xóa ⇒ giữ bản đã duyệt + file của nó', async () => {
	reset();
	seedOldDoc('pending');
	afterStatusRead = () => {
		docs.get('HS_OLD').status = 'approved';
	};
	await regFiles.attach(EXT, 'national_id', pdf('cccd-moi.pdf'), null);

	assert.equal(docs.get('HS_OLD')?.status, 'approved', 'bản đã duyệt còn nguyên');
	assert.equal(files.get('TF_OLD')?.is_deleted, false, 'file của bản đã duyệt không bị xóa mềm');
	assert.deepEqual(removedFromDisk, [], 'không xóa file nào khỏi đĩa');
	const del = fake.log.find((q) => /DELETE FROM trainee_documents/.test(q.text));
	assert.match(del?.text ?? '', /AND status = 'pending'/, 'điều kiện nằm ngay trong lệnh xóa');
	// Đơn trỏ bản mới (chờ duyệt)
	const link = crf.get('E1:national_id');
	assert.notEqual(link?.trainee_document_id, 'HS_OLD');
	assert.equal(docs.get(link.trainee_document_id)?.status, 'pending');
});

test('attach ngoại viện: bản cũ còn chờ duyệt ⇒ xóa dòng + xóa mềm file trong giao dịch, xóa đĩa sau commit', async () => {
	reset();
	seedOldDoc('pending');
	await regFiles.attach(EXT, 'national_id', pdf('cccd-moi.pdf'), 'U1');
	assert.equal(docs.has('HS_OLD'), false);
	assert.equal(files.get('TF_OLD')?.is_deleted, true);
	assert.deepEqual(removedFromDisk, ['/uploads/training/trainee_document/HV1/old.pdf']);
	assert.equal(pendingOf('HV1', 'national_id').length, 1);
	assert.equal(fake.commits, 1, 'cả lượt nộp là 1 giao dịch');
});

// ─── 3. Hai lượt nộp cùng loại chạy song song ⇒ tuần tự, chỉ còn 1 bản chờ duyệt ──
test('attach ngoại viện: 2 lượt nộp cùng loại song song ⇒ lượt sau thay bản của lượt trước, đơn trỏ đúng bản còn lại', async () => {
	reset();
	seedOldDoc('pending');
	await Promise.all([
		regFiles.attach(EXT, 'national_id', pdf('a.pdf'), null),
		regFiles.attach(EXT, 'national_id', pdf('b.pdf'), null),
	]);
	const pending = pendingOf('HV1', 'national_id');
	assert.equal(pending.length, 1, 'chỉ còn 1 bản chờ duyệt');
	assert.equal(crf.get('E1:national_id')?.trainee_document_id, pending[0][0]);
	assert.equal(docs.has('HS_OLD'), false);
	// File của các bản bị thay đều đã xóa mềm; chỉ file của bản còn lại còn hiệu lực
	const live = [...files.entries()].filter(([, f]) => !f.is_deleted).map(([id]) => id);
	assert.deepEqual(live, [pending[0][1].file_id]);
	assert.deepEqual(lockCalls, [
		'registration_file:E1:national_id',
		'registration_file:E1:national_id',
	]);
});

test('attach nội viện: 2 lượt nộp song song ⇒ chỉ còn 1 file còn hiệu lực, đơn trỏ đúng file đó', async () => {
	reset();
	await Promise.all([
		regFiles.attach(INT, 'proposal_approved', pdf('a.pdf'), 'U1'),
		regFiles.attach(INT, 'proposal_approved', pdf('b.pdf'), 'U1'),
	]);
	const live = [...files.entries()].filter(([, f]) => !f.is_deleted).map(([id]) => id);
	assert.equal(live.length, 1);
	assert.equal(crf.get('E1:proposal_approved')?.file_id, live[0]);
	assert.equal(removedFromDisk.length, 1, 'file của lượt trước bị xóa khỏi đĩa sau commit');
});

// ─── 4. Tải lên lỗi giữa chừng ⇒ không còn dòng training_files mồ côi ─────────
test('addDocument: ghi trainee_documents lỗi ⇒ rollback cả training_files, xóa file đã tải lên', async () => {
	reset();
	// fileCrypto.encryptFile chỉ nhận file trong UPLOADS_ROOT (multer luôn ghi ở đó)
	const { UPLOADS_ROOT } = require('../../src/utils/uploadPaths');
	fs.mkdirSync(UPLOADS_ROOT, { recursive: true });
	const dir = fs.mkdtempSync(path.join(UPLOADS_ROOT, 'hs-'));
	const filePath = path.join(dir, 'x-hs.pdf');
	fs.writeFileSync(filePath, '%PDF-1.4');
	fake.failOnce(/INSERT INTO trainee_documents/);
	await assert.rejects(
		traineeService.addDocument('HV1', { ...pdf('hs.pdf'), path: filePath }, 'U1'),
		/lỗi giả lập/,
	);
	assert.equal(fake.written(/INSERT INTO training_files/).length, 0, 'không còn dòng file mồ côi');
	assert.equal(fake.rollbacks, 1);
	assert.equal(files.size, 0);
	assert.equal(fs.existsSync(filePath), false, 'file đã tải lên bị dọn');
	fs.rmSync(dir, { recursive: true, force: true });

	// Thử lại thành công ⇒ đúng 1 cặp file + giấy tờ, cùng 1 giao dịch
	reset();
	const out = await traineeService.addDocument('HV1', pdf('hs.pdf'), 'U1');
	assert.equal(fake.written(/INSERT INTO training_files/).length, 1);
	assert.equal(fake.written(/INSERT INTO trainee_documents/).length, 1);
	assert.equal(docs.get(out.id)?.file_id, out.file_id);
	assert.equal(fake.commits, 1);
});

test('attach ngoại viện: ghi đơn lỗi ⇒ không còn file / giấy tờ mới, bản cũ giữ nguyên', async () => {
	reset();
	seedOldDoc('pending');
	fake.failOnce(/INSERT INTO course_registration_files/);
	await assert.rejects(
		regFiles.attach(EXT, 'national_id', pdf('cccd-moi.pdf'), null),
		/lỗi giả lập/,
	);
	assert.equal(fake.written(/INSERT INTO (training_files|trainee_documents)/).length, 0);
	assert.equal(fake.written(/DELETE FROM trainee_documents/).length, 0);
	assert.equal(docs.get('HS_OLD')?.status, 'pending');
	assert.deepEqual([...docs.keys()], ['HS_OLD']);
	assert.deepEqual(removedFromDisk, []);
});

// ─── 5. Xóa lỗi giữa chừng ⇒ dòng còn nguyên, bấm xóa lại dọn được ─────────────
test('removeDocument: đánh dấu xóa file lỗi ⇒ rollback cả lệnh xóa dòng; bấm lại thì xóa hết, file đĩa xóa sau commit', async () => {
	reset();
	seedOldDoc('approved');
	fake.failOnce(/UPDATE training_files SET is_deleted/);
	await assert.rejects(traineeService.removeDocument('HS_OLD', 'CB'), /lỗi giả lập/);
	assert.equal(fake.written(/DELETE FROM trainee_documents/).length, 0);
	assert.ok(docs.has('HS_OLD'), 'dòng giấy tờ vẫn còn để xóa lại');
	assert.deepEqual(removedFromDisk, [], 'chưa commit thì chưa xóa file vật lý');

	await traineeService.removeDocument('HS_OLD', 'CB');
	assert.equal(docs.has('HS_OLD'), false);
	assert.equal(files.get('TF_OLD')?.is_deleted, true);
	assert.equal(fake.written(/DELETE FROM trainee_documents/).length, 1);
	assert.equal(fake.written(/UPDATE training_files SET is_deleted/).length, 1);
	assert.deepEqual(removedFromDisk, ['/uploads/training/trainee_document/HV1/old.pdf']);

	// Đã xóa rồi ⇒ không làm gì
	await traineeService.removeDocument('HS_OLD', 'CB');
	assert.equal(removedFromDisk.length, 1);
});
