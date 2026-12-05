// Cấp số CME: ID lặp trong 1 yêu cầu không tiêu 2 số; lượt cấp đồng thời không thay số
// người khác vừa cấp (khoá dòng khi đọc + UPDATE chỉ ghi khi chưa có số).
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

let updateRows = 1; // số dòng câu UPDATE ghi được (0 = người đó vừa có số ở lượt khác)
const log = [];
// dbLog: mọi câu + COMMIT / ROLLBACK của transaction giả
const dbLog = install(async (text, inputs) => {
	log.push({ text, inputs });
	if (/AS eligible/.test(text)) {
		const ids = Object.keys(inputs)
			.filter((k) => /^p\d+$/.test(k))
			.map((k) => inputs[k]);
		return ids.map((id) => ({ id, eligible: true }));
	}
	if (/UPDATE seminar_participants p\s+SET cme_year = @year/.test(text))
		return Array.from({ length: updateRows }, () => ({}));
	return [];
});
let seq = 0;
require('../../src/utils/idGenerator').genCmeNo = async () => ++seq;
require('../../src/modules/events/eventService').broadcast = () => {};
require('../../src/modules/seminars/seminarParticipantService').ensureSeminar = async () => ({
	id: 'HN1',
	event_year: 2026,
	cme_default_credits: 3,
});
const { issueCme } = require('../../src/modules/seminars/seminarCmeService');

test('cùng 1 người gửi 2 lần ⇒ chỉ cấp 1 số', async () => {
	seq = 0;
	log.length = 0;
	const r = await issueCme('HN1', ['SP1', 'SP1', 'SP2'], 'U1');
	assert.deepEqual(r, { issued: 2, from: 1, to: 2, year: 2026, skipped: 0 });
	const upd = log.filter((x) => /UPDATE seminar_participants/.test(x.text));
	assert.deepEqual(
		upd.map((x) => x.inputs.pid),
		['SP1', 'SP2'],
	);
});

test('đọc danh sách cần cấp có khoá dòng; UPDATE chỉ ghi khi chưa có số', async () => {
	log.length = 0;
	await issueCme('HN1', ['SP1'], 'U1');
	const sel = log.find((x) => /AS eligible/.test(x.text));
	assert.match(sel.text, /FOR UPDATE OF p/);
	const upd = log.find((x) => /UPDATE seminar_participants/.test(x.text));
	assert.match(upd.text, /WHERE p.id = @pid AND p.cme_seq IS NULL/);
	// Chưa nhập tay tín chỉ ⇒ quy đổi theo vai trò (Phụ lục I TT 32), không dùng chung 1 mức
	assert.match(upd.text, /cme_credits = COALESCE\(p.cme_credits,/);
	assert.match(upd.text, /participation_type = 'speaker'/);
});

test('người vừa có số ở lượt khác ⇒ 409 và hoàn tác cả lượt, không thay số đã cấp', async () => {
	updateRows = 0;
	log.length = 0;
	try {
		await assert.rejects(issueCme('HN1', ['SP1'], 'U1'), { statusCode: 409 });
	} finally {
		updateRows = 1;
	}
	assert.equal(dbLog.at(-1).text, 'ROLLBACK');
});
