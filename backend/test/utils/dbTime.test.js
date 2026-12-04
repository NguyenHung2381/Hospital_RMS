const test = require('node:test');
const assert = require('node:assert/strict');
const t = require('../../src/utils/dbTime');

// 2026-12-03 17:30 UTC = 2026-12-04 00:30 giờ VN (qua ngày)
const INSTANT = new Date('2026-12-03T17:30:00.000Z');

test('vnWall / fromVnWall: dịch 7 giờ, đi về đúng thời điểm', () => {
	assert.equal(t.vnWall(INSTANT).toISOString(), '2026-12-04T00:30:00.000Z');
	assert.equal(t.fromVnWall(t.vnWall(INSTANT)).getTime(), INSTANT.getTime());
	assert.equal(t.vnWall(INSTANT.getTime()).getTime(), t.vnWall(INSTANT).getTime());
});

test('vnDateKey / vnIso / vnParts: ngày giờ VN của thời điểm thật', () => {
	assert.equal(t.vnDateKey(INSTANT), '2026-12-04');
	assert.equal(t.vnIso(INSTANT), '2026-12-04T00:30:00');
	assert.equal(t.vnIso(INSTANT, 16), '2026-12-04T00:30');
	assert.deepEqual(t.vnParts(INSTANT), { date: '2026-12-04', minute: 30 });
	assert.match(t.vnDateKey(), /^\d{4}-\d{2}-\d{2}$/);
});

test('parseVnWall: nhận HH:mm và HH:mm:ss, sai định dạng ⇒ Invalid Date', () => {
	assert.equal(t.parseVnWall('2026-12-04', '00:30').getTime(), INSTANT.getTime());
	assert.equal(t.parseVnWall('2026-12-04', '00:30:00').getTime(), INSTANT.getTime());
	assert.equal(t.parseVnWall('2026-12-04').toISOString(), '2026-12-03T17:00:00.000Z');
	assert.ok(Number.isNaN(t.parseVnWall('04/12/2026', '00:30').getTime()));
});

test('cột giờ VN (trước bản 4): giá trị DB là giờ VN gắn nhãn Z', () => {
	const fromDb = new Date('2026-12-04T00:30:00.000Z');
	assert.equal(t.dbVnToInstant(fromDb).getTime(), INSTANT.getTime());
	assert.equal(t.instantToDbVn(INSTANT).getTime(), fromDb.getTime());
	assert.equal(t.dbVnWall(fromDb).getTime(), fromDb.getTime());
});

test('SQL trên cột giờ UTC', () => {
	assert.equal(t.utcColVnWallSql('p.punched_at'), "(p.punched_at + interval '7 hours')");
	assert.deepEqual(t.utcColInVnDaysSql('p.at', '@from', '@to'), [
		"p.at >= (CAST(@from AS timestamp) - interval '7 hours')",
		"p.at < (CAST(CAST(@to AS timestamp) + interval '1 day' AS timestamp) - interval '7 hours')",
	]);
	assert.deepEqual(t.utcColInVnDaysSql('p.at', null, '@to').length, 1);
	assert.deepEqual(t.utcColInVnDaysSql('p.at', undefined, undefined), []);
});
