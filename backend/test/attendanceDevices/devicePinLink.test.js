process.env.LOG_LEVEL = 'silent';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
	copyState,
	parseFingers,
} = require('../../src/modules/attendanceDevices/devicePinLinkService');
const {
	holdsLinkFinger,
	relinkStatus,
} = require('../../src/modules/attendanceDevices/devicePinRelinkService');

test('parseFingers: JSON hỏng / mảng / rỗng ⇒ {}', () => {
	assert.deepEqual(parseFingers(null), {});
	assert.deepEqual(parseFingers('not json'), {});
	assert.deepEqual(parseFingers('[1,2]'), {});
	assert.deepEqual(parseFingers('{"0":"a","6":"b"}'), { 0: 'a', 6: 'b' });
});

test('copyState: chờ tới khi mọi ngón hợp lệ đã có trên mã học viên của máy', () => {
	const link = { 0: 'h0', 6: 'h6' };
	const valid = new Set([0, 6]);
	assert.equal(copyState(link, valid, {}), 'wait');
	assert.equal(copyState(link, valid, { 0: 'h0' }), 'wait');
	assert.equal(copyState(link, valid, { 0: 'h0', 6: 'h6' }), 'copied');
});

test('copyState: mẫu trên máy đã được thay bằng bản mới hơn vẫn tính là đã chép', () => {
	assert.equal(copyState({ 0: 'cu' }, new Set([0]), { 0: 'moi' }), 'copied');
});

test('copyState: ngón không hợp lệ (valid = 0) không phải chờ', () => {
	assert.equal(copyState({ 0: 'h0', 1: 'h1' }, new Set([0]), { 0: 'h0' }), 'copied');
});

test('copyState: không có ngón hợp lệ nào ⇒ nothing (giữ mã cũ, không xoá)', () => {
	assert.equal(copyState({}, new Set(), {}), 'nothing');
	assert.equal(copyState({ 3: 'h3' }, new Set(), { 3: 'h3' }), 'nothing');
});

test('holdsLinkFinger: chỉ tính ngón đúng mẫu đã chép từ mã ghép', () => {
	const link = { 0: 'h0', 6: 'h6' };
	assert.equal(holdsLinkFinger({}, link), false);
	assert.equal(holdsLinkFinger({ 0: 'khac' }, link), false);
	assert.equal(holdsLinkFinger({ 1: 'h0' }, link), false);
	assert.equal(holdsLinkFinger({ 6: 'h6', 1: 'x' }, link), true);
	assert.equal(holdsLinkFinger({ 0: 'h0' }, {}), false);
});

test('relinkStatus: đã xong, mã cũ còn trên máy, có vân tay ⇒ chép lại cho người mới', () => {
	const base = { status: 'done', copy_fp: true, old_deleted_at: null, fingers: { 0: 'h0' } };
	assert.equal(relinkStatus(base), 'copying');
	assert.equal(relinkStatus({ ...base, old_deleted_at: new Date() }), 'done');
	assert.equal(relinkStatus({ ...base, fingers: {} }), 'done');
	assert.equal(relinkStatus({ ...base, copy_fp: false }), 'done');
	for (const s of ['waiting', 'copying', 'deleting'])
		assert.equal(relinkStatus({ ...base, status: s }), s);
});
