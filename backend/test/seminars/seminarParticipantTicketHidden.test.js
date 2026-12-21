// H044 — listBySeminar (GET /seminars/:id/participants, quyền seminars:read) không trả mã vé
// (giá trị "cầm là dùng" của người đăng ký) trừ khi người gọi có seminars:update; luôn có
// has_ticket để giao diện biết dòng tự đăng ký qua QR.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

install(async (text) => {
	if (/FROM seminar_participants p\s+LEFT JOIN users/.test(text))
		return [
			{ id: 'P1', full_name: 'A', ticket_code: 'TK-SECRET-1' },
			{ id: 'P2', full_name: 'B', ticket_code: null },
		];
	return [];
});

const svc = require('../../src/modules/seminars/seminarParticipantService');

test('mặc định (người chỉ đọc): ẩn ticket_code, giữ has_ticket', async () => {
	const rows = await svc.listBySeminar('HN1');
	assert.deepEqual(
		rows.map((r) => [r.id, r.ticket_code, r.has_ticket]),
		[
			['P1', null, true],
			['P2', null, false],
		],
	);
	assert.ok(!JSON.stringify(rows).includes('TK-SECRET-1'));
});

test('người có seminars:update: thấy mã vé', async () => {
	const rows = await svc.listBySeminar('HN1', { withTicketCode: true });
	assert.equal(rows[0].ticket_code, 'TK-SECRET-1');
	assert.equal(rows[0].has_ticket, true);
});

test('controller truyền withTicketCode theo quyền seminars:update', async () => {
	const ctrl = require('../../src/modules/seminars/seminarController');
	const run = async (perms) => {
		let body;
		const res = {
			status() {
				return res;
			},
			json(b) {
				body = b;
				return res;
			},
		};
		await ctrl.listParticipants(
			{ params: { id: 'HN1' }, user: { id: 'U', permissions: new Set(perms) } },
			res,
			(e) => {
				throw e;
			},
		);
		return body.data;
	};
	assert.equal((await run(['seminars:read']))[0].ticket_code, null);
	assert.equal((await run(['seminars:read', 'seminars:update']))[0].ticket_code, 'TK-SECRET-1');
});

test('GET /seminars/:id: người chỉ đọc không nhận mã vé, đáp án, QR của đề chưa mở', async () => {
	const seminarService = require('../../src/modules/seminars/seminarService');
	const ctrl = require('../../src/modules/seminars/seminarController');
	const old = seminarService.getById;
	seminarService.getById = async () => ({
		id: 'HN1',
		participants: [{ id: 'P1', ticket_code: 'TK-SECRET-1' }],
		tests: [
			{
				id: 1,
				qr_enabled: false,
				qr_token: 'QR-DONG',
				test_questions: '[{"q":"1+1","answer":"DAP-AN"}]',
			},
			{ id: 2, qr_enabled: true, qr_token: 'QR-MO', test_questions: null },
		],
	});
	const get = (perms) =>
		new Promise((resolve, reject) => {
			const res = { status: () => res, json: (b) => resolve(JSON.stringify(b.data)) };
			ctrl.getById(
				{ params: { id: 'HN1' }, user: { id: 'U', permissions: new Set(perms) } },
				res,
				reject,
			);
		});
	try {
		const reader = await get(['seminars:read']);
		assert.doesNotMatch(reader, /TK-SECRET-1|DAP-AN|QR-DONG/);
		assert.match(reader, /QR-MO/);
		assert.match(reader, /1\+1/);
		assert.match(await get(['seminars:read', 'seminars:update']), /TK-SECRET-1.*DAP-AN|DAP-AN/);
	} finally {
		seminarService.getById = old;
	}
});
