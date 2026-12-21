const test = require('node:test');
const assert = require('node:assert');
const s = require('../../src/utils/attendanceShift');

// Giờ VN (UTC+7) → Date. 2026-10-12 là Thứ 2.
const vn = (iso) => new Date(`${iso}+07:00`);
const shift = (id, start_time, end_time, extra = {}) => ({
	id,
	name: `Ca ${id}`,
	code: `C${id}`,
	start_time,
	end_time,
	checkin_before_min: 30,
	checkout_after_min: 120,
	grace_min: 5,
	...extra,
});
const sang = shift(1, '07:00', '13:00');
const chieu = shift(2, '13:00', '19:00');
const dem = shift(3, '19:00', '07:00');
const truc24 = shift(4, '07:00', '07:00');
const shiftsById = new Map([sang, chieu, dem, truc24].map((x) => [x.id, x]));
const hanhChinh = { days: { 1: [1, 2], 2: [1, 2], 3: [1, 2], 4: [1, 2], 5: [1, 2], 6: [], 7: [] } };
// Học viên đang học khóa KH1 mọi ngày, với mẫu ca tuần `pattern`
const inCourse = (pattern) => () => ({ course_id: 'KH1', course_name: 'Khóa 1', pattern });

test('durationMin & instanceOf: ca thường, qua đêm, 24 giờ', () => {
	assert.strictEqual(s.durationMin(sang), 360);
	assert.strictEqual(s.durationMin(dem), 720);
	assert.strictEqual(s.durationMin(truc24), 1440);
	const i = s.instanceOf(dem, '2026-10-12');
	assert.strictEqual(i.start_at.toISOString(), vn('2026-10-12T19:00:00').toISOString());
	assert.strictEqual(i.end_at.toISOString(), vn('2026-10-13T07:00:00').toISOString());
	assert.strictEqual(i.open_at.toISOString(), vn('2026-10-12T18:30:00').toISOString());
	assert.strictEqual(i.close_at.toISOString(), vn('2026-10-13T09:00:00').toISOString());
});

test('weekdayOf / dateKeyVN / addDays', () => {
	assert.strictEqual(s.weekdayOf('2026-10-12'), 1);
	assert.strictEqual(s.weekdayOf('2026-10-18'), 7);
	assert.strictEqual(s.dateKeyVN(new Date('2026-10-11T17:30:00Z')), '2026-10-12'); // 00:30 VN
	assert.strictEqual(s.addDays('2026-10-31', 1), '2026-11-01');
});

test('shiftIdsForDay: phân ca ngày ghi đè mẫu tuần; dòng NULL = nghỉ', () => {
	assert.deepStrictEqual(s.shiftIdsForDay(hanhChinh, [], '2026-10-12'), {
		source: 'pattern',
		shiftIds: [1, 2],
	});
	assert.deepStrictEqual(
		s.shiftIdsForDay(hanhChinh, [{ work_date: '2026-10-12', shift_id: null }], '2026-10-12'),
		{
			source: 'roster',
			shiftIds: [],
		},
	);
	assert.deepStrictEqual(
		s.shiftIdsForDay(null, [{ work_date: '2026-10-17', shift_id: 3 }], '2026-10-17'),
		{
			source: 'roster',
			shiftIds: [3],
		},
	);
	assert.strictEqual(s.shiftIdsForDay(null, [], '2026-10-12'), null);
});

test('checkOptions: chấm vào trong khoảng cho phép, chấm ra khi đã có bản ghi', () => {
	const base = { courseOn: inCourse(hanhChinh), assignments: [], shiftsById, records: [] };
	assert.deepStrictEqual(s.checkOptions({ ...base, now: vn('2026-10-12T06:00:00') }), []); // quá sớm
	const o1 = s.checkOptions({ ...base, now: vn('2026-10-12T06:45:00') });
	assert.deepStrictEqual(
		o1.map((o) => [o.shift_id, o.action]),
		[[1, 'check_in']],
	);
	// 12:45: ca sáng đã vào → chấm ra; ca chiều mở từ 12:30 → chấm vào. 2 lựa chọn.
	const records = [{ work_date: '2026-10-12', shift_id: 1 }];
	const o2 = s.checkOptions({ ...base, records, now: vn('2026-10-12T12:45:00') });
	assert.deepStrictEqual(
		o2.map((o) => [o.shift_id, o.action]),
		[
			[1, 'check_out'],
			[2, 'check_in'],
		],
	);
	// Thứ 7 mẫu không có ca → không chấm được
	assert.deepStrictEqual(s.checkOptions({ ...base, now: vn('2026-10-17T09:00:00') }), []);
	// Hết ca mà chưa vào → không chấm vào nữa
	assert.deepStrictEqual(
		s.checkOptions({ ...base, now: vn('2026-10-12T19:30:00') }).map((o) => o.shift_id),
		[],
	);
});

test('checkOptions: ca đêm chấm ra sáng hôm sau thuộc ngày bắt đầu ca', () => {
	const assignments = [{ work_date: '2026-10-17', shift_id: 3 }];
	const base = { courseOn: inCourse(hanhChinh), assignments, shiftsById };
	const vao = s.checkOptions({ ...base, records: [], now: vn('2026-10-17T18:50:00') });
	assert.deepStrictEqual(
		vao.map((o) => [o.work_date, o.shift_id, o.action]),
		[['2026-10-17', 3, 'check_in']],
	);
	// Chủ nhật 07:20: mẫu tuần CN không có ca, nhưng ca đêm thứ 7 vẫn mở để chấm ra
	const ra = s.checkOptions({
		...base,
		records: [{ work_date: '2026-10-17', shift_id: 3 }],
		now: vn('2026-10-18T07:20:00'),
	});
	assert.deepStrictEqual(
		ra.map((o) => [o.work_date, o.shift_id, o.action]),
		[['2026-10-17', 3, 'check_out']],
	);
});

test('checkOptions: trực 24h & chấm tự do khi không có lịch ca', () => {
	const assignments = [{ work_date: '2026-10-12', shift_id: 4 }];
	const ra = s.checkOptions({
		courseOn: inCourse(null),
		assignments,
		shiftsById,
		records: [{ work_date: '2026-10-12', shift_id: 4 }],
		now: vn('2026-10-13T07:10:00'),
	});
	// 13/10 không có lịch ca → thêm lựa chọn chấm tự do của hôm nay
	assert.deepStrictEqual(
		ra.map((o) => [o.work_date, o.shift_id, o.action]),
		[
			['2026-10-12', 4, 'check_out'],
			['2026-10-13', null, 'check_in'],
		],
	);
	const free = s.checkOptions({
		courseOn: inCourse(null),
		assignments: [],
		shiftsById,
		records: [],
		now: vn('2026-10-12T23:00:00'),
	});
	assert.deepStrictEqual(
		free.map((o) => [o.shift_id, o.action]),
		[[null, 'check_in']],
	);
});

test('checkOptions: ngoài thời gian khóa học thì không chấm được; lựa chọn mang khóa học', () => {
	// Khóa kết thúc 12/10: ca đêm 12/10 vẫn chấm ra sáng 13/10, nhưng 13/10 không chấm tự do
	const courseOn = (d) =>
		d <= '2026-10-12' ? { course_id: 'KH1', course_name: 'Khóa 1', pattern: null } : null;
	const opts = s.checkOptions({
		courseOn,
		assignments: [{ work_date: '2026-10-12', shift_id: 3 }],
		shiftsById,
		records: [{ work_date: '2026-10-12', shift_id: 3 }],
		now: vn('2026-10-13T07:10:00'),
	});
	assert.deepStrictEqual(
		opts.map((o) => [o.work_date, o.shift_id, o.course_id, o.action]),
		[['2026-10-12', 3, 'KH1', 'check_out']],
	);
	assert.deepStrictEqual(
		s.checkOptions({
			courseOn: () => null,
			assignments: [],
			shiftsById,
			records: [],
			now: vn('2026-10-12T09:00:00'),
		}),
		[],
	);
});

test('periodOn: lượt học phủ ngày, ưu tiên khóa bắt đầu muộn nhất', () => {
	const periods = [
		{ course_id: 'A', start_date: '2026-10-01', end_date: '2026-10-31' },
		{ course_id: 'B', start_date: '2026-10-15', end_date: null },
		{ course_id: 'R', start_date: null, end_date: '2026-10-05' },
	];
	assert.strictEqual(s.periodOn(periods, '2026-09-30').course_id, 'R');
	assert.strictEqual(s.periodOn(periods, '2026-10-03').course_id, 'A');
	assert.strictEqual(s.periodOn(periods, '2026-10-20').course_id, 'B');
	assert.strictEqual(s.periodOn(periods, '2027-01-01').course_id, 'B');
	assert.strictEqual(s.periodOn(periods.slice(0, 1), '2026-11-01'), null);
});

test('lateMin / earlyMin có du di', () => {
	const i = s.instanceOf(sang, '2026-10-12');
	assert.strictEqual(s.lateMin(i, vn('2026-10-12T07:05:00')), 0);
	assert.strictEqual(s.lateMin(i, vn('2026-10-12T07:12:30')), 12);
	assert.strictEqual(s.lateMin(i, vn('2026-10-12T06:40:00')), 0);
	assert.strictEqual(s.earlyMin(i, vn('2026-10-12T12:56:00')), 0);
	assert.strictEqual(s.earlyMin(i, vn('2026-10-12T12:30:00')), 30);
	assert.strictEqual(s.earlyMin(i, vn('2026-10-12T14:00:00')), 0);
});

test('validateShift & normalizePatternDays', () => {
	assert.strictEqual(s.validateShift(sang), null);
	assert.match(s.validateShift({ ...sang, name: ' ' }), /tên ca/);
	assert.match(s.validateShift({ ...sang, code: '' }), /Ký hiệu/);
	assert.match(s.validateShift({ ...sang, start_time: '7:00' }), /HH:mm/);
	assert.match(s.validateShift({ ...sang, checkin_before_min: -1 }), /Điểm danh vào sớm/);
	assert.deepStrictEqual(s.normalizePatternDays({ 1: [2, 2, '3'], 7: 'x' }), {
		1: [2, 3],
		2: [],
		3: [],
		4: [],
		5: [],
		6: [],
		7: [],
	});
});

// ─── Lượt chấm từ máy chấm công ───────────────────────────────────────────────
const sang2 = shift(5, '07:00', '11:30');
const chieu2 = shift(6, '13:00', '17:00');
const byId2 = new Map([sang2, chieu2, dem].map((x) => [x.id, x]));
const haiCa = { days: { 1: [5, 6], 2: [5, 6], 3: [5, 6], 4: [5, 6], 5: [5, 6], 6: [], 7: [] } };
const assign = (times, extra = {}) =>
	s
		.assignPunches({
			punches: times.map((t) => ({ at: vn(t), device_id: 7 })),
			courseOn: inCourse(haiCa),
			assignments: [],
			shiftsById: byId2,
			...extra,
		})
		.map((g) => ({
			key: `${g.work_date}|${g.shift_id}`,
			times: g.punches.map((p) => p.at.toISOString().slice(11, 16)),
		}));

test('assignPunches: ca sáng / ca chiều, lượt giữa trưa vào ca gần hơn', () => {
	assert.deepStrictEqual(
		assign(['2026-10-12T06:55', '2026-10-12T11:32', '2026-10-12T12:45', '2026-10-12T17:03']),
		[
			{ key: '2026-10-12|5', times: ['23:55', '04:32'] },
			{ key: '2026-10-12|6', times: ['05:45', '10:03'] },
		],
	);
	// Ngoài mọi khung (quá sớm) ⇒ bỏ
	assert.deepStrictEqual(assign(['2026-10-12T05:00']), []);
	// Thứ 7 mẫu tuần không có ca nhưng vẫn chấm ⇒ ghi ca khớp giờ chấm (không cần xếp lịch)
	assert.deepStrictEqual(assign(['2026-10-17T07:05', '2026-10-17T11:35']), [
		{ key: '2026-10-17|5', times: ['00:05', '04:35'] },
	]);
});

test('assignPunches: ca trực không xếp lịch — chấm đầu ca, cuối ca là ra 1 dòng ca trực', () => {
	const hc = shift(7, '08:00', '15:00', { checkin_before_min: 120, grace_min: 0 });
	const trucDem = shift(8, '16:30', '07:00', { checkin_before_min: 60 });
	const truc24h = shift(9, '07:00', '07:00', { checkin_before_min: 60 });
	const byId = new Map([hc, trucDem, truc24h].map((x) => [x.id, x]));
	const chiHc = { days: { 1: [7], 2: [7], 3: [7], 4: [7], 5: [7], 6: [], 7: [] } };
	const run = (times) => assign(times, { courseOn: inCourse(chiHc), shiftsById: byId });
	// Hành chính: sáng trước 08:00, chiều sau 15:00
	assert.deepStrictEqual(run(['2026-10-12T07:50', '2026-10-12T15:05']), [
		{ key: '2026-10-12|7', times: ['00:50', '08:05'] },
	]);
	// Làm hành chính rồi trực đêm, ra sáng hôm sau
	assert.deepStrictEqual(
		run(['2026-10-12T07:50', '2026-10-12T15:05', '2026-10-12T16:25', '2026-10-13T07:05']),
		[
			{ key: '2026-10-12|7', times: ['00:50', '08:05'] },
			{ key: '2026-10-12|8', times: ['09:25', '00:05'] },
		],
	);
	// Trực 24h
	assert.deepStrictEqual(run(['2026-10-12T06:55', '2026-10-13T07:02']), [
		{ key: '2026-10-12|9', times: ['23:55', '00:02'] },
	]);
	// Phân ca cũ chỉ HC ngày đó vẫn không chặn ca trực
	const assignments = [{ work_date: '2026-10-12', shift_id: 7 }];
	assert.deepStrictEqual(
		assign(['2026-10-12T16:25', '2026-10-13T07:05'], {
			courseOn: inCourse(chiHc),
			shiftsById: byId,
			assignments,
		}),
		[{ key: '2026-10-12|8', times: ['09:25', '00:05'] }],
	);
});

test('assignPunches: hết ca mà chưa vào thì không nhận; đã có giờ vào (web) thì là giờ ra', () => {
	assert.deepStrictEqual(assign(['2026-10-12T12:00']), []);
	const existing = [{ work_date: '2026-10-12', shift_id: 5, check_in_at: vn('2026-10-12T07:01') }];
	assert.deepStrictEqual(assign(['2026-10-12T12:00'], { existing }), [
		{ key: '2026-10-12|5', times: ['05:00'] },
	]);
	// Lượt về sai thứ tự vẫn đúng: lượt vào đến sau lượt ra trong cùng lô
	assert.deepStrictEqual(assign(['2026-10-12T11:40', '2026-10-12T07:02']), [
		{ key: '2026-10-12|5', times: ['00:02', '04:40'] },
	]);
});

test('assignPunches: ca đêm thuộc ngày bắt đầu ca; không có lịch ca ⇒ 1 dòng tự do', () => {
	const demTuan = { days: { 1: [3], 2: [3], 3: [3], 4: [3], 5: [3], 6: [3], 7: [3] } };
	assert.deepStrictEqual(
		assign(['2026-10-12T18:50', '2026-10-13T07:10'], { courseOn: inCourse(demTuan) }),
		[{ key: '2026-10-12|3', times: ['11:50', '00:10'] }],
	);
	assert.deepStrictEqual(
		assign(['2026-10-17T09:00', '2026-10-17T15:00'], { courseOn: inCourse(null) }),
		[{ key: '2026-10-17|null', times: ['02:00', '08:00'] }],
	);
	// Ngày không học khóa nào ⇒ bỏ
	assert.deepStrictEqual(assign(['2026-10-12T07:00'], { courseOn: () => null }), []);
});

test('mergeCheckTimes: vào sớm nhất, ra muộn nhất, chấm lặp không tính giờ ra', () => {
	const p = (t, device_id = 7) => ({ at: vn(t), device_id });
	const hm = (x) => x && x.at.toISOString().slice(11, 16);
	// Bấm 3 lần trong 1 phút ⇒ chỉ có giờ vào
	let m = s.mergeCheckTimes(null, [
		p('2026-10-12T09:15'),
		p('2026-10-12T09:15:30'),
		p('2026-10-12T09:16'),
	]);
	assert.strictEqual(hm(m.in), '02:15');
	assert.strictEqual(m.out, null);
	assert.strictEqual(m.changed, true);
	m = s.mergeCheckTimes(null, [p('2026-10-12T07:02'), p('2026-10-12T11:31', 8)]);
	assert.deepStrictEqual([hm(m.in), hm(m.out), m.out.device_id], ['00:02', '04:31', 8]);
	// Dòng bấm trên web (có IP) + lượt máy sớm hơn ⇒ giờ vào thành của máy, giờ web thành giờ ra
	const web = {
		check_in_at: vn('2026-10-12T07:20'),
		check_in_ip: '192.168.1.5',
		check_in_distance_m: 12,
		check_out_at: null,
	};
	m = s.mergeCheckTimes(web, [p('2026-10-12T07:01')]);
	assert.deepStrictEqual(
		[hm(m.in), m.in.device_id, hm(m.out), m.out.ip],
		['00:01', 7, '00:20', '192.168.1.5'],
	);
	// Chạy lại với cùng lượt ⇒ không đổi
	const saved = {
		check_in_at: m.in.at,
		check_in_device_id: 7,
		check_out_at: m.out.at,
		check_out_ip: '192.168.1.5',
	};
	assert.strictEqual(s.mergeCheckTimes(saved, [p('2026-10-12T07:01')]).changed, false);
	assert.strictEqual(s.mergeCheckTimes(null, []), null);
});

// ─── Ca trực: mỗi ngày 2 dấu, 1 ca ───────────────────────────────────────────
// Ca học: dấu 1 06:00–08:00, dấu 2 15:00–18:00 (Thứ 2–6). Ca trực: 06:00–08:00, 20:00–00:00.
// 2026-12-07 là Thứ 2.
const hc = shift(7, '08:00', '15:00', {
	checkin_before_min: 120,
	checkout_after_min: 180,
	grace_min: 0,
});
const byIdHc = new Map([[hc.id, hc]]);
const hcWeek = { days: { 1: [7], 2: [7], 3: [7], 4: [7], 5: [7], 6: [], 7: [] } };
// → { study: ['ngày dấu 1,…'], duty: ['ngày dấu 1→dấu 2'], late } giờ VN
const classify = (times, { rule = {}, shifts = byIdHc, courseOn = inCourse(hcWeek) } = {}) => {
	const punches = times.map((t) => ({ at: vn(t) }));
	const groups = s.assignPunches({ punches, courseOn, assignments: [], shiftsById: shifts });
	const hhmm = (d) => new Date(d.at.getTime() + 7 * 3600e3).toISOString().slice(11, 16);
	const r = s.assignDuty({ punches, courseOn, groups, rule: { ...s.DUTY_RULE, ...rule } });
	return {
		study: r.groups.map((g) => `${g.work_date} ${g.punches.map(hhmm).join(',')}`),
		duty: r.duties.map((d) => `${d.work_date} ${d.punches.map(hhmm).join('→')}`),
		late: r.duties.map((d) => d.late_min),
	};
};
const D = '2026-12-07';
const N = '2026-12-08';

test('assignDuty: dấu 2 trong khung ca học là ngày học, trong khung ca trực là ngày trực', () => {
	assert.deepStrictEqual(classify([`${D}T07:00`, `${D}T16:05`]), {
		study: [`${D} 07:00,16:05`],
		duty: [],
		late: [],
	});
	for (const out of ['20:00', '21:30', '23:59'])
		assert.deepStrictEqual(classify([`${D}T07:00`, `${D}T${out}`]), {
			study: [],
			duty: [`${D} 07:00→${out}`],
			late: [null],
		});
	// 00:00 vẫn là dấu 2 của hôm trước; 00:01 thì không
	assert.deepStrictEqual(classify([`${D}T07:00`, `${N}T00:00`]).duty, [`${D} 07:00→00:00`]);
	assert.deepStrictEqual(classify([`${D}T07:00`, `${N}T00:01`]).duty, []);
	// Giữa hai khung (18:00–20:00): không thành ca trực
	assert.deepStrictEqual(classify([`${D}T07:00`, `${D}T19:30`]).duty, []);
});

test('assignDuty: một ngày một ca — lượt chấm giữa dấu 1 và dấu 2 không tính', () => {
	for (const mid of [['16:05'], ['11:30', '13:00'], ['16:05', '16:40']])
		assert.deepStrictEqual(classify([`${D}T07:00`, ...mid.map((t) => `${D}T${t}`), `${D}T21:00`]), {
			study: [],
			duty: [`${D} 07:00→21:00`],
			late: [null],
		});
	// Ngày học bên cạnh không bị ảnh hưởng
	assert.deepStrictEqual(classify([`${D}T07:00`, `${D}T21:00`, `${N}T07:05`, `${N}T16:00`]).study, [
		`${N} 07:05,16:00`,
	]);
});

test('assignDuty: quên dấu 2 rồi sáng hôm sau mới chấm là 2 ngày riêng, không phải trực', () => {
	const r = classify([`${D}T07:00`, `${N}T07:05`, `${N}T16:00`]);
	assert.deepStrictEqual(r.duty, []);
	assert.deepStrictEqual(r.study, [`${D} 07:00`, `${N} 07:05,16:00`]);
});

test('assignDuty: dấu 1 ca trực có khung riêng — quá du di là muộn, trước khung thì không nhận', () => {
	const at = (hhmm, rule) => classify([`${D}T${hhmm}`, `${D}T21:00`], { rule });
	assert.deepStrictEqual(at('08:15').late, [null], 'trong du di 15 phút');
	assert.deepStrictEqual(at('08:16').late, [16]);
	assert.deepStrictEqual(at('08:10', { grace_min: 0 }).late, [10]);
	const evening = { in_from: '16:00', in_to: '17:30' };
	assert.deepStrictEqual(
		classify([`${D}T07:00`, `${D}T17:00`, `${D}T21:00`], { rule: evening }).duty,
		[`${D} 17:00→21:00`],
	);
	const missing = at('07:00', evening);
	assert.deepStrictEqual([missing.duty, missing.late], [[`${D} 21:00`], [null]], 'thiếu dấu 1');
});

test('assignDuty: chấm lặp quanh mốc, ngày nghỉ, ngoài khóa, khóa chưa có mẫu ca', () => {
	assert.deepStrictEqual(classify([`${D}T07:00`, `${D}T19:58`, `${D}T20:01`]).duty, [
		`${D} 07:00→20:01`,
	]);
	// Chủ nhật không có ca học vẫn nhận ca trực
	assert.deepStrictEqual(classify(['2026-12-06T07:00', '2026-12-06T21:00']).duty, [
		'2026-12-06 07:00→21:00',
	]);
	assert.deepStrictEqual(classify([`${D}T07:00`, `${D}T21:00`], { courseOn: () => null }).duty, []);
	// Lượt 00:30 của đêm hôm trước không phải dấu 1 hôm nay
	assert.deepStrictEqual(classify([`${D}T00:30`, `${D}T07:00`, `${D}T21:00`]).duty, [
		`${D} 07:00→21:00`,
	]);
	assert.deepStrictEqual(classify([`${D}T07:00`, `${D}T21:00`], { courseOn: inCourse(null) }), {
		study: [],
		duty: [`${D} 07:00→21:00`],
		late: [null],
	});
});

test('assignDuty: khung dấu 2 chỉnh được; ca cấu hình kéo qua khung trực thì theo ca đó', () => {
	const t = [`${D}T07:00`, `${D}T19:30`];
	assert.deepStrictEqual(classify(t, { rule: { out_from: '19:00' } }).duty, [`${D} 07:00→19:30`]);
	assert.deepStrictEqual(classify(t, { rule: { out_from: '19:00', out_to: '19:20' } }).duty, []);
	assert.deepStrictEqual(
		classify([`${D}T07:00`, `${N}T01:30`], { rule: { out_to: '02:00' } }).duty,
		[`${D} 07:00→01:30`],
	);
	const withNight = new Map([...byIdHc, [dem.id, dem]]);
	assert.deepStrictEqual(
		classify([`${D}T18:55`, `${D}T20:30`, `${N}T07:05`], { shifts: withNight }).duty,
		[],
	);
});

test('staleRows: gỡ ca trực không còn đúng và ca học của ngày hóa ra là ngày trực', () => {
	const row = (id, work_date, over = {}) => ({
		id,
		work_date,
		is_duty: true,
		shift_id: null,
		...over,
	});
	const study = { is_duty: false, shift_id: 7 };
	const existing = [
		row(1, '2026-12-06'), // ngoài khoảng
		row(2, '2026-12-08'),
		row(3, '2026-12-09'), // vẫn là trực
		row(4, '2026-12-10', { check_in_ip: '10.0.0.1' }), // bấm trên web
		row(5, '2026-12-11', study), // ngày học thường
		row(6, '2026-12-12'), // không còn học khóa
		row(7, '2026-12-09', study), // sáng đã ghi ca học, tối mới có dấu 2
		row(8, '2026-12-09', { ...study, check_in_distance_m: 5 }), // bấm trên web
		row(9, '2026-12-20'), // ngoài khoảng
	];
	const got = s.staleRows({
		existing,
		duties: [{ work_date: '2026-12-09' }],
		courseOn: (d) => (d === '2026-12-12' ? null : {}),
		from: '2026-12-07',
		to: '2026-12-14',
	});
	assert.deepStrictEqual(
		got.map((r) => r.id),
		[2, 7],
	);
});

test('exactCheckTimes: theo đúng giờ vừa tính, không nới từ giờ cũ; giờ bấm web thì gộp', () => {
	const p = (t) => ({ at: vn(t) });
	const record = { check_in_at: vn('2026-12-07T07:05'), check_out_at: vn('2026-12-07T23:00') };
	const now = [p('2026-12-07T16:05'), p('2026-12-07T21:00')];
	const t = s.exactCheckTimes(record, now);
	assert.strictEqual(t.in.at.getTime(), vn('2026-12-07T16:05').getTime());
	assert.strictEqual(t.out.at.getTime(), vn('2026-12-07T21:00').getTime());
	assert.strictEqual(t.changed, true);
	const same = { check_in_at: now[0].at, check_out_at: now[1].at };
	assert.strictEqual(s.exactCheckTimes(same, now).changed, false);
	const web = s.exactCheckTimes({ ...record, check_in_ip: '10.0.0.1' }, now);
	assert.strictEqual(web.in.at.getTime(), vn('2026-12-07T07:05').getTime());
});

// ─── Gán / gỡ mẫu ca sau khi đã ghi điểm danh ────────────────────────────────
const freeRow = (over = {}) => ({
	id: 1,
	work_date: '2026-10-12',
	shift_id: null,
	is_duty: false,
	check_in_at: vn('2026-10-12T06:55:00'),
	check_out_at: vn('2026-10-12T12:58:00'),
	...over,
});
const punchesOf = (...times) => times.map((t) => ({ at: vn(t), device_id: 1 }));
// Gán ca rồi hỏi dòng tự do nào thừa, như deviceShiftService.syncTrainee
const superseded = (existing, punches, pattern = hanhChinh, range = {}) => {
	const courseOn = inCourse(pattern);
	const groups = s.assignPunches({ punches, courseOn, assignments: [], shiftsById });
	return s
		.supersededFreeRows({
			existing,
			courseOn,
			groups,
			from: '2026-10-12',
			to: '2026-10-12',
			...range,
		})
		.map((r) => r.id);
};
const dayPunches = punchesOf('2026-10-12T06:55:00', '2026-10-12T12:58:00');

test('supersededFreeRows: gán mẫu ca sau ⇒ dòng tự do có lượt chấm đã vào ca là thừa', () => {
	assert.deepStrictEqual(superseded([freeRow()], dayPunches), [1]);
	// Giờ đọc từ DB có thể là chuỗi
	const asText = freeRow({ check_in_at: vn('2026-10-12T06:55:00').toISOString() });
	assert.deepStrictEqual(superseded([asText], dayPunches), [1]);
});

test('supersededFreeRows: giữ dòng tự do khi vẫn chưa có mẫu ca', () => {
	assert.deepStrictEqual(superseded([freeRow()], dayPunches, null), []);
});

test('supersededFreeRows: giữ dòng bấm trên web, dòng ca, ca trực, ngày ngoài khoảng', () => {
	assert.deepStrictEqual(superseded([freeRow({ check_in_ip: '10.0.0.1' })], dayPunches), []);
	assert.deepStrictEqual(superseded([freeRow({ check_out_distance_m: 12 })], dayPunches), []);
	assert.deepStrictEqual(superseded([freeRow({ shift_id: 1 })], dayPunches), []);
	assert.deepStrictEqual(superseded([freeRow({ is_duty: true })], dayPunches), []);
	assert.deepStrictEqual(
		superseded([freeRow()], dayPunches, hanhChinh, { from: '2026-10-13', to: '2026-10-14' }),
		[],
	);
});

test('supersededFreeRows: lượt chấm không vào ca nào thì giữ dòng tự do (dấu vết duy nhất)', () => {
	const punches = punchesOf('2026-10-12T10:00:00');
	const courseOn = inCourse(hanhChinh);
	const only = new Map([[chieu.id, chieu]]);
	const groups = s.assignPunches({ punches, courseOn, assignments: [], shiftsById: only });
	assert.deepStrictEqual(groups, []);
	const row = freeRow({ check_in_at: punches[0].at, check_out_at: null });
	assert.deepStrictEqual(
		s.supersededFreeRows({
			existing: [row],
			courseOn,
			groups,
			from: '2026-10-12',
			to: '2026-10-12',
		}),
		[],
	);
});

test('coveredByShiftRow: gỡ mẫu ca ⇒ không thêm dòng tự do cho ngày đã ghi theo ca', () => {
	const [group] = s.assignPunches({
		punches: dayPunches,
		courseOn: inCourse(null),
		assignments: [],
		shiftsById,
	});
	assert.strictEqual(group.shift_id, null);
	const row = freeRow({ shift_id: 1 });
	assert.strictEqual(s.coveredByShiftRow(group, [row]), true);
	assert.strictEqual(s.coveredByShiftRow(group, []), false);
	assert.strictEqual(s.coveredByShiftRow(group, [freeRow()]), false); // dòng tự do cũ: gộp như thường
	assert.strictEqual(s.coveredByShiftRow(group, [{ ...row, work_date: '2026-10-13' }]), false);
	assert.strictEqual(s.coveredByShiftRow({ ...group, shift_id: 1 }, [row]), false);
	assert.strictEqual(s.coveredByShiftRow({ ...group, is_duty: true }, [row]), false);
});

test('assignDuty: khóa chưa có mẫu ca — dấu 2 sau nửa đêm không mở thêm ngày công hôm sau', () => {
	const opts = { courseOn: inCourse(null), rule: { out_to: '02:00' } };
	assert.deepStrictEqual(classify([`${D}T07:00`, `${N}T00:30`], opts), {
		study: [],
		duty: [`${D} 07:00→00:30`],
		late: [null],
	});
	// Hôm sau vẫn đi học: giờ vào là 07:00, không phải 00:30
	assert.deepStrictEqual(
		classify([`${D}T07:00`, `${N}T00:30`, `${N}T07:00`, `${N}T16:00`], opts).study,
		[`${N} 07:00,16:00`],
	);
	// Khung mặc định: đúng phút 00:00
	assert.deepStrictEqual(
		classify([`${D}T07:00`, `${N}T00:00`], { courseOn: inCourse(null) }).study,
		[],
	);
});

test('supersededFreeRows: khóa chưa có mẫu ca — gỡ dòng thừa chỉ có dấu 2 của ca trực hôm trước', () => {
	const mark2 = { at: vn(`${N}T00:30`) };
	const row = freeRow({ work_date: N, check_in_at: mark2.at, check_out_at: null });
	const run = (extra = []) =>
		s.supersededFreeRows({
			existing: [row],
			courseOn: inCourse(null),
			groups: [{ work_date: D, shift_id: null, is_duty: true, punches: [mark2] }, ...extra],
			from: D,
			to: N,
		}).length;
	assert.strictEqual(run(), 1);
	// Hôm đó còn lượt chấm tự do khác ⇒ vẫn là ngày công thật
	assert.strictEqual(
		run([{ work_date: N, shift_id: null, is_duty: false, punches: [{ at: vn(`${N}T07:00`) }] }]),
		0,
	);
});
