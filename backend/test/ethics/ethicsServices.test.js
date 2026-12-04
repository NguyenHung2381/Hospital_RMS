// Cổng Hội đồng Đạo đức (quyết định, thư mời họp, quy trình, giấy chứng nhận) với CSDL giả:
// kiểm tra dữ liệu nhập, chặn trùng số văn bản trong năm, ghi người thao tác, tìm kiếm
// tham số hoá, gắn / gỡ file đính kèm.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');

require('../../src/modules/events/eventService').broadcast = () => {};

// File đính kèm: thay trainingFileService để không đụng đĩa
const fileSvc = require('../../src/modules/training/trainingFileService');
const files = { saved: [], deleted: [] };
fileSvc.saveUploadedFile = async (type, entityId) => {
	const f = { id: `TF${files.saved.length + 1}`, entity_type: type, entity_id: entityId };
	files.saved.push(f);
	return f;
};
fileSvc.softDelete = async (id) => {
	files.deleted.push(id);
	return `/uploads/x/${id}`;
};

// Trạng thái CSDL giả cho từng test
const state = {
	duplicate: false,
	existing: null,
	topicExists: true,
	updateHits: true,
	deleted: null,
};
const log = install(async (text, inputs) => {
	if (text.includes('lower(btrim(')) return state.duplicate ? [{ id: 'KHAC' }] : [];
	if (text.includes('FROM topics WHERE id = @topic_id'))
		return state.topicExists ? [{ id: inputs.topic_id }] : [];
	if (/WHERE [dcip]\.id = @id/.test(text))
		return state.existing ? [{ ...state.existing, id: inputs.id }] : [];
	if (text.startsWith('UPDATE ethics_') && text.includes('RETURNING'))
		return state.updateHits ? [{ old_id: 'TF_CU' }] : [];
	if (text.startsWith('DELETE FROM ethics_')) return state.deleted ? [state.deleted] : [];
	if (text.includes('COUNT(*)')) return [{ total: 0 }];
	return [];
});

const decisions = require('../../src/modules/ethics/ethicsDecisionService');
const certificates = require('../../src/modules/ethics/ethicsCertificateService');
const invitations = require('../../src/modules/ethics/ethicsInvitationService');
const procedures = require('../../src/modules/ethics/ethicsProcedureService');

const reset = () => {
	log.length = 0;
	files.saved.length = 0;
	files.deleted.length = 0;
	Object.assign(state, {
		duplicate: false,
		existing: null,
		topicExists: true,
		updateHits: true,
		deleted: null,
	});
};
const find = (needle) => {
	const i = log.findIndex((l) => l.text.includes(needle));
	assert.ok(i >= 0, `có câu ${needle}`);
	return { i, ...log[i] };
};
const writes = () => log.filter((l) => /^\s*(INSERT|UPDATE|DELETE)/.test(l.text));

// ─── Quyết định ────────────────────────────────────────────────────────────────

test('quyết định: thiếu số / tên ⇒ 400, không ghi', async () => {
	reset();
	await assert.rejects(decisions.create({ title: 'QĐ thành lập' }, 'A'), { statusCode: 400 });
	await assert.rejects(decisions.create({ decision_no: '  ', title: 'X' }, 'A'), {
		statusCode: 400,
	});
	await assert.rejects(decisions.create({ decision_no: '12/QĐ-BV' }, 'A'), { statusCode: 400 });
	assert.equal(writes().length, 0);
});

test('quyết định: ngày sai ⇒ 400', async () => {
	reset();
	for (const issue_date of ['2026-02-30', '30/01/2026', 'abc']) {
		await assert.rejects(
			decisions.create({ decision_no: '1', title: 'X', issue_date }, 'A'),
			{ statusCode: 400 },
			issue_date,
		);
	}
	assert.equal(writes().length, 0);
});

test('quyết định: tạo mới trim dữ liệu, chuỗi rỗng ⇒ NULL, mã do server sinh, có người thao tác', async () => {
	reset();
	await decisions.create(
		{
			decision_no: ' 15/QĐ-BV ',
			title: ' Thành lập Hội đồng Đạo đức ',
			issue_date: '2026-03-05',
			note: '',
			id: 'GIA',
			file_id: 'TF_LA',
		},
		'ADMIN',
	);
	const dup = find('lower(btrim(');
	assert.equal(dup.inputs.no, '15/QĐ-BV');
	assert.equal(dup.inputs.year, 2026);
	assert.equal(dup.inputs.exclude_id, null);
	const ins = find('INSERT INTO ethics_decisions');
	assert.equal(ins.inputs.decision_no, '15/QĐ-BV');
	assert.equal(ins.inputs.title, 'Thành lập Hội đồng Đạo đức');
	assert.equal(ins.inputs.issue_date, '2026-03-05');
	assert.equal(ins.inputs.note, null);
	assert.equal(ins.inputs.actor_id, 'ADMIN');
	assert.match(ins.inputs.new_id, /^QD[0-9A-F]{18}$/);
	assert.ok(!ins.text.includes('file_id'), 'không nhận file_id gửi kèm');
	const iActor = log.findIndex((l) => l.text.includes('app.current_user_id'));
	assert.ok(iActor >= 0 && iActor < ins.i);
});

test('quyết định: trùng số trong cùng năm ⇒ 409, không ghi', async () => {
	reset();
	state.duplicate = true;
	await assert.rejects(
		decisions.create({ decision_no: '15/QĐ-BV', title: 'X', issue_date: '2026-01-01' }, 'A'),
		{ statusCode: 409, message: /trong năm 2026/ },
	);
	assert.equal(writes().length, 0);
});

test('quyết định: sửa chỉ SET trường gửi lên; đổi số thì so trùng theo ngày hiện có, trừ chính nó', async () => {
	reset();
	state.existing = {
		decision_no: '15/QĐ-BV',
		title: 'Cũ',
		issue_date: new Date(2025, 5, 1),
	};
	await decisions.update('QD1', { decision_no: '16/QĐ-BV', created_by: 'HACK' }, 'A');
	const dup = find('lower(btrim(');
	assert.equal(dup.inputs.year, 2025);
	assert.equal(dup.inputs.exclude_id, 'QD1');
	const upd = find('UPDATE ethics_decisions SET');
	const set = upd.text.split(' SET ')[1].split(' WHERE')[0];
	assert.match(set, /decision_no = @decision_no/);
	assert.ok(!/title|issue_date|created_by/.test(set));
});

test('quyết định: sửa xoá trắng trường bắt buộc ⇒ 400; không tồn tại ⇒ 404', async () => {
	reset();
	state.existing = { decision_no: '1', title: 'X', issue_date: null };
	await assert.rejects(decisions.update('QD1', { title: '' }, 'A'), { statusCode: 400 });
	state.existing = null;
	await assert.rejects(decisions.update('QD1', { title: 'Y' }, 'A'), { statusCode: 404 });
	assert.equal(writes().length, 0);
});

test('quyết định: xoá gỡ luôn file; không tồn tại ⇒ 404', async () => {
	reset();
	state.deleted = { file_id: 'TF9' };
	await decisions.remove('QD1', 'A');
	assert.deepEqual(files.deleted, ['TF9']);
	reset();
	await assert.rejects(decisions.remove('QD1', 'A'), { statusCode: 404 });
});

test('quyết định: gắn file mới thay file cũ; bản ghi đã mất thì gỡ file vừa lưu, 404', async () => {
	reset();
	state.existing = { decision_no: '1', title: 'X' };
	await decisions.setFile('QD1', { filename: 'a.pdf' }, 'A');
	assert.equal(files.saved[0].entity_type, 'ethics_decision');
	assert.equal(files.saved[0].entity_id, 'QD1');
	const upd = find('UPDATE ethics_decisions SET file_id = @file_id');
	assert.equal(upd.inputs.file_id, 'TF1');
	assert.deepEqual(files.deleted, ['TF_CU']);

	reset();
	state.updateHits = false;
	await assert.rejects(decisions.setFile('QD1', { filename: 'a.pdf' }, 'A'), { statusCode: 404 });
	assert.deepEqual(files.deleted, ['TF1']);
});

test('quyết định: danh sách tìm không dấu, tham số hoá; lọc năm và thiếu file', async () => {
	reset();
	// queryAll giả chỉ trả 1 tập kết quả (thiếu total) ⇒ chỉ xét câu SQL
	await decisions
		.getAll({ search: "  Dao duc' --", year: '2026', file: 'missing', limit: '5' })
		.catch(() => {});
	const q = log[0];
	assert.match(
		q.text,
		/unaccent\(lower\(COALESCE\(d\.title, ''\)\)\) LIKE unaccent\(lower\(@q\)\)/,
	);
	assert.equal(q.inputs.q, "%Dao duc' --%");
	assert.ok(!q.text.includes("duc'"));
	assert.equal(q.inputs.year, 2026);
	assert.match(q.text, /f\.id IS NULL/);
	assert.equal(q.inputs.limit, 5);

	reset();
	await decisions.getAll({ year: 'abc', file: 'khac' }).catch(() => {});
	assert.ok(!('year' in log[0].inputs));
	assert.ok(!log[0].text.includes('f.id IS NULL'));
});

// ─── Giấy chứng nhận ───────────────────────────────────────────────────────────

test('giấy chứng nhận: thiếu nội dung đề tài ⇒ 400; đề tài liên kết không có ⇒ 400', async () => {
	reset();
	await assert.rejects(certificates.create({ certificate_no: '01/GCN' }, 'A'), {
		statusCode: 400,
	});
	state.topicExists = false;
	await assert.rejects(
		certificates.create({ topic_content: 'Nghiên cứu X', topic_id: 'DT_KHONG_CO' }, 'A'),
		{ statusCode: 400, message: /Đề tài liên kết/ },
	);
	assert.equal(writes().length, 0);
});

test('giấy chứng nhận: tạo mới, năm so trùng = năm họp; nhận mã đề tài, bỏ ngày biên bản', async () => {
	reset();
	await certificates.create(
		{
			meeting_date: '2026-04-10',
			minutes_date: '2026-04-10',
			minutes_title: 'Biên bản họp HĐĐĐ',
			certificate_no: '03/2026/GCN-HĐĐĐ',
			topic_code: ' NCKH-2026-15 ',
			topic_content: 'Đánh giá hiệu quả ...',
			topic_id: '',
		},
		'A',
	);
	assert.equal(find('lower(btrim(').inputs.year, 2026);
	const ins = find('INSERT INTO ethics_certificates');
	assert.equal(ins.inputs.meeting_date, '2026-04-10');
	assert.equal(ins.inputs.topic_code, 'NCKH-2026-15');
	assert.ok(!ins.text.includes('minutes_date'), 'không ghi ngày biên bản nữa');
	assert.equal(ins.inputs.topic_id, null);
	assert.equal(ins.inputs.certificate_no, '03/2026/GCN-HĐĐĐ');
	assert.match(ins.inputs.new_id, /^GCN[0-9A-F]{17}$/);
	assert.ok(!log.some((l) => l.text.includes('FROM topics WHERE')), 'topic_id rỗng ⇒ không tra');
});

test('giấy chứng nhận: không có số thì không so trùng', async () => {
	reset();
	state.duplicate = true;
	await certificates.create({ topic_content: 'X', meeting_date: '2026-01-02' }, 'A');
	assert.ok(!log.some((l) => l.text.includes('lower(btrim(')));
	find('INSERT INTO ethics_certificates');
});

test('giấy chứng nhận: sửa ngày họp ⇒ so trùng số hiện có theo năm mới; gỡ liên kết đề tài', async () => {
	reset();
	state.existing = {
		certificate_no: '03/GCN',
		meeting_date: new Date(2025, 11, 20),
		topic_content: 'X',
	};
	await certificates.update('GCN1', { meeting_date: '2026-01-05', topic_id: null }, 'A');
	const dup = find('lower(btrim(');
	assert.equal(dup.inputs.no, '03/GCN');
	assert.equal(dup.inputs.year, 2026);
	const upd = find('UPDATE ethics_certificates SET');
	assert.match(upd.text, /meeting_date = @meeting_date/);
	assert.match(upd.text, /topic_id = @topic_id/);
	assert.equal(upd.inputs.topic_id, null);
	assert.ok(!/certificate_no =|topic_content =/.test(upd.text));
});

test('giấy chứng nhận: 3 loại file vào đúng cột / thư mục; xoá gỡ cả 3 file', async () => {
	reset();
	state.existing = { topic_content: 'X' };
	await certificates.setFile('GCN1', 'minutes', { filename: 'bb.pdf' }, 'A');
	await certificates.setFile('GCN1', 'certificate', { filename: 'gcn.pdf' }, 'A');
	await certificates.setFile('GCN1', 'research', { filename: 'hs.pdf' }, 'A');
	assert.deepEqual(
		files.saved.map((f) => f.entity_type),
		['ethics_minutes', 'ethics_certificate', 'ethics_research'],
	);
	find('SET minutes_file_id = @file_id');
	find('SET certificate_file_id = @file_id');
	find('SET research_file_id = @file_id');

	reset();
	await certificates.clearFile('GCN1', 'certificate', 'A');
	find('SET certificate_file_id = NULL');
	assert.deepEqual(files.deleted, ['TF_CU']);

	reset();
	state.deleted = { minutes_file_id: 'TF1', certificate_file_id: null, research_file_id: 'TF3' };
	await certificates.remove('GCN1', 'A');
	assert.deepEqual(files.deleted, ['TF1', 'TF3']);
});

test('giấy chứng nhận: lọc thiếu file = thiếu 1 trong 3 file; tìm cả mã đề tài; gợi ý đề tài cần từ khoá', async () => {
	reset();
	await certificates.getAll({ file: 'missing', search: 'tim mach' }).catch(() => {});
	assert.match(log[0].text, /\(mf\.id IS NULL OR cf\.id IS NULL OR rf\.id IS NULL\)/);
	assert.match(log[0].text, /t\.title/);
	assert.match(log[0].text, /c\.topic_code/);
	reset();
	assert.deepEqual(await certificates.topicOptions('   '), []);
	assert.equal(log.length, 0);
});

test('file đính kèm trả về khóa file_url ⇒ middleware ký link /uploads (không ký thì xem file bị 403)', async () => {
	reset();
	state.existing = {
		decision_no: '1',
		title: 'X',
		file_id: 'TF1',
		file_name: 'QĐ.pdf',
		file_url: '/uploads/training/ethics_decision/QD1/a.pdf',
	};
	const d = await decisions.getById('QD1');
	assert.deepEqual(Object.keys(d.file).sort(), ['file_name', 'file_url', 'id']);
	process.env.UPLOAD_URL_SECRET ||= 'khoa-thu-ky-link';
	const { signDeep } = require('../../src/utils/signedUpload');
	assert.match(
		signDeep(d).file.file_url,
		/^\/uploads\/training\/ethics_decision\/QD1\/a\.pdf\?exp=\d+&sig=/,
	);

	state.existing = {
		topic_content: 'X',
		minutes_file_id: 'TF2',
		minutes_file_name: 'BB.pdf',
		minutes_file_url: '/uploads/training/ethics_minutes/GCN1/b.pdf',
		cert_file_id: null,
	};
	const c = await certificates.getById('GCN1');
	assert.match(signDeep(c).minutes_file.file_url, /\?exp=\d+&sig=/);
	assert.equal(c.certificate_file, null);
	assert.equal(c.research_file, null);
});

// ─── Thư mời họp ───────────────────────────────────────────────────────────────

test('thư mời: thiếu ngày họp / nội dung ⇒ 400; giờ sai ⇒ 400', async () => {
	reset();
	await assert.rejects(invitations.create({ content: 'Họp xét duyệt' }, 'A'), { statusCode: 400 });
	await assert.rejects(invitations.create({ meeting_date: '2026-05-04' }, 'A'), {
		statusCode: 400,
	});
	for (const meeting_time of ['25:00', '8h30', '08:60']) {
		await assert.rejects(
			invitations.create({ meeting_date: '2026-05-04', content: 'X', meeting_time }, 'A'),
			{ statusCode: 400 },
			meeting_time,
		);
	}
	assert.equal(writes().length, 0);
});

test('thư mời: tạo mới — giờ HH:MM, trùng số trong năm họp ⇒ 409', async () => {
	reset();
	await invitations.create(
		{
			meeting_date: '2026-05-04',
			meeting_time: '14:00:00',
			invitation_no: ' 12/TM-HĐĐĐ ',
			content: 'Xét duyệt đề cương',
			location: 'Phòng họp A',
		},
		'A',
	);
	const dup = find('lower(btrim(');
	assert.equal(dup.inputs.no, '12/TM-HĐĐĐ');
	assert.equal(dup.inputs.year, 2026);
	const ins = find('INSERT INTO ethics_invitations');
	assert.equal(ins.inputs.meeting_time, '14:00');
	assert.equal(ins.inputs.location, 'Phòng họp A');
	assert.match(ins.inputs.new_id, /^TM[0-9A-F]{18}$/);

	reset();
	state.duplicate = true;
	await assert.rejects(
		invitations.create({ meeting_date: '2026-05-04', invitation_no: '12/TM', content: 'X' }, 'A'),
		{ statusCode: 409 },
	);
	assert.equal(writes().length, 0);
});

test('thư mời: file vào thư mục ethics_invitation; lọc năm theo ngày họp', async () => {
	reset();
	state.existing = { content: 'X' };
	await invitations.setFile('TM1', { filename: 'tm.pdf' }, 'A');
	assert.equal(files.saved[0].entity_type, 'ethics_invitation');
	find('UPDATE ethics_invitations SET file_id = @file_id');

	reset();
	await invitations.getAll({ year: '2026', search: 'phong hop' }).catch(() => {});
	assert.match(log[0].text, /EXTRACT\(YEAR FROM i\.meeting_date\)/);
	assert.match(log[0].text, /i\.location/);
});

// ─── Quy trình ─────────────────────────────────────────────────────────────────

test('quy trình: thiếu mã / tên ⇒ 400', async () => {
	reset();
	await assert.rejects(procedures.create({ title: 'Quy trình xét duyệt' }, 'A'), {
		statusCode: 400,
	});
	await assert.rejects(procedures.create({ code: 'QT.HĐĐĐ.01' }, 'A'), { statusCode: 400 });
	assert.equal(writes().length, 0);
});

test('quy trình: chặn trùng theo (mã, phiên bản), không theo năm', async () => {
	reset();
	await procedures.create(
		{ code: 'QT.HĐĐĐ.01', title: 'Xét duyệt', version: '2.0', issue_date: '2026-01-10' },
		'A',
	);
	const dup = find('lower(btrim(code))');
	assert.equal(dup.inputs.code, 'QT.HĐĐĐ.01');
	assert.equal(dup.inputs.version, '2.0');
	assert.ok(!('year' in dup.inputs));
	assert.match(find('INSERT INTO ethics_procedures').inputs.new_id, /^QT[0-9A-F]{18}$/);

	reset();
	state.duplicate = true;
	await assert.rejects(procedures.create({ code: 'QT.HĐĐĐ.01', title: 'X', version: '2.0' }, 'A'), {
		statusCode: 409,
		message: /phiên bản 2\.0/,
	});
	assert.equal(writes().length, 0);
});

test('quy trình: sửa phiên bản ⇒ so trùng với mã hiện có, trừ chính nó; sửa tên thì không so', async () => {
	reset();
	state.existing = { code: 'QT.01', title: 'X', version: '1.0', issue_date: null };
	await procedures.update('QT1', { version: '1.1' }, 'A');
	const dup = find('lower(btrim(code))');
	assert.equal(dup.inputs.code, 'QT.01');
	assert.equal(dup.inputs.version, '1.1');
	assert.equal(dup.inputs.exclude_id, 'QT1');

	reset();
	state.existing = { code: 'QT.01', title: 'X', version: '1.0', issue_date: null };
	await procedures.update('QT1', { title: 'Y' }, 'A');
	assert.ok(!log.some((l) => l.text.includes('lower(btrim(')));
});

test('quy trình: file vào thư mục ethics_procedure; xoá gỡ file', async () => {
	reset();
	state.existing = { code: 'QT.01', title: 'X' };
	await procedures.setFile('QT1', { filename: 'qt.pdf' }, 'A');
	assert.equal(files.saved[0].entity_type, 'ethics_procedure');
	reset();
	state.deleted = { file_id: 'TF7' };
	await procedures.remove('QT1', 'A');
	assert.deepEqual(files.deleted, ['TF7']);
});
