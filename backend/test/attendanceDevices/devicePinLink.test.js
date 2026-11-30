process.env.LOG_LEVEL = 'silent';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
	copyState,
	parseFingers,
} = require('../../src/modules/attendanceDevices/devicePinLinkService');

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
