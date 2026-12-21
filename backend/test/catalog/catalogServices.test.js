// Danh mục NCKH (catalog) với CSDL giả: sinh mã tuần tự LDT/CD/RT trong
// transaction có khoá, cấp độ theo loại đợt / theo đợt (fallback khi chưa cấu
// hình), thay cấp độ của loại đợt trong 1 transaction, xoá khoa/phòng bị chặn khi còn dữ liệu thuộc khoa.
const test = require('node:test');
const assert = require('node:assert/strict');
const { install } = require('../auth/fakeDb');
const db = require('../../src/config/db');

require('../../src/modules/events/eventService').broadcast = () => {};

const state = {};
const reset = (over = {}) => {
	Object.assign(state, {
		maxId: null, // MAX(id) hiện có của bảng danh mục
		dupAbbr: [], // phân loại khác đang dùng cùng ký hiệu
		rtLevels: [], // round_type_levels
		rtLevelsError: null,
		existingLevels: ['CD01', 'CD02', 'CD03'],
		deptUsage: { id: 'DV001', name: 'Khoa A' }, // dòng đếm của departmentService.usage; null = không có khoa
		...over,
	});
	log.length = 0;
};
const LEVELS = [
	{ id: 'CD01', name: 'Cơ sở' },
	{ id: 'CD02', name: 'Tỉnh' },
	{ id: 'CD03', name: 'Bộ' },
];

const log = install(async (text, inputs) => {
	if (text.includes('AS v FROM')) return [{ v: state.maxId }];
	if (text.includes('FROM categories WHERE abbr = @abbr')) return state.dupAbbr;
	if (text.includes('CROSS JOIN (SELECT')) return state.deptUsage ? [state.deptUsage] : [];
	if (text.includes('FROM round_type_levels WHERE round_type_id')) {
		if (state.rtLevelsError) throw state.rtLevelsError;
		return state.rtLevels.map((level_id) => ({ level_id }));
	}
	if (text.includes('SELECT 1 AS x FROM levels WHERE id = @lid'))
		return state.existingLevels.includes(inputs.lid) ? [{ x: 1 }] : [];
	if (/SELECT \* FROM (categories|levels|round_types) WHERE id = @id/.test(text))
		return [{ id: inputs.id }];
	if (text.includes('COUNT(*) AS total')) return [{ total: LEVELS.length }];
	if (text.includes('FROM levels')) return LEVELS;
	return [];
});
// queryAll giả của fakeDb chỉ trả 1 tập kết quả ⇒ chạy từng câu (getAll cần dòng total)
db.queryAll = async (req, statements) => {
	const out = [];
	for (const s of statements) out.push((await req.query(s)).recordset);
	return out;
};

const roundService = require('../../src/modules/rounds/roundService');
const categoryService = require('../../src/modules/catalog/categoryService');
const levelService = require('../../src/modules/catalog/levelService');
const roundTypeService = require('../../src/modules/catalog/roundTypeService');
const departmentService = require('../../src/modules/catalog/departmentService');

const texts = () => log.map((l) => l.text);

test('category.create: mã LDT kế tiếp, sinh mã dưới khoá, ghi người thao tác, trong transaction', async () => {
	reset({ maxId: 'LDT07' });
	const row = await categoryService.create({ name: 'Lâm sàng', abbr: 'LS' }, 'ADMIN');
	assert.equal(row.id, 'LDT08');
	const t = texts();
	const iActor = t.findIndex((x) => x.includes('app.current_user_id'));
	const iLock = t.findIndex((x) => x.startsWith('LOCK gen_categories_LDT'));
	const iIns = t.findIndex((x) => x.includes('INSERT INTO categories'));
	assert.ok(iActor >= 0 && iLock > iActor && iIns > iLock && t.indexOf('COMMIT') > iIns);
	const ins = log[iIns].inputs;
	assert.deepEqual(
		[ins.id, ins.name, ins.abbr, ins.actor_id],
		['LDT08', 'Lâm sàng', 'LS', 'ADMIN'],
	);
});

test('category.create: bảng rỗng ⇒ LDT01; đã tới LDT99 ⇒ 409 và rollback', async () => {
	reset({ maxId: null });
	assert.equal((await categoryService.create({ name: 'A' }, 'A')).id, 'LDT01');

	reset({ maxId: 'LDT99' });
	await assert.rejects(categoryService.create({ name: 'B' }, 'A'), {
		statusCode: 409,
		message: 'Đã đạt giới hạn 99 danh mục',
	});
	assert.ok(texts().includes('ROLLBACK'));
	assert.ok(!texts().some((x) => x.includes('INSERT INTO categories')));
});

test('category.update: ghi ký hiệu viết tắt; trùng phân loại khác ⇒ 409, không ghi', async () => {
	reset();
	await categoryService.update('LDT01', { name: 'Lâm sàng', abbr: 'LS' }, 'A');
	const upd = log.find((l) => l.text.includes('UPDATE categories'));
	assert.match(upd.text, /abbr = @abbr/);
	assert.equal(upd.inputs.abbr, 'LS');

	reset({ dupAbbr: [{ name: 'Sáng kiến' }] });
	const dup = { statusCode: 409, message: /"SK" đã dùng cho phân loại "Sáng kiến"/ };
	await assert.rejects(categoryService.update('LDT01', { abbr: 'SK' }, 'A'), dup);
	await assert.rejects(categoryService.create({ name: 'Mới', abbr: 'SK' }, 'A'), dup);
	assert.ok(!texts().some((x) => /(UPDATE|INSERT INTO) categories/.test(x)));
});

test('POST / PUT categories: ký hiệu bắt buộc khi thêm, 1–5 chữ in hoa / số', async () => {
	const { validationResult } = require('express-validator');
	const router = require('../../src/modules/catalog/categories.routes');
	const errors = async (method, path, body) => {
		const { route } = router.stack.find((l) => l.route.path === path && l.route.methods[method]);
		const req = { body };
		for (const { handle } of route.stack) if (handle.run) await handle.run(req);
		return validationResult(req).array().length;
	};
	for (const abbr of ['LS', 'NCK26'])
		assert.equal(await errors('post', '/categories', { name: 'A', abbr }), 0, abbr);
	for (const abbr of [undefined, '', 'ls', 'ĐT', 'A_B', 'NCKH26']) {
		assert.ok(await errors('post', '/categories', { name: 'A', abbr }), String(abbr));
		if (abbr !== undefined) assert.ok(await errors('put', '/categories/:id', { abbr }), abbr);
	}
	assert.equal(await errors('put', '/categories/:id', { name: 'A' }), 0, 'sửa tên không cần gửi');
});

test('level.create / roundType.create: mã CDnn / RTnn tuần tự', async () => {
	reset({ maxId: 'CD03' });
	assert.equal((await levelService.create({ name: 'Quốc gia' }, 'A')).id, 'CD04');
	reset({ maxId: 'RT09' });
	assert.equal((await roundTypeService.create({ name: 'Đột xuất' }, 'A')).id, 'RT10');
	assert.ok(texts().some((x) => x.includes('INSERT INTO round_types')));
});

test('create (cấp độ / loại đợt / lĩnh vực) xoá cache danh sách như crudService.create', async () => {
	for (const [svc, table, maxId] of [
		[levelService, 'levels', 'CD03'],
		[roundTypeService, 'round_types', 'RT01'],
		[categoryService, 'categories', 'LDT01'],
	]) {
		reset({ maxId });
		const listReads = () =>
			log.filter((l) => l.text.includes(`SELECT * FROM ${table}`) && /ORDER BY/.test(l.text))
				.length;
		await svc.getAll();
		const before = listReads();
		await svc.getAll();
		assert.equal(listReads(), before, `${table}: lần 2 trúng cache`);
		await svc.create({ name: 'Mới' }, 'A');
		await svc.getAll();
		assert.equal(listReads(), before + 1, `${table}: sau create phải đọc lại DB`);
	}
});

test('getLevelIdsForRoundType: không có loại đợt / bảng chưa có ⇒ []', async () => {
	reset();
	assert.deepEqual(await levelService.getLevelIdsForRoundType(null), []);
	assert.equal(log.length, 0);
	reset({ rtLevelsError: new Error('relation "round_type_levels" does not exist') });
	assert.deepEqual(await levelService.getLevelIdsForRoundType('RT01'), []);
	reset({ rtLevels: ['CD02'] });
	assert.deepEqual(await levelService.getLevelIdsForRoundType('RT01'), ['CD02']);
});

test('getForRound: loại đợt có cấu hình ⇒ chỉ trả cấp độ được phép; chưa cấu hình ⇒ tất cả', async () => {
	reset({ rtLevels: ['CD01', 'CD03'] });
	const r = await levelService.getForRound({ round_type_id: 'RT01' });
	assert.deepEqual(
		r.data.map((x) => x.id),
		['CD01', 'CD03'],
	);
	assert.equal(r.pagination.total, 2);

	reset({ rtLevels: [] });
	const all = await levelService.getForRound({ round_type_id: 'RT02' });
	assert.equal(all.data.length, 3);
});

test('getForRound: có round_id ⇒ lấy cấu hình của đợt (roundService), không đọc theo loại đợt', async () => {
	reset({ rtLevels: ['CD01'] });
	const orig = roundService.getAllowedLevelIds;
	roundService.getAllowedLevelIds = async (id) => (id === 'DOT2026.1' ? ['CD02'] : []);
	try {
		const r = await levelService.getForRound({ round_id: 'DOT2026.1', round_type_id: 'RT01' });
		assert.deepEqual(
			r.data.map((x) => x.id),
			['CD02'],
		);
	} finally {
		roundService.getAllowedLevelIds = orig;
	}
});

test('roundType.setLevels: xoá rồi ghi lại trong 1 transaction, bỏ trùng / rỗng / mã không tồn tại', async () => {
	reset({ rtLevels: ['CD01', 'CD02'] });
	const res = await roundTypeService.setLevels('RT01', ['CD01', 'CD01', '', null, 'CD99', 'CD02']);
	const t = texts();
	const iDel = t.findIndex((x) => x.includes('DELETE FROM round_type_levels'));
	const ins = log.filter((l) => l.text.includes('INSERT INTO round_type_levels'));
	assert.ok(ins.length >= 1);
	assert.ok(iDel >= 0 && iDel < t.findIndex((x) => x.includes('INSERT')));
	assert.ok(t.indexOf('COMMIT') > t.lastIndexOf(ins.at(-1).text), 'mọi câu ghi trước COMMIT');
	// Không phụ thuộc cách ghi (từng dòng VALUES hay 1 câu INSERT…SELECT FROM levels):
	// mã gửi xuống đã bỏ trùng / rỗng; mã không có trong levels bị lọc ở JS hoặc ở SQL.
	const sent = ins.flatMap((l) =>
		Object.entries(l.inputs)
			.filter(([k]) => /^lid/.test(k))
			.map(([, v]) => v),
	);
	assert.equal(new Set(sent).size, sent.length, 'không ghi trùng');
	assert.ok(
		sent.every((v) => typeof v === 'string' && v),
		'không có mã rỗng',
	);
	assert.ok(sent.includes('CD01') && sent.includes('CD02'));
	if (sent.includes('CD99'))
		assert.ok(
			ins.every((l) => /SELECT[\s\S]+FROM levels/.test(l.text)),
			'mã lạ chỉ được gửi xuống khi SQL tự lọc qua bảng levels',
		);
	assert.ok(ins.every((l) => l.inputs.rt === 'RT01'));
	assert.deepEqual(res, ['CD01', 'CD02']);
});

test('roundType.setLevels: lỗi giữa chừng ⇒ rollback (loại đợt không mất hết cấp độ)', async () => {
	reset();
	const orig = db.sql.Transaction.prototype.request;
	// Lỗi ở câu INSERT (sau khi đã DELETE) — DELETE phải được hoàn tác
	db.sql.Transaction.prototype.request = function () {
		const req = orig.call(this);
		const q = req.query;
		req.query = async (text) => {
			if (text.includes('INSERT INTO round_type_levels')) throw new Error('mất kết nối');
			return q(text);
		};
		return req;
	};
	try {
		await assert.rejects(roundTypeService.setLevels('RT01', ['CD01', 'CD02']), /mất kết nối/);
		assert.ok(texts().includes('ROLLBACK'));
		assert.ok(!texts().includes('COMMIT'));
	} finally {
		db.sql.Transaction.prototype.request = orig;
	}
});

test('department.remove: không còn dữ liệu thuộc khoa ⇒ khoá + đếm, dọn liên kết rồi xoá, trong 1 transaction có người thao tác', async () => {
	reset({ deptUsage: { id: 'DV001', name: 'Khoa A', lesson_departments: 2 } });
	await departmentService.remove('DV001', 'ADMIN');
	const t = texts();
	const iActor = t.findIndex((x) => x.includes('app.current_user_id'));
	const body = t.slice(iActor + 1, t.indexOf('COMMIT'));
	assert.ok(/FOR UPDATE OF d/.test(body[0]), body[0]);
	assert.deepEqual(
		// queryBatch giả (fakeDb) ghép cả lô thành 1 chuỗi ';\n'
		body
			.slice(1)
			.flatMap((x) => x.split(';\n'))
			.map((x) => x.split(' WHERE')[0]),
		[
			'DELETE FROM topic_related_departments',
			'DELETE FROM seminar_required_departments',
			'DELETE FROM departments',
		],
	);
	// Không còn bước âm thầm gỡ người / đề tài khỏi khoa
	assert.ok(!t.some((x) => /UPDATE (users|topics|topic_members|departments) SET/.test(x)));
	assert.ok(log.slice(iActor + 1, -1).every((l) => l.inputs.id === 'DV001'));
	assert.equal(log[iActor].inputs.actor_id, 'ADMIN');
});

test('department.remove: còn tài khoản / học viên ⇒ 409 liệt kê số lượng, không xoá, rollback', async () => {
	reset({
		deptUsage: { id: 'DV001', name: 'Khoa A', users: '3', trainees: 2, lesson_departments: 1 },
	});
	await assert.rejects(departmentService.remove('DV001', 'ADMIN'), (e) => {
		assert.equal(e.statusCode, 409);
		assert.match(e.message, /3 tài khoản người dùng/);
		assert.match(e.message, /2 học viên/);
		assert.doesNotMatch(e.message, /bài học/);
		return true;
	});
	assert.ok(!texts().some((x) => x.startsWith('DELETE')));
	assert.ok(texts().includes('ROLLBACK'));
});

test('department.remove: khoa không tồn tại ⇒ 404', async () => {
	reset({ deptUsage: null });
	await assert.rejects(departmentService.remove('DV404', 'ADMIN'), (e) => e.statusCode === 404);
});

test('department.usage: chỉ trả loại có số > 0, can_delete theo loại chặn', async () => {
	reset({
		deptUsage: { id: 'DV001', name: 'Khoa A', topics: 0, seminar_required_departments: '4' },
	});
	const u = await departmentService.usage('DV001');
	assert.equal(u.can_delete, true);
	assert.deepEqual(
		u.items.map((it) => [it.key, it.count, it.blocks]),
		[['seminar_required_departments', 4, false]],
	);
	assert.ok(!/FOR UPDATE/.test(texts().at(-1)));
	reset({ deptUsage: { id: 'DV001', name: 'Khoa A', child_departments: 1 } });
	assert.equal((await departmentService.usage('DV001')).can_delete, false);
});
