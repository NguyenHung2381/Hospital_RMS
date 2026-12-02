// Nhóm lớp Zalo theo lớp của chương trình trong khóa (classZaloGroupService): link + ảnh QR;
// ảnh mới ghi cùng transaction với câu UPDATE, ảnh cũ bị thay / bỏ thì đánh dấu xóa trong
// transaction; lớp phải thuộc đúng khóa.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let handler = () => [];
const log = install(async (text, inputs) => handler(text, inputs));
const trainingFileService = require('../../src/modules/training/trainingFileService');
const saved = [];
const deleted = [];
trainingFileService.saveUploadedFile = async (entity, id) => {
	saved.push([entity, id]);
	return { id: 'TFNEW' };
};
trainingFileService.softDelete = async (id) => {
	deleted.push(id);
	return `/uploads/training/class_zalo_qr/KH1/${id}.png`;
};
const svc = require('../../src/modules/training/courses/classZaloGroupService');

const reset = (current = { zalo_qr_file_id: null }) => {
	saved.length = 0;
	deleted.length = 0;
	handler = (text) => {
		if (/SELECT zalo_qr_file_id FROM course_programs/.test(text)) return current ? [current] : [];
		if (/FROM course_programs cp/.test(text)) return current ? [{ zalo_group_url: null }] : [];
		return [];
	};
	return log.length;
};
const updateOf = (from) => log.slice(from).find((x) => /UPDATE course_programs SET/.test(x.text));

test('normalizeUrl: bỏ trống = bỏ link, không gửi = giữ, chỉ nhận http(s)', () => {
	assert.equal(svc.normalizeUrl(undefined), undefined);
	assert.equal(svc.normalizeUrl(''), null);
	assert.equal(svc.normalizeUrl('  '), null);
	assert.equal(svc.normalizeUrl(' https://zalo.me/g/abc123 '), 'https://zalo.me/g/abc123');
	assert.throws(() => svc.normalizeUrl('javascript:alert(1)'), { statusCode: 400 });
	assert.throws(() => svc.normalizeUrl('zalo.me/g/abc'), { statusCode: 400 });
	assert.throws(() => svc.normalizeUrl(`https://zalo.me/g/${'a'.repeat(600)}`), {
		statusCode: 400,
	});
});

test('setZaloGroup: lớp phải thuộc khóa; lưu link, không gửi ảnh ⇒ giữ ảnh cũ', async () => {
	const from = reset({ zalo_qr_file_id: 'TFOLD' });
	await svc.setZaloGroup('KH1', 'CP1', { zalo_group_url: 'https://zalo.me/g/abc' }, null, 'U1');
	const sel = log
		.slice(from)
		.find((x) => /SELECT zalo_qr_file_id FROM course_programs/.test(x.text));
	assert.match(sel.text, /course_id = @course_id/);
	assert.deepEqual([sel.inputs.course_id, sel.inputs.class_id], ['KH1', 'CP1']);
	const upd = updateOf(from);
	assert.match(upd.text, /zalo_group_url = @url/);
	assert.equal(upd.inputs.url, 'https://zalo.me/g/abc');
	assert.equal(upd.inputs.qr_id, 'TFOLD');
	assert.deepEqual(saved, []);
	assert.deepEqual(deleted, []);
	assert.ok(log.slice(from).some((x) => x.text === 'COMMIT'));
});

test('setZaloGroup: ảnh QR mới (lưu theo mã khóa) thay ảnh cũ, link không gửi thì giữ', async () => {
	const from = reset({ zalo_qr_file_id: 'TFOLD' });
	await svc.setZaloGroup('KH1', 'CP1', {}, { filename: 'qr.png', originalname: 'qr.png' }, 'U1');
	const upd = updateOf(from);
	assert.doesNotMatch(upd.text, /zalo_group_url/);
	assert.equal(upd.inputs.qr_id, 'TFNEW');
	assert.deepEqual(saved, [['class_zalo_qr', 'KH1']]);
	assert.deepEqual(deleted, ['TFOLD']);
});

test('setZaloGroup: remove_qr bỏ ảnh, link rỗng bỏ link', async () => {
	const from = reset({ zalo_qr_file_id: 'TFOLD' });
	await svc.setZaloGroup('KH1', 'CP1', { zalo_group_url: '', remove_qr: 'true' }, null, 'U1');
	const upd = updateOf(from);
	assert.equal(upd.inputs.url, null);
	assert.equal(upd.inputs.qr_id, null);
	assert.deepEqual(deleted, ['TFOLD']);
});

test('setZaloGroup: lớp không thuộc khóa ⇒ 404, rollback, không ghi ảnh', async () => {
	const from = reset(null);
	await assert.rejects(
		svc.setZaloGroup(
			'KH1',
			'CP_KHAC',
			{ zalo_group_url: 'https://zalo.me/g/a' },
			{ filename: 'q.png', originalname: 'q.png' },
			'U1',
		),
		{ statusCode: 404 },
	);
	assert.equal(updateOf(from), undefined);
	assert.deepEqual(saved, []);
	assert.ok(log.slice(from).some((x) => x.text === 'ROLLBACK'));
});

test('setZaloGroup: link sai ⇒ 400 trước khi đụng DB', async () => {
	const from = reset();
	await assert.rejects(svc.setZaloGroup('KH1', 'CP1', { zalo_group_url: 'ftp://x' }, null, 'U1'), {
		statusCode: 400,
	});
	assert.equal(updateOf(from), undefined);
});

test('releaseClassQrFiles: chỉ lớp có ảnh, trả đường dẫn để xóa khỏi đĩa sau commit', async () => {
	deleted.length = 0;
	handler = (text, inputs) =>
		/SELECT zalo_qr_file_id FROM course_programs/.test(text)
			? [{ zalo_qr_file_id: inputs.class_id === 'CP1' ? 'TFA' : null }]
			: [];
	const tx = { request: () => ({}) };
	const db = require('../../src/config/db');
	const pool = await db.getPool();
	const urls = await svc.releaseClassQrFiles(pool, ['CP1', 'CP2'], 'U1');
	assert.deepEqual(deleted, ['TFA']);
	assert.deepEqual(urls, ['/uploads/training/class_zalo_qr/KH1/TFA.png']);
	assert.deepEqual(await svc.releaseClassQrFiles(tx, [], 'U1'), []);
});
