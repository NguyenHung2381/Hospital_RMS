const test = require('node:test');
const assert = require('node:assert/strict');
const db = require('../../src/utils/dbErrors');

const pgErr = (code, extra = {}) =>
	Object.assign(new Error('x'), { code, severity: 'ERROR', ...extra });

test('PostgreSQL: nhận diện theo SQLSTATE', () => {
	assert.equal(db.isUniqueViolation(pgErr('23505')), true);
	assert.equal(db.isForeignKeyViolation(pgErr('23503')), true);
	assert.equal(db.isCheckViolation(pgErr('23514')), true);
	assert.equal(db.isCheckViolation(pgErr('23503')), false);
	assert.equal(db.isMissingTable(pgErr('42P01')), true);
	assert.equal(db.isMissingColumn(pgErr('42703')), true);
	assert.equal(db.isDbError(pgErr('23505')), true);
	assert.equal(db.dbErrorCode(pgErr('23505')), '23505');
	// Lỗi mạng của Node cũng có code 5 ký tự nhưng không có severity
	assert.equal(db.isDbError(Object.assign(new Error('x'), { code: 'EPIPE' })), false);
});

test('constraintName: pg có sẵn, không có thì dò trong message; trả chữ thường', () => {
	assert.equal(
		db.constraintName(pgErr('23505', { constraint: 'uq_users_email' })),
		'uq_users_email',
	);
	assert.equal(
		db.constraintName(new Error('duplicate key value violates unique constraint "UX_users_email"')),
		'ux_users_email',
	);
	assert.equal(db.constraintName(new Error('khác')), null);
});

test('isDbError chỉ nhận lỗi có SQLSTATE từ DB', () => {
	assert.equal(db.isDbError(pgErr('40P01')), true);
	assert.equal(db.isDbError(Object.assign(new Error('x'), { statusCode: 400 })), false);
	assert.equal(db.isDbError({ code: '23505' }), false);
});

test('chuỗi dài hơn cột (22001) ⇒ 400 có hướng dẫn, không phải 500', () => {
	const errorHandler = require('../../src/middlewares/errorHandler');
	const handler = typeof errorHandler === 'function' ? errorHandler : errorHandler.errorHandler;
	const out = {};
	const res = {
		headersSent: false,
		status(c) {
			out.code = c;
			return res;
		},
		json(b) {
			out.body = b;
			return res;
		},
		setHeader() {},
	};
	const err = Object.assign(new Error('value too long'), { code: '22001', severity: 'ERROR' });
	handler(err, { method: 'POST', originalUrl: '/x', headers: {} }, res, () => {});
	assert.equal(out.code, 400);
	assert.match(out.body.message, /quá dài/);
});

test('accountPhone: gọn về 10 số, không gọn được thì để trống', () => {
	const { accountPhone } = require('../../src/utils/phone');
	assert.equal(accountPhone('+84 912.345.678'), '0912345678');
	assert.equal(accountPhone('84841234567'), '0841234567');
	assert.equal(accountPhone('841234567'), '841234567'); // 0841234567 mất số 0 đầu, không phải +84
	assert.equal(accountPhone('0912345678 / 0987654321'), null);
	assert.equal(accountPhone(''), null);
});
