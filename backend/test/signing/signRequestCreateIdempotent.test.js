// Gửi hồ sơ trình ký an toàn khi gửi lại: trả mã hồ sơ ngay sau khi ghi (không đọc lại chi
// tiết), và mã yêu cầu (idempotency key) của form ⇒ gửi lại cùng mã nhận về hồ sơ đã tạo,
// không sinh hồ sơ thứ hai, người ký không nhận thêm thông báo.
const test = require('node:test');
const assert = require('node:assert/strict');

require('../../src/config/logger').error = () => {};
const db = require('../../src/config/db');
require('../../src/modules/settings/systemSettingService').getValue = async (_k, fb) => fb;
const repo = require('../../src/modules/signing/requests/signRequestRepository');
const storage = require('../../src/modules/signing/requests/signRequestStorage');
const notif = require('../../src/modules/notifications/notificationService');
require('../../src/modules/events/eventService').broadcast = () => {};
const service = require('../../src/modules/signing/requests/signRequestService');

// Kho giả: hồ sơ chỉ "có" khi giao dịch tạo commit xong
let saved;
let nextId;
let failInsertEvent;
const notices = [];
const removedDirs = [];
const reset = () => {
	saved = [];
	nextId = 100;
	failInsertEvent = null;
	notices.length = 0;
	removedDirs.length = 0;
};
db.withTransaction = async (fn) => {
	const pending = [];
	const result = await fn({ pending });
	saved.push(...pending);
	return result;
};
repo.findActiveUsers = async (ids) => ids.map((id) => ({ id }));
repo.insertRequest = async (tx, row) => {
	const clash = saved.find(
		(r) =>
			r.idempotencyKey && r.idempotencyKey === row.idempotencyKey && r.createdBy === row.createdBy,
	);
	if (clash) {
		throw Object.assign(new Error('duplicate key value violates unique constraint'), {
			code: '23505',
			constraint: 'uq_signreq_idempotency',
		});
	}
	const id = nextId++;
	tx.pending.push({ id, ...row });
	return id;
};
repo.findIdByIdempotencyKey = async (userId, key) =>
	saved.find((r) => r.createdBy === userId && r.idempotencyKey === key)?.id ?? null;
let docSeq = 1;
repo.insertDocument = async () => docSeq++;
repo.setDocumentCurrent = async () => {};
repo.insertVersion = async () => {};
repo.insertStep = async () => {};
repo.insertSigner = async () => docSeq++;
repo.insertField = async () => {};
repo.insertEvent = async () => {
	if (failInsertEvent) throw failInsertEvent;
};
// Đọc lại chi tiết sau khi tạo — nếu còn gọi thì lỗi (mô phỏng lượt đọc lỗi)
repo.findRequest = async () => {
	throw new Error('đọc lại chi tiết lỗi');
};
storage.write = async () => {};
storage.removeRequestDir = async (id) => removedDirs.push(id);
notif.pushWithEmail = async (type, _title, ids) => notices.push([type, ids]);

const pdf = { originalname: 'a.pdf', buffer: Buffer.from('%PDF-1.7 x') };
const user = { id: 'C', full_name: 'Người tạo' };
const data = (key) => ({
	title: 'Hồ sơ A',
	steps: [{ mode: 'all', signers: ['A'] }],
	idempotency_key: key,
});

test.beforeEach(reset);

test('ghi xong ⇒ trả mã hồ sơ ngay, không phụ thuộc lượt đọc lại chi tiết', async () => {
	const out = await service.create(user, [pdf], data('k'.repeat(32)));
	assert.deepEqual(out, { id: 100, duplicate: false });
	assert.equal(saved.length, 1);
	assert.deepEqual(notices, [['sign_request', ['A']]]);
});

test('gửi lại cùng mã ⇒ trả hồ sơ đã tạo, không tạo thêm, không báo lại người ký', async () => {
	const key = 'a1'.repeat(16);
	await service.create(user, [pdf], data(key));
	const again = await service.create(user, [pdf], data(key));
	assert.deepEqual(again, { id: 100, duplicate: true });
	assert.equal(saved.length, 1);
	assert.equal(notices.length, 1);
	// Mã khác (form mới) ⇒ hồ sơ mới
	const other = await service.create(user, [pdf], data('b2'.repeat(16)));
	assert.deepEqual(other, { id: 101, duplicate: false });
});

test('cùng mã nhưng người khác ⇒ không dính hồ sơ của nhau', async () => {
	const key = 'c3'.repeat(16);
	await service.create(user, [pdf], data(key));
	const out = await service.create({ id: 'D' }, [pdf], data(key));
	assert.equal(out.duplicate, false);
	assert.equal(saved.length, 2);
});

test('2 lần gửi cùng mã chạy song song: lần sau vướng chỉ mục duy nhất ⇒ trả hồ sơ lần trước', async () => {
	const key = 'd4'.repeat(16);
	// Lần 1 đã commit nhưng lần 2 đã qua bước tìm trước đó (chạy song song)
	const realFind = repo.findIdByIdempotencyKey;
	let first = true;
	repo.findIdByIdempotencyKey = async (...a) => {
		if (first) {
			first = false;
			saved.push({ id: 99, createdBy: 'C', idempotencyKey: key });
			return null;
		}
		return realFind(...a);
	};
	try {
		const out = await service.create(user, [pdf], data(key));
		assert.deepEqual(out, { id: 99, duplicate: true });
		assert.equal(notices.length, 0);
	} finally {
		repo.findIdByIdempotencyKey = realFind;
	}
});

test('lỗi giữa giao dịch ⇒ không lưu, xóa file đã ghi, gửi lại cùng mã thì tạo được', async () => {
	const key = 'e5'.repeat(16);
	failInsertEvent = new Error('lỗi giả lập');
	await assert.rejects(service.create(user, [pdf], data(key)), /lỗi giả lập/);
	assert.equal(saved.length, 0);
	assert.deepEqual(removedDirs, [100]);
	assert.equal(notices.length, 0);

	failInsertEvent = null;
	const out = await service.create(user, [pdf], data(key));
	assert.equal(out.duplicate, false);
	assert.equal(saved.length, 1);
	assert.equal(notices.length, 1);
});
