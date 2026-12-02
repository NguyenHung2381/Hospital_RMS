// Thực hành GPHN theo chương trình (practiceOverviewService): đếm hồ sơ theo chương trình,
// năm báo cáo 01/10 → 30/09 và báo cáo năm (thực hành / bắt đầu / hoàn thành / nghỉ trong kỳ).
const test = require('node:test');
const assert = require('node:assert/strict');
const {
	summarize,
	reportPeriod,
	currentReportYear,
	buildReport,
	NO_PROGRAM,
} = require('../../src/modules/training/courses/practiceOverviewService');

const P1 = { id: 'P1', code: 'GPHN_BS_1', name: 'Bác sĩ y khoa', rounds: [{ id: 'L1' }] };
const P2 = { id: 'P2', code: 'GPHN_DTH_1', name: 'Điều dưỡng', rounds: [] };

const row = (o) => ({
	id: o.id,
	status: 'approved',
	progress_status: 'in_progress',
	program_id: 'P1',
	program_code: 'GPHN_BS_1',
	program_name: 'Bác sĩ y khoa',
	stage: 'practicing',
	phase: 'active',
	switch_soon: false,
	rotation_awaiting: 0,
	...o,
});

test('summarize: đếm theo giai đoạn / mốc, chương trình 0 hồ sơ vẫn có, hồ sơ chưa chọn chương trình gom riêng', () => {
	const out = summarize(
		[
			row({ id: 'a', stage: 'pending', status: 'pending', phase: null }),
			row({ id: 'b', stage: 'unscheduled', phase: null }),
			row({ id: 'c', switch_soon: true }),
			row({ id: 'd', phase: 'ending', rotation_awaiting: 1 }),
			row({ id: 'e', phase: 'overdue' }),
			row({ id: 'f', stage: 'completed', phase: 'completed' }),
			row({
				id: 'g',
				program_id: null,
				program_code: null,
				program_name: null,
				stage: 'pending',
				status: 'pending',
			}),
		],
		[P1, P2],
	);
	const p1 = out.find((p) => p.id === 'P1');
	assert.deepEqual(
		{ ...p1.counts },
		{
			total: 6,
			open: 5,
			pending: 1,
			unscheduled: 1,
			practicing: 3,
			completed: 1,
			dropped: 0,
			other: 0,
			switch_soon: 1,
			awaiting: 1,
			ending: 1,
			overdue: 1,
			not_started: 0,
		},
	);
	assert.equal(p1.rounds.length, 1);
	assert.equal(out.find((p) => p.id === 'P2').counts.total, 0);
	const none = out.find((p) => p.id === NO_PROGRAM);
	assert.equal(none.counts.pending, 1);
	assert.equal(none.name, 'Chưa chọn chương trình');
});

test('reportPeriod / currentReportYear: năm báo cáo từ 01/10 năm trước đến 30/09', () => {
	assert.deepEqual(reportPeriod(2026), { from: '2025-10-01', to: '2026-09-30' });
	assert.equal(currentReportYear('2026-09-30'), 2026);
	assert.equal(currentReportYear('2026-10-01'), 2027);
	assert.equal(currentReportYear('2026-12-02'), 2027);
});

test('buildReport: thực hành / bắt đầu / hoàn thành / nghỉ trong kỳ, bỏ hồ sơ chưa duyệt và ngoài kỳ', () => {
	const rep = buildReport(
		[
			// bắt đầu trước kỳ, còn học sang kỳ ⇒ thực hành, không "bắt đầu"
			row({ id: 'a', start_date: '2025-06-16', end_date: '2026-06-16' }),
			// bắt đầu trong kỳ, hoàn thành trong kỳ (theo ngày ghi nhận tiến độ)
			row({
				id: 'b',
				start_date: '2025-11-01',
				end_date: '2026-04-30',
				progress_status: 'completed',
				progress_date: new Date('2026-05-02T00:00:00Z'),
				stage: 'completed',
			}),
			// nghỉ học trong kỳ, thiếu ngày ghi nhận ⇒ theo ngày kết thúc
			row({
				id: 'c',
				program_id: 'P2',
				program_code: 'GPHN_DTH_1',
				start_date: '2026-01-05',
				end_date: '2026-03-04',
				progress_status: 'dropped',
				stage: 'dropped',
			}),
			// ngoài kỳ
			row({ id: 'd', start_date: '2024-01-01', end_date: '2024-12-31' }),
			// chưa duyệt
			row({ id: 'e', status: 'pending', start_date: '2026-01-01', end_date: '2026-12-31' }),
			// bắt đầu sau kỳ
			row({ id: 'f', start_date: '2026-10-05', end_date: '2027-10-04' }),
		],
		[P1, P2],
		reportPeriod(2026),
	);
	assert.deepEqual(rep.total, { practicing: 3, started: 2, completed: 1, dropped: 1 });
	const p1 = rep.programs.find((p) => p.id === 'P1');
	assert.deepEqual([p1.practicing, p1.started, p1.completed, p1.dropped], [2, 1, 1, 0]);
	assert.deepEqual(
		rep.rows.map((r) => r.id),
		['a', 'b', 'c'],
	);
	assert.equal(rep.rows.find((r) => r.id === 'b').completed, true);
});
