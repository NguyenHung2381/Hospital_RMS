// Tra trạng thái hồ sơ đề tài công khai (publicPortalService.getTopicStatus) chỉ áp dụng cho đề
// tài nộp qua cổng công khai (t.created_by NULL) và chỉ khớp liên hệ do người nộp tự khai
// (tm.created_by NULL) — findings C06. Đề tài nội bộ: email thành viên là email nhân viên (tự
// điền theo tài khoản), ai biết cũng tra được tiêu đề + trạng thái.
process.env.JWT_SECRET = 'test-secret';
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

const TOPICS = [
	{ id: 'NCKH_2026_007', title: 'Đề tài nội bộ', status: 'rejected', created_by: 'U1' },
	{ id: 'NCKH_2026_008', title: 'Đề tài công khai', status: 'submitted', created_by: null },
];
const MEMBERS = [
	{ topic_id: 'NCKH_2026_007', email: 'nv@benhvien.vn', phone_number: null, created_by: 'U1' },
	{
		topic_id: 'NCKH_2026_008',
		email: 'nguoinop@example.test',
		phone_number: '0900000001',
		created_by: null,
	},
	// Nhân viên thêm thành viên vào hồ sơ công khai sau đó
	{ topic_id: 'NCKH_2026_008', email: 'nv2@benhvien.vn', phone_number: null, created_by: 'U2' },
];

// CSDL giả làm đúng các điều kiện created_by IS NULL có trong câu SQL nhận được
const log = install(async (text, inputs) => {
	if (/FROM topics t\s+JOIN topic_members tm/.test(text)) {
		const topicPublic = /t\.created_by IS NULL/.test(text);
		const memberPublic = /tm\.created_by IS NULL/.test(text);
		return TOPICS.filter(
			(t) => t.id === inputs.id && (!topicPublic || t.created_by === null),
		).flatMap((t) =>
			MEMBERS.filter((m) => m.topic_id === t.id && (!memberPublic || m.created_by === null)).map(
				(m) => ({ ...t, ...m, created_at: null, updated_at: null }),
			),
		);
	}
	return [];
});

const { getTopicStatus } = require('../../src/modules/public/publicPortalService');

test('đề tài nội bộ: đúng email thành viên vẫn không tra được', async () => {
	assert.equal(await getTopicStatus('NCKH_2026_007', 'nv@benhvien.vn'), null);
	const q = log.find((x) => /FROM topics t/.test(x.text));
	assert.match(q.text, /t\.created_by IS NULL/);
	assert.match(q.text, /tm\.created_by IS NULL/);
});

test('hồ sơ công khai: khớp liên hệ người nộp tự khai; không khớp liên hệ do nhân viên thêm', async () => {
	const r = await getTopicStatus('NCKH_2026_008', 'NguoiNop@example.test');
	assert.equal(r?.title, 'Đề tài công khai');
	assert.equal((await getTopicStatus('NCKH_2026_008', '+84 900 000 001'))?.status, 'submitted');
	assert.equal(await getTopicStatus('NCKH_2026_008', 'nv2@benhvien.vn'), null);
});
