const test = require('node:test');
const assert = require('node:assert/strict');
const {
	parseWorkbook,
	buildPreview,
	chainDays,
	parseTimeText,
	parseTimeCell,
	parseKind,
} = require('../../src/modules/training/courses/sessionLecturerImportService');
const {
	runsOf,
	kindsOf,
	rowHours,
} = require('../../src/modules/training/courses/teachingPlanService');
const {
	buildTeachingPlanTemplate,
} = require('../../src/modules/training/courses/exports/teachingPlanTemplate');

test('parseTimeText: khoảng ngày, 1 ngày, kèm giờ, chữ mẫu, sai', () => {
	assert.deepEqual(parseTimeText('Từ ngày 27/11/2026 đến ngày 05/12/2026'), {
		from: '2026-11-27',
		to: '2026-12-05',
		start: null,
	});
	assert.deepEqual(parseTimeText('Ngày 25/11/2026 (07:30)'), {
		from: '2026-11-25',
		to: '2026-11-25',
		start: '07:30',
	});
	assert.deepEqual(parseTimeText('Từ ngày….. đến ngày…….'), {});
	assert.deepEqual(parseTimeText(''), {});
	assert.ok(parseTimeText('Từ ngày 05/12/2026 đến ngày 27/11/2026').error);
	assert.ok(parseTimeText('31/02/2026').error);
	assert.ok(parseTimeText('tuần 3').error);
	// Chữ không có ngày không được coi như ô trống (sẽ áp cho MỌI buổi của phần đó)
	assert.ok(parseTimeText('sáng thứ hai').error);
	assert.ok(parseTimeText('Từ ngày… đến ngày… (chiều)').error);
	assert.deepEqual(parseTimeText('Từ ngày đến ngày'), {});
});

test('parseTimeCell: ô ngày–giờ của Excel giữ giờ bắt đầu', () => {
	const at = (iso, numFmt) => parseTimeCell({ value: new Date(iso), numFmt }, '');
	assert.deepEqual(at('2026-11-25T07:30:00Z'), {
		from: '2026-11-25',
		to: '2026-11-25',
		start: '07:30',
	});
	// Số thực của Excel lệch vài ms ⇒ làm tròn phút
	assert.equal(at('2026-11-25T13:29:59.997Z').start, '13:30');
	assert.equal(at('2026-11-25T00:00:00Z', 'dd/mm/yyyy').start, null);
	assert.equal(at('2026-11-25T00:00:00Z', 'dd/mm/yyyy hh:mm').start, '00:00');
	assert.equal(at('2026-11-25T00:00:00Z', '"Thứ" dddd dd/mm/yyyy').start, null);
	// Ô công thức: lấy kết quả
	assert.equal(
		parseTimeCell({ value: { formula: 'A1', result: new Date('2026-11-25T07:30:00Z') } }, '').start,
		'07:30',
	);
});

test('mã bài và tên bài phải cùng 1 bài; mã sai không tự tìm theo tên', () => {
	const { items, warnings } = buildPreview(
		[
			row(4, { code: 'DTLT_23_01', title: 'Bài hai', main: 'Phạm Hồng Thái' }),
			row(5, { code: 'DTLT_99', title: 'Bài một', main: 'Phạm Hồng Thái' }),
			row(6, { code: 'DTLT_23_01', title: 'bài  MỘT', main: 'Phạm Hồng Thái' }),
			row(7, { code: '', title: 'Bài hai', main: 'Phạm Hồng Thái' }),
		],
		LOOKUPS(),
	);
	assert.deepEqual(
		items.map((i) => [i.row, i.status]),
		[
			[4, 'skipped'],
			[5, 'skipped'],
			[6, 'unchanged'],
			[7, 'update'],
		],
	);
	assert.match(warnings[0], /mã bài "DTLT_23_01" là bài "Bài một", khác tên "Bài hai"/);
	assert.match(warnings[1], /mã bài "DTLT_99" không thuộc khóa/);
});

test('parseKind: LT / TH', () => {
	assert.equal(parseKind('LT'), 'theory');
	assert.equal(parseKind('Thực hành'), 'practice');
	assert.equal(parseKind(''), '');
	assert.equal(parseKind('Seminar'), null);
});

const S = (id, lesson, date, start, kind, lecturer_id, lecturer_name, assistants = []) => ({
	id,
	subject_id: lesson,
	session_date: new Date(`${date}T00:00:00Z`),
	start_time: start,
	end_time: null,
	session_kind: kind,
	lecturer_id,
	lecturer_name,
	assistants,
});

const LOOKUPS = () => ({
	course: { id: 'KH1', name: 'Khóa 1' },
	lessons: [
		{ id: 'B1', code: 'DTLT_23_01', title: 'Bài một', theory_hours: 4, practice_hours: 16 },
		{ id: 'B2', code: 'DTLT_23_02', title: 'Bài hai', theory_hours: 8, practice_hours: 0 },
	],
	candidates: [
		{ id: 'GV1', full_name: 'Phạm Hồng Thái', group: 'department' },
		{ id: 'GV2', full_name: 'GS.TS. Trần Thị B', group: 'other' },
	],
	lecturers: [
		{ id: 'GV1', full_name: 'Phạm Hồng Thái', is_active: true, user_id: 'U1', staff_number: 1001 },
		{
			id: 'GV2',
			full_name: 'GS.TS. Trần Thị B',
			is_active: true,
			user_id: null,
			staff_number: null,
		},
		{ id: 'GV3', full_name: 'Lê Văn C', is_active: true, user_id: 'U3', staff_number: 1003 },
	],
	staff: [
		{ id: 'U1', full_name: 'Phạm Hồng Thái', staff_number: 1001, is_active: true, has_license: 1 },
		{ id: 'U3', full_name: 'Lê Văn C', staff_number: 1003, is_active: true, has_license: 1 },
		// Có CCHN, chưa là giảng viên ⇒ ghi thì tự tạo hồ sơ GV
		{ id: 'U9', full_name: 'Đỗ Thị D', staff_number: 1009, is_active: true, has_license: 1 },
	],
	sessions: [
		S('BH1', 'B1', '2026-11-20', '05:00', 'theory', 'GV1', 'Phạm Hồng Thái'),
		S('BH2', 'B1', '2026-11-20', '05:40', 'practice', 'GV1', 'Phạm Hồng Thái'),
		S('BH3', 'B1', '2026-11-21', '07:30', 'practice', 'GV1', 'Phạm Hồng Thái'),
		S('BH4', 'B1', '2026-11-22', '07:30', 'practice', null, null),
		S('BH5', 'B2', '2026-11-23', '07:30', null, null, null), // chưa ghi loại ⇒ LT
	],
});

const row = (r, x) => ({
	r,
	code: 'DTLT_23_01',
	title: 'Bài một',
	kind_text: '',
	kind: 'theory',
	main_code: '',
	main: '',
	asst_code: '',
	asst: '',
	time_text: '',
	time: {},
	...x,
});
const day = (d, start = null) => ({ from: d, to: d, start });

test('1 bài nhiều ngày + GV chính & trợ giảng: áp cho các buổi TH trong khoảng ngày', () => {
	const { items, warnings } = buildPreview(
		[
			row(4, { kind: 'theory', main_code: '1001', main: 'Phạm Hồng Thái' }),
			row(5, {
				kind: 'practice',
				main_code: '1003',
				main: 'Lê Văn C',
				asst_code: '1001; -',
				asst: 'Phạm Hồng Thái; ThS. Trần Thị B',
				time: { from: '2026-11-20', to: '2026-11-21', start: null },
			}),
			row(6, { kind: 'practice', main_code: '1009', main: 'Đỗ Thị D', time: day('2026-11-22') }),
			row(7, { code: 'DTLT_23_02', title: 'Bài hai', kind: 'theory', main: 'Trần Thị B' }),
		],
		LOOKUPS(),
	);
	assert.deepEqual(warnings, []);
	assert.deepEqual(
		items.map((i) => [i.row, i.status, i.sessions, i.changed]),
		[
			[4, 'unchanged', 1, 0],
			[5, 'update', 2, 2],
			[6, 'update', 1, 1],
			[7, 'update', 1, 1],
		],
	);
	assert.deepEqual(items[1].changes[0], {
		session_id: 'BH2',
		lecturer_id: 'GV3',
		co_lecturer_ids: [],
		assistant_ids: ['GV1', 'GV2'],
	});
	assert.deepEqual(items[1].assistants, [
		{ name: 'Phạm Hồng Thái', staff_number: 1001, is_new: false },
		{ name: 'GS.TS. Trần Thị B', staff_number: null, is_new: false },
	]);
	assert.equal(items[2].changes[0].lecturer_id, 'user:U9');
	assert.equal(items[2].mains[0].is_new, true);
	assert.deepEqual(items[3].dates, ['23/11/2026 07:30']);
});

test('nhiều giảng viên chính (dấu ;): người đầu là GV chính đầu, người sau là GV chính thêm', () => {
	const { items, warnings } = buildPreview(
		[
			row(4, {
				kind: 'practice',
				main_code: '1003; -; 1003',
				main: 'Lê Văn C; ThS. Trần Thị B; Lê Văn C',
				// Trợ giảng trùng 1 GV chính ⇒ bỏ khỏi trợ giảng
				asst_code: '1001; 1003',
				asst: 'Phạm Hồng Thái; Lê Văn C',
				time: day('2026-11-21'),
			}),
		],
		LOOKUPS(),
	);
	assert.deepEqual(warnings, []);
	assert.equal(items[0].status, 'update');
	assert.deepEqual(
		items[0].mains.map((p) => p.name),
		['Lê Văn C', 'GS.TS. Trần Thị B'],
	);
	assert.deepEqual(items[0].changes, [
		{ session_id: 'BH3', lecturer_id: 'GV3', co_lecturer_ids: ['GV2'], assistant_ids: ['GV1'] },
	]);

	// Buổi đã đúng đủ GV chính thêm ⇒ không đổi; thiếu / thừa 1 người ⇒ cập nhật
	const l = LOOKUPS();
	Object.assign(l.sessions[2], {
		lecturer_id: 'GV3',
		co_lecturers: [{ id: 'GV2', name: 'GS.TS. Trần Thị B' }],
		assistants: [{ id: 'GV1', name: 'Phạm Hồng Thái' }],
	});
	const same = buildPreview(
		[
			row(4, {
				kind: 'practice',
				main: 'Lê Văn C; Trần Thị B',
				asst: 'Phạm Hồng Thái',
				time: day('2026-11-21'),
			}),
			row(5, {
				kind: 'practice',
				main: 'Lê Văn C',
				asst: 'Phạm Hồng Thái',
				time: day('2026-11-22'),
			}),
		],
		l,
	);
	assert.equal(same.items[0].status, 'unchanged');
	l.sessions[2].co_lecturers = [];
	assert.equal(
		buildPreview(
			[
				row(4, {
					kind: 'practice',
					main: 'Lê Văn C; Trần Thị B',
					asst: 'Phạm Hồng Thái',
					time: day('2026-11-21'),
				}),
			],
			l,
		).items[0].status,
		'update',
	);
});

test('trợ giảng trùng GV chính bị bỏ; buổi đã đúng ⇒ không đổi', () => {
	const l = LOOKUPS();
	l.sessions[1].assistants = [{ id: 'GV2', name: 'GS.TS. Trần Thị B' }];
	const { items } = buildPreview(
		[
			row(4, {
				kind: 'practice',
				main_code: '1001',
				main: 'Phạm Hồng Thái',
				asst_code: '-; 1001',
				asst: 'Trần Thị B; Phạm Hồng Thái',
				time: day('2026-11-20'),
			}),
		],
		l,
	);
	assert.equal(items[0].status, 'unchanged');
	assert.deepEqual(
		items[0].assistants.map((a) => a.name),
		['GS.TS. Trần Thị B'],
	);
});

test('dòng lỗi bị bỏ qua kèm lý do; dòng trống giữ nguyên', () => {
	const { items, warnings } = buildPreview(
		[
			row(4, {}), // chưa phân công
			row(5, {
				kind: 'practice',
				main: 'Phạm Hồng Thái',
				time: { from: '2026-12-01', to: '2026-12-05', start: null },
			}),
			row(6, { main_code: '1001', main: 'Trần Thị B' }),
			row(8, { asst: 'Lê Văn C' }),
			row(9, { main: 'Phạm Hồng Thái', asst_code: '1003; 1009', asst: 'Lê Văn C' }),
			row(10, { kind: '', main: 'Phạm Hồng Thái' }),
			row(11, { code: 'XYZ', title: 'Bài lạ', main: 'Phạm Hồng Thái' }),
			row(12, { kind: 'practice', main: 'Phạm Hồng Thái' }), // mọi buổi TH: BH2, BH3, BH4
			row(13, { kind: 'practice', main: 'Lê Văn C', time: day('2026-11-21') }),
			row(14, { main: 'Phạm Hồng Thái', time: { error: 'thời gian giảng sai.' } }),
		],
		LOOKUPS(),
	);
	assert.deepEqual(
		items.map((i) => [i.row, i.status]),
		[
			[5, 'skipped'],
			[6, 'skipped'],
			[8, 'skipped'],
			[9, 'skipped'],
			[10, 'skipped'],
			[11, 'skipped'],
			[12, 'update'],
			[13, 'skipped'],
			[14, 'skipped'],
		],
	);
	assert.match(warnings[0], /Dòng 5: .*chưa có buổi TH nào trong khoảng 01\/12\/2026–05\/12\/2026/);
	assert.match(warnings[1], /mã nhân viên 1001 là "Phạm Hồng Thái", khác họ tên "Trần Thị B"/);
	assert.match(warnings[2], /thiếu giảng viên chính/);
	assert.match(warnings[3], /Trợ giảng: 2 mã NV nhưng 1 họ tên/);
	assert.match(warnings[4], /chưa ghi LT \/ TH/);
	assert.match(warnings[5], /không thuộc khóa/);
	assert.match(warnings[6], /Dòng 13: buổi TH 21\/11\/2026 07:30 đã thuộc dòng 12/);
	assert.match(warnings[7], /thời gian giảng sai/);
});

test('tự tạo buổi còn thiếu: lập buổi theo khoảng ngày, thứ, thời gian khóa', () => {
	const lookups = {
		...LOOKUPS(),
		course: { id: 'KH1', start_date: '2026-11-20', end_date: '2026-12-31' },
	};
	const rows = [
		// B1 chưa có buổi LT nào 28/11–30/11 (T7, CN, T2)
		row(8, {
			main_code: '1001',
			main: 'Phạm Hồng Thái',
			asst: 'Lê Văn C',
			time: { from: '2026-11-28', to: '2026-11-30', start: null },
		}),
		// Có buổi TH trong khoảng ⇒ chỉ gán, không tạo
		row(9, { kind: 'practice', main: 'Lê Văn C', time: day('2026-11-21') }),
		// Không ghi thời gian ⇒ không biết tạo ngày nào
		row(10, { code: 'DTLT_23_02', title: 'Bài hai', kind: 'practice', main: 'Lê Văn C' }),
		// Lố khỏi thời gian khóa ⇒ chỉ tạo tới 31/12
		row(11, {
			code: 'DTLT_23_02',
			title: 'Bài hai',
			kind: 'practice',
			main: 'Lê Văn C',
			time: { from: '2026-12-30', to: '2027-01-02', start: '07:30' },
		}),
		// Trùng ngày dòng 8 vừa lập ⇒ bỏ qua
		row(12, { main: 'Lê Văn C', time: day('2026-11-30') }),
		// Ngoài thời gian khóa / dài quá 31 ngày
		row(13, { kind: 'practice', main: 'Lê Văn C', time: day('2027-03-01') }),
		row(14, {
			code: 'DTLT_23_02',
			title: 'Bài hai',
			kind: 'practice',
			main: 'Lê Văn C',
			time: { from: '2026-11-01', to: '2026-12-15', start: null },
		}),
	];

	// Tắt ⇒ như cũ: bỏ qua, nhắc bật tùy chọn
	const off = buildPreview(rows.slice(0, 1), lookups);
	assert.equal(off.items[0].status, 'skipped');
	assert.match(off.items[0].note, /bật "Tự tạo buổi còn thiếu"/);

	const { items, warnings } = buildPreview(rows, lookups, { createMissing: true });
	assert.deepEqual(
		items.map((i) => [i.row, i.status, i.sessions ?? null]),
		[
			[8, 'create', 3],
			[9, 'update', 1],
			[10, 'skipped', null],
			[11, 'create', 2],
			[12, 'skipped', null],
			[13, 'skipped', null],
			[14, 'skipped', null],
		],
	);
	assert.deepEqual(items[0].dates, ['28/11/2026', '29/11/2026', '30/11/2026']);
	assert.deepEqual(items[0].create, {
		subject_id: 'B1',
		session_kind: 'theory',
		start_date: '2026-11-28',
		end_date: '2026-11-30',
		weekdays: [0, 1, 2, 3, 4, 5, 6],
		dates: ['2026-11-28', '2026-11-29', '2026-11-30'],
		start_time: null,
		lecturer_id: 'GV1',
		co_lecturer_ids: [],
		assistant_ids: ['GV3'],
	});
	assert.deepEqual(items[3].dates, ['30/12/2026 07:30', '31/12/2026 07:30']);
	assert.equal(items[3].create.end_date, '2026-12-31');
	assert.match(warnings[0], /Dòng 10: .*ghi Thời gian giảng để tự tạo buổi/);
	assert.match(warnings[1], /Dòng 12: buổi LT ngày 30\/11\/2026 đã do dòng 8 tạo/);
	assert.match(warnings[2], /Dòng 13: .*nằm ngoài thời gian khóa/);
	assert.match(warnings[3], /Dòng 14: .*dài quá 31 ngày/);

	// Bỏ CN ⇒ dòng 8 chỉ còn T7 28/11 và T2 30/11
	const noSunday = buildPreview(rows.slice(0, 1), lookups, {
		createMissing: true,
		weekdays: [1, 2, 3, 4, 5, 6],
	});
	assert.deepEqual(noSunday.items[0].dates, ['28/11/2026', '30/11/2026']);
	const onlyWed = buildPreview(rows.slice(0, 1), lookups, { createMissing: true, weekdays: [3] });
	assert.match(
		onlyWed.items[0].note,
		/không thuộc các thứ đã chọn|không ngày nào .* thuộc các thứ đã chọn/,
	);
});

test('ghi: dòng tự tạo buổi gọi createSessionsBulk (chỉ trùng khi cùng bài + loại)', async () => {
	const classSessionService = require('../../src/modules/training/courses/classSessionService');
	const lecturerAssignmentService = require('../../src/modules/training/courses/lecturerAssignmentService');
	const { commit } = require('../../src/modules/training/courses/sessionLecturerImportService');
	const orig = {
		bulk: classSessionService.createSessionsBulk,
		set: classSessionService.setSessionsLecturers,
		sync: lecturerAssignmentService.syncLessonsFromSessions,
	};
	const calls = [];
	let synced = [];
	classSessionService.createSessionsBulk = async (courseId, data, actorId, opts) => {
		calls.push({ courseId, data, actorId, opts });
		return { created: 2, ids: ['N1', 'N2'], skipped: 1, warnings: [] };
	};
	lecturerAssignmentService.syncLessonsFromSessions = async (_c, ids) => {
		synced = ids;
		return { failed: [] };
	};
	try {
		const create = { subject_id: 'B1', session_kind: 'theory', start_date: '2026-11-28' };
		const out = await commit(
			'KH1',
			[{ row: 8, lesson_id: 'B1', status: 'create', sessions: 3, create }],
			'U1',
		);
		assert.deepEqual(calls, [
			{ courseId: 'KH1', data: create, actorId: 'U1', opts: { sameLesson: true } },
		]);
		assert.equal(out.created, 2);
		assert.equal(out.updated, 0);
		assert.match(out.warnings[0], /Dòng 8: 1 ngày đã có buổi cùng bài, cùng loại/);
		assert.deepEqual(synced, ['B1']);

		// Dòng tạo bổ sung ngày trống kèm buổi sẵn có cần đổi GV ⇒ tạo rồi đổi GV các buổi đó
		classSessionService.setSessionsLecturers = async (_c, ids, team) => {
			calls.push({ ids, team });
			return { lessonIds: ['B1'], warnings: [] };
		};
		calls.length = 0;
		const team = { lecturer_id: 'GV3', co_lecturer_ids: [], assistant_ids: [] };
		const mixed = await commit(
			'KH1',
			[
				{
					row: 9,
					lesson_id: 'B1',
					status: 'create',
					create,
					changes: ['BH2', 'BH3'].map((session_id) => ({ session_id, ...team })),
				},
			],
			'U1',
		);
		assert.deepEqual(calls.slice(1), [{ ids: ['BH2', 'BH3'], team }]);
		assert.deepEqual([mixed.created, mixed.updated], [2, 2]);
	} finally {
		classSessionService.createSessionsBulk = orig.bulk;
		classSessionService.setSessionsLecturers = orig.set;
		lecturerAssignmentService.syncLessonsFromSessions = orig.sync;
	}
});

test('chainDays: ô 1 ngày kéo tới trước ngày của phần kế tiếp, phần cuối tới hết khóa', () => {
	const rows = [
		row(8, { time: day('2026-11-28') }), // LT bài 1
		row(9, { kind: 'practice', time: day('2026-12-01') }), // TH bài 1
		// 2 phần cùng ngày bắt đầu ⇒ cùng kéo tới trước mốc kế tiếp
		row(10, { code: 'DTLT_23_02', title: 'Bài hai', time: day('2026-12-05') }),
		row(11, { code: 'DTLT_23_02', title: 'Bài hai', time: day('2026-12-05') }),
		// Đã ghi khoảng / kèm giờ ⇒ giữ nguyên, nhưng vẫn là mốc
		row(12, { time: { from: '2026-12-08', to: '2026-12-09', start: null } }),
		row(13, { time: day('2026-12-12', '07:30') }),
		row(14, { kind: 'practice', time: {} }), // không ghi ngày
		row(15, { kind: 'practice', time: day('2026-12-20') }), // phần cuối
	];
	const range = (rs) => rs.map((r) => [r.r, r.time.from ?? null, r.time.to ?? null]);
	assert.deepEqual(range(chainDays(rows, '2026-12-27')), [
		[8, '2026-11-28', '2026-11-30'],
		[9, '2026-12-01', '2026-12-04'],
		[10, '2026-12-05', '2026-12-07'],
		[11, '2026-12-05', '2026-12-07'],
		[12, '2026-12-08', '2026-12-09'],
		[13, '2026-12-12', '2026-12-12'],
		[14, null, null],
		[15, '2026-12-20', '2026-12-27'],
	]);
	// Khóa chưa có ngày kết thúc ⇒ phần cuối giữ 1 ngày
	assert.deepEqual(range(chainDays(rows.slice(-1), ''))[0], [15, '2026-12-20', '2026-12-20']);

	// Qua buildPreview (opts.chain) + tự tạo buổi: phần LT bài 1 thành 3 buổi 28–30/11
	const lookups = {
		...LOOKUPS(),
		course: { id: 'KH1', start_date: '2026-11-20', end_date: '2026-12-27' },
	};
	const { items } = buildPreview(
		[
			row(8, { main: 'Lê Văn C', time: day('2026-11-28') }),
			row(9, { kind: 'practice', main: 'Lê Văn C', time: day('2026-12-01') }),
		],
		lookups,
		{ createMissing: true, chain: true },
	);
	assert.deepEqual(
		items.map((i) => [i.row, i.from, i.to, i.status, i.sessions]),
		[
			[8, '2026-11-28', '2026-11-30', 'create', 3],
			[9, '2026-12-01', '2026-12-27', 'create', 27],
		],
	);
});

test('tự tạo buổi: phần đã có buổi nhưng còn ngày trống ⇒ tạo thêm ngày trống + đổi GV buổi sẵn có', () => {
	const th = (r, to) =>
		row(r, { kind: 'practice', main: 'Lê Văn C', time: { from: '2026-11-20', to, start: null } });
	const run = (rows, opts) => buildPreview(rows, LOOKUPS(), { createMissing: true, ...opts }).items;

	// TH bài 1 đã có buổi 20, 21, 22/11 (BH2–BH4) ⇒ chỉ tạo 23/11, 3 buổi sẵn có đổi sang GV3
	const [gap] = run([th(8, '2026-11-23')]);
	assert.equal(gap.status, 'create');
	assert.deepEqual([gap.sessions, gap.existing, gap.changed], [1, 3, 3]);
	assert.deepEqual(gap.dates, ['23/11/2026']);
	assert.deepEqual(gap.create.dates, ['2026-11-23']);
	assert.deepEqual(
		gap.changes.map((c) => [c.session_id, c.lecturer_id]),
		[
			['BH2', 'GV3'],
			['BH3', 'GV3'],
			['BH4', 'GV3'],
		],
	);
	// Ngày trống không thuộc các thứ đã chọn (23/11/2026 là T2) ⇒ chỉ cập nhật
	assert.equal(run([th(8, '2026-11-23')], { weekdays: [0, 2, 3, 4, 5, 6] })[0].status, 'update');
	// Kín khoảng ngày ⇒ chỉ cập nhật như cũ; tắt tự tạo ⇒ không tạo ngày trống
	assert.equal(run([th(8, '2026-11-22')])[0].status, 'update');
	assert.equal(run([th(8, '2026-11-23')], { createMissing: false })[0].status, 'update');
});

test('kèm giờ bắt đầu: tách 2 buổi cùng ngày cho 2 người', () => {
	const l = LOOKUPS();
	l.sessions.push(S('BH6', 'B1', '2026-11-21', '13:30', 'practice', 'GV1', 'Phạm Hồng Thái'));
	const { items, warnings } = buildPreview(
		[
			row(4, { kind: 'practice', main: 'Phạm Hồng Thái', time: day('2026-11-21', '07:30') }),
			row(5, { kind: 'practice', main: 'Lê Văn C', time: day('2026-11-21', '13:30') }),
		],
		l,
	);
	assert.deepEqual(warnings, []);
	assert.deepEqual(
		items.map((i) => [i.status, i.dates]),
		[
			['unchanged', ['21/11/2026 07:30']],
			['update', ['21/11/2026 13:30']],
		],
	);
});

test('file mẫu: gom buổi liền nhau cùng người; ngày trùng thì tách từng buổi kèm giờ', () => {
	const a = S('X1', 'B1', '2026-11-20', '07:30', 'practice', 'GV1', 'A');
	const b = S('X2', 'B1', '2026-11-21', '07:30', 'practice', 'GV1', 'A');
	const c = S('X3', 'B1', '2026-11-21', '13:30', 'practice', 'GV3', 'C');
	const d = S('X4', 'B1', '2026-11-24', '07:30', 'practice', 'GV3', 'C');
	assert.deepEqual(
		runsOf([a, b]).map((r) => [r.items.map((s) => s.id), r.withTime]),
		[[['X1', 'X2'], false]],
	);
	// Đợt A (20–21) và đợt C (21–24) cùng có ngày 21 ⇒ tách từng buổi kèm giờ
	assert.deepEqual(
		runsOf([a, b, c, d]).map((r) => [r.items.map((s) => s.id), r.withTime]),
		[
			[['X1'], true],
			[['X2'], true],
			[['X3'], true],
			[['X4'], true],
		],
	);
	assert.deepEqual(kindsOf({ theory_hours: 4, practice_hours: 0 }, []), ['theory']);
	assert.deepEqual(kindsOf({ theory_hours: 0, practice_hours: 0 }, []), ['theory', 'practice']);
});

test('file mẫu đọc lại được: khối bài gộp ô, nhiều dòng TH, mã NV trợ giảng', async () => {
	const wb = buildTeachingPlanTemplate({
		title: 'Lớp: Kỹ thuật khai thông mạch não',
		period: 'Thời gian đào tạo: từ ngày 27/11/2026 đến ngày 27/02/2027',
		lessons: [
			{
				code: 'DTLT_23_01',
				title: 'Bài một',
				objectives: `1. Trình bày được chỉ định\n2. ${'Thực hiện được kỹ thuật '.repeat(12)}`,
				rows: [
					{
						kind: 'theory',
						hours: 4,
						main_code: '1001',
						main: 'Phạm Hồng Thái',
						time: 'Ngày 20/11/2026',
					},
					{
						kind: 'practice',
						hours: 12,
						main_code: '1003',
						main: 'Lê Văn C',
						asst_codes: '1001; -',
						assts: 'Phạm Hồng Thái; Trần Thị B',
						time: 'Từ ngày 20/11/2026 đến ngày 21/11/2026',
					},
					{ kind: 'practice', hours: 4, main: 'Lê Văn C', time: 'Ngày 22/11/2026 (07:30)' },
				],
			},
			{ code: 'DTLT_23_02', title: 'Bài hai', rows: [{ kind: 'theory', hours: 8 }] },
		],
		cme: { factor: 1.5 },
	});
	const ws = wb.worksheets[0];
	assert.equal(ws.getCell('C6').value, 'Nội dung bài giảng');
	assert.equal(ws.getCell('H6').value, 'Giảng viên');
	assert.ok(ws.getCell('C8').isMerged);
	assert.equal(ws.getCell('D6').value, 'Mục tiêu bài học');
	assert.match(String(ws.getCell('D7').value), /^1\. Trình bày được chỉ định\n2\. /);
	assert.ok(ws.getCell('D8').isMerged);
	// Mục tiêu dài trong ô gộp: 3 dòng của khối được giãn đều
	assert.ok(ws.getRow(7).height > 15 && ws.getRow(9).height > 15);
	// Đầu trang dòng 1–5, header dòng 6, bảng 7–10. Khối tổng: dòng 11 trống (cuối vùng tham chiếu),
	// 12 tiêu đề, 13 tiêu đề cột, từ 14 mỗi người 1 dòng
	assert.match(
		String(ws.getCell('A12').value),
		/^Tổng số tiết theo giảng viên — chỉ tính giảng viên chính \(trợ giảng không tính tiết\), dòng nhiều giảng viên thì chia đều số tiết cho từng người — tự tính theo bảng trên/,
	);
	assert.equal(ws.getCell('G13').value, 'Giờ tín chỉ CME dự kiến');
	const block = (r) => ['B', 'E', 'G'].map((c) => ws.getCell(`${c}${r}`).value.result ?? '');
	// Chỉ cột Giảng viên (chính) tính tiết; trợ giảng (Thái ở dòng 8, B) không tính:
	// Thái 4 (LT), Lê 12 + 4 (TH) = 16; CME = tiết × 1,5. B chỉ là trợ giảng ⇒ không có dòng
	assert.deepEqual(block(14), ['Phạm Hồng Thái', 4, 6]);
	assert.deepEqual(block(15), ['Lê Văn C', 16, 24]);
	assert.deepEqual(block(16), ['', '', '']);
	// Công thức tham chiếu bảng tới dòng trống 11 — chèn dòng trong bảng thì Excel tự nới vùng
	assert.ok(
		ws.getCell('E14').value.formula.includes("SUMIF('TinhTiet'!$A:$A,$B14,'TinhTiet'!$C:$C)"),
	);
	assert.ok(ws.getCell('G14').value.formula.includes('*1.5,2)'));
	const helper = wb.getWorksheet('TinhTiet');
	assert.equal(helper.state, 'hidden');
	assert.equal(helper.getCell('A2').value.result, 'Phạm Hồng Thái');
	assert.equal(helper.getCell('B2').value.result, 1);
	assert.ok(
		helper.getCell('A2').value.formula.includes("INDEX('Kế hoạch giảng dạy'!$H$7:$H$11,1)"),
	);
	assert.ok(
		helper.getCell('C2').value.formula.includes("INDEX('Kế hoạch giảng dạy'!$F$7:$F$11,1)"),
	);
	assert.equal(wb.calcProperties.fullCalcOnLoad, true);
	// Nhập lại: dừng ở khối tổng, không đọc các dòng tổng thành bài học
	const rows = await parseWorkbook(Buffer.from(await wb.xlsx.writeBuffer()));
	assert.equal(rows.length, 4);
	assert.deepEqual(
		rows.map((r) => [r.r, r.code, r.kind, r.main_code, r.main, r.asst_code, r.asst]),
		[
			[7, 'DTLT_23_01', 'theory', '1001', 'Phạm Hồng Thái', '', ''],
			[8, 'DTLT_23_01', 'practice', '1003', 'Lê Văn C', '1001; -', 'Phạm Hồng Thái; Trần Thị B'],
			[9, 'DTLT_23_01', 'practice', '', 'Lê Văn C', '', ''],
			[10, 'DTLT_23_02', 'theory', '', '', '', ''],
		],
	);
	assert.deepEqual(rows[1].time, { from: '2026-11-20', to: '2026-11-21', start: null });
	assert.deepEqual(rows[2].time, { from: '2026-11-22', to: '2026-11-22', start: '07:30' });
	const { items } = buildPreview(rows, LOOKUPS());
	assert.deepEqual(
		items.map((i) => [i.row, i.status]),
		[
			[7, 'unchanged'],
			[8, 'update'],
			[9, 'update'],
		],
	);
});

test('khối tổng tách từng giảng viên của ô nhiều người, tính theo coMain', () => {
	const totals = (coMain) => {
		const ws = buildTeachingPlanTemplate({
			title: 'Lớp: A',
			period: '',
			coMain,
			lessons: [
				{
					title: 'Bài',
					rows: [
						{ kind: 'theory', hours: 40, main: 'An' },
						{ kind: 'practice', hours: 30, main: 'An, Bình;Chi ; ' },
					],
				},
			],
		}).worksheets[0];
		return [12, 13, 14, 15].map((r) =>
			['B', 'E'].map((c) => ws.getCell(`${c}${r}`).value.result ?? ''),
		);
	};
	const none = ['', ''];
	assert.deepEqual(totals('split'), [['An', 50], ['Bình', 10], ['Chi', 10], none]);
	assert.deepEqual(totals('full'), [['An', 70], ['Bình', 30], ['Chi', 30], none]);
	assert.deepEqual(totals('first'), [['An', 70], none, none, none]);
});

test('rowHours: số tiết phần chia theo số buổi của từng đợt', () => {
	assert.equal(rowHours(46, 1, 4), 11.5);
	assert.equal(rowHours(10, 1, 3), 3.33);
	assert.equal(rowHours(8, 2, 2), 8);
	assert.equal(rowHours(null, 1, 2), null);
});

test('khóa không tự cộng CME: khối tổng không có cột giờ tín chỉ', () => {
	const wb = buildTeachingPlanTemplate({
		title: 'Lớp: A',
		period: '',
		lessons: [{ code: 'X1', title: 'Bài', rows: [{ kind: 'theory', hours: 4, main: 'An' }] }],
	});
	const ws = wb.worksheets[0];
	assert.match(String(ws.getCell('A9').value), /không thuộc loại tự cộng CME/);
	assert.equal(ws.getCell('G10').value, null);
	assert.equal(ws.getCell('E11').value.result, 4);
	assert.equal(ws.getCell('G11').value, null);
});

test('tự tạo buổi còn thiếu: bỏ ngày nghỉ lễ (có cảnh báo); cả khoảng là ngày lễ ⇒ bỏ dòng', () => {
	const { holidayCalendar } = require('../../src/utils/classDates');
	const lookups = {
		...LOOKUPS(),
		course: { id: 'KH1', start_date: '2026-11-20', end_date: '2026-12-31' },
		holidays: holidayCalendar({ text: '29/11/2026, 30/11/2026', auto: false }),
	};
	const rows = [
		row(8, {
			main_code: '1001',
			main: 'Phạm Hồng Thái',
			time: { from: '2026-11-28', to: '2026-11-30', start: null },
		}),
		row(9, {
			code: 'DTLT_23_02',
			title: 'Bài hai',
			kind: 'practice',
			main: 'Lê Văn C',
			time: { from: '2026-11-29', to: '2026-11-30', start: null },
		}),
	];
	const { items, warnings } = buildPreview(rows, lookups, { createMissing: true });
	assert.equal(items[0].status, 'create');
	assert.deepEqual(items[0].dates, ['28/11/2026']);
	assert.deepEqual(items[0].create.dates, ['2026-11-28']);
	assert.match(warnings[0], /Dòng 8: bỏ ngày nghỉ lễ 29\/11\/2026, 30\/11\/2026/);
	assert.equal(items[1].status, 'skipped');
	assert.match(items[1].note, /các ngày 29\/11\/2026, 30\/11\/2026 là ngày nghỉ lễ/);
});
