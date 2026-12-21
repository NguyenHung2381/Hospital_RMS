// Công nhận vòng đã Đạt: phải khoá hồ sơ TRƯỚC khi chép, không thì bấm 2 lần chép trùng vòng.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const log = install(async () => []);
const db = require('../../src/config/db');
const { carryOver } = require('../../src/modules/training/courses/enrollmentRotationService');

test('carryOver: khoá hồ sơ rồi mới chép vòng', async () => {
	await db.withTransaction((tx) => carryOver('DK1', 'U1', tx));
	const at = (re) => log.findIndex((l) => re.test(l.text));
	const lock = at(/FROM course_enrollments WHERE id = @id FOR UPDATE/);
	assert.ok(lock >= 0 && lock < at(/INSERT INTO enrollment_rotations/));
});
