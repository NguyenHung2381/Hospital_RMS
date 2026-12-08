// Hồi quy topicService.remove (04-backend mục B): gỡ users.topic_member_id và xoá đề
// tài phải cùng MỘT transaction có người thao tác — DELETE lỗi thì tài khoản không bị
// gỡ liên kết. QA 2026-12-08: đề tài đã duyệt trở đi không xóa được (kể cả quản trị).
const test = require('node:test');
const assert = require('node:assert/strict');

const fakeDb = require('../auth/fakeDb');

let failDelete = false;
let status = 'submitted';
let files = [];
const log = fakeDb.install(async (text) => {
	if (/DELETE FROM topics/.test(text) && failDelete) throw new Error('DB rớt');
	if (/SELECT status FROM topics/.test(text)) return status ? [{ status }] : [];
	if (/SELECT file_url FROM files/.test(text)) return files;
	return [];
});

const uploadPaths = require('../../src/utils/uploadPaths');
const removed = [];
uploadPaths.removeUploadedFile = (url) => removed.push(url);

const svc = require('../../src/modules/topics/topicService');
const texts = () => log.map((l) => l.text);
const idx = (re) => texts().findIndex((t) => re.test(t));
const reset = (s = 'submitted') => {
	failDelete = false;
	status = s;
	files = [];
	removed.length = 0;
	log.length = 0;
};

test('B remove: gỡ topic_member_id + DELETE trong 1 transaction, sau set_config', async () => {
	reset();
	await svc.remove('DT001', 'ADMIN');
	const actor = idx(/set_config\('app.current_user_id'/);
	const lock = idx(/SELECT status FROM topics .*FOR UPDATE/);
	const unlink = idx(/UPDATE users SET topic_member_id = NULL/);
	const del = idx(/DELETE FROM topics/);
	const commit = texts().indexOf('COMMIT');
	assert.ok(
		actor >= 0 && actor < lock && lock < unlink && unlink < del && del < commit,
		texts().join('\n---\n'),
	);
});

test('B remove: DELETE lỗi ⇒ ROLLBACK cả bước gỡ liên kết tài khoản, không xóa file', async () => {
	reset();
	failDelete = true;
	files = [{ file_url: '/uploads/topics/DT001/a.pdf' }];
	await assert.rejects(svc.remove('DT001', 'ADMIN'), /DB rớt/);
	const actor = idx(/set_config\('app.current_user_id'/);
	const unlink = idx(/UPDATE users SET topic_member_id = NULL/);
	const rollback = texts().indexOf('ROLLBACK');
	assert.ok(actor >= 0 && actor < unlink && unlink < rollback, texts().join('\n---\n'));
	assert.ok(!texts().includes('COMMIT'));
	assert.deepEqual(removed, []);
});

for (const s of ['draft', 'submitted', 'supplement', 'rejected']) {
	test(`remove: trạng thái ${s} ⇒ xóa được`, async () => {
		reset(s);
		await svc.remove('DT001', 'ADMIN');
		assert.ok(idx(/DELETE FROM topics/) >= 0);
	});
}

for (const s of ['approved', 'completed', 'cancelled']) {
	test(`remove: trạng thái ${s} ⇒ 409, không DELETE`, async () => {
		reset(s);
		await assert.rejects(svc.remove('DT001', 'ADMIN'), (e) => e.statusCode === 409);
		assert.equal(idx(/DELETE FROM topics/), -1);
		assert.equal(idx(/UPDATE users SET topic_member_id/), -1);
		assert.ok(texts().includes('ROLLBACK'));
	});
}

test('remove: skipStatusGuard (hoàn tác nội bộ) bỏ qua chốt trạng thái', async () => {
	reset('approved');
	await svc.remove('DT001', 'ADMIN', { skipStatusGuard: true });
	assert.ok(idx(/DELETE FROM topics/) >= 0);
});

test('remove: đề tài không tồn tại ⇒ 404', async () => {
	reset(null);
	await assert.rejects(svc.remove('DT404', 'ADMIN'), (e) => e.statusCode === 404);
});

test('remove: xóa file tài liệu khỏi đĩa sau khi commit', async () => {
	reset();
	files = [
		{ file_url: '/uploads/topics/DT001/a.pdf' },
		{ file_url: '/uploads/topics/DT001/b.docx' },
	];
	await svc.remove('DT001', 'ADMIN');
	assert.deepEqual(removed, ['/uploads/topics/DT001/a.pdf', '/uploads/topics/DT001/b.docx']);
});
