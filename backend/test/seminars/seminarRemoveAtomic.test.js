// H042 — xoá hội nghị: kiểm "còn người có số CME" và DELETE phải nằm trong CÙNG giao dịch,
// khoá các dòng người tham dự (FOR UPDATE) trước khi đếm. Mã cũ đếm trên pool rồi mới mở
// giao dịch DELETE ⇒ lượt cấp số chen vào giữa bị ON DELETE CASCADE xoá mất.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../support/txFakeDb');

const state = { issued: 0 };
const fake = install((text) => {
	if (/COUNT\(\*\) AS n FROM seminar_participants/.test(text)) return [{ n: state.issued }];
	return undefined;
});

const svc = require('../../src/modules/seminars/seminarService');

test('xoá: khoá dòng người tham dự, đếm và xoá trong cùng một giao dịch', async () => {
	fake.reset();
	state.issued = 0;
	await svc.remove('HN-X', 'U1');
	const lock = fake.log.findIndex((l) => /FROM seminar_participants[\s\S]*FOR UPDATE/.test(l.text));
	const count = fake.log.findIndex((l) => /COUNT\(\*\) AS n/.test(l.text));
	const del = fake.log.findIndex((l) => /DELETE FROM seminars/.test(l.text));
	assert.ok(lock >= 0 && lock < count && count < del, 'khoá → đếm → xoá');
	const scopes = new Set([lock, count, del].map((i) => fake.log[i].scope));
	assert.equal(scopes.size, 1);
	assert.notEqual([...scopes][0], 'pool');
	// Chốt chặn thêm trong chính câu DELETE
	assert.match(fake.log[del].text, /NOT EXISTS[\s\S]*cme_seq IS NOT NULL/);
	assert.equal(fake.written(/DELETE FROM seminars/).length, 1);
});

test('xoá: đã có số CME thì 409 và không xoá gì', async () => {
	fake.reset();
	state.issued = 2;
	await assert.rejects(svc.remove('HN-X', 'U1'), (e) => e.status === 409 || e.statusCode === 409);
	assert.equal(fake.written(/DELETE FROM seminars/).length, 0);
	assert.ok(!fake.log.some((l) => l.scope === 'pool' && /cme_seq/.test(l.text)));
});
