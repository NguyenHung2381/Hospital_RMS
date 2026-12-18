// Loại khóa theo cách đăng ký (courseKind.js): đợt thực hành GPHN hay còn lại.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
	GPHN_TYPE,
	courseKindOf,
	courseKindSql,
} = require('../../src/modules/training/courses/courseKind');

test('courseKindOf: loại hình GPHN hoặc khóa mở liên tục ⇒ gphn; còn lại / thiếu ⇒ cme', () => {
	assert.equal(courseKindOf({ training_type_id: GPHN_TYPE, is_rolling: false }), 'gphn');
	assert.equal(courseKindOf({ training_type_id: null, is_rolling: true }), 'gphn');
	assert.equal(courseKindOf({ training_type_id: 'TRNTP-DTLT', is_rolling: false }), 'cme');
	assert.equal(courseKindOf({ training_type_id: null, is_rolling: 'false' }), 'cme');
	assert.equal(courseKindOf(null), 'cme');
	assert.equal(courseKindOf(undefined), 'cme');
});

test('courseKindSql: cùng điều kiện, theo alias', () => {
	const s = courseKindSql('c');
	assert.match(s, /c\.is_rolling = 'true'/);
	assert.match(s, new RegExp(`c\\.training_type_id = '${GPHN_TYPE}'`));
	assert.match(s, /THEN 'gphn' ELSE 'cme' END/);
});
