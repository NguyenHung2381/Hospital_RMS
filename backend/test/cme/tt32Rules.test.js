// Quy tắc Thông tư 32/2023/TT-BYT dùng ở hồ sơ chương trình, cảnh báo mở lớp, tiêu chuẩn giảng
// viên, nhật ký tham dự trực tuyến và gói hồ sơ khóa — các hàm thuần, không cần CSDL.
require('../../scripts/lib/static-check-env');
const test = require('node:test');
const assert = require('node:assert/strict');

const { _test: dossier } = require('../../src/modules/training/programs/programDossierService');
const { _test: compliance } = require('../../src/modules/training/programs/programCompliance');
const {
	rankOf,
	lecturerRank,
} = require('../../src/modules/training/programs/lecturerQualification');
const { _test: onlineLog } = require('../../src/modules/training/courses/onlineAttendanceLog');
const { _test: courseDossier } = require('../../src/modules/training/courses/courseDossierService');
const { _test: register } = require('../../src/modules/cme/cmeCertificateRegisterService');

const member = (committee, role, full_name, user_id = null) => ({
	committee,
	role,
	full_name,
	user_id,
});
const fullCommittee = () => [
	member('drafting', 'head', 'Trần Soạn', 'U1'),
	member('drafting', 'member', 'Lê Viết'),
	member('appraisal', 'chair', 'Nguyễn Chủ Tịch', 'U2'),
	member('appraisal', 'reviewer', 'Phạm Phản Biện', 'U3'),
	member('appraisal', 'reviewer', 'Hoàng Phản Biện'),
	member('appraisal', 'secretary', 'Vũ Thư Ký'),
	member('appraisal', 'member', 'Đỗ Ủy Viên'),
];

test('Phụ lục III: hội đồng thẩm định đủ 5 người, 1 chủ tịch, 2 phản biện, thư ký, độc lập tổ soạn thảo', () => {
	assert.deepEqual(dossier.committeeIssues(fullCommittee()), { drafting: [], appraisal: [] });

	const empty = dossier.committeeIssues([]);
	assert.equal(empty.drafting.length, 1);
	assert.ok(empty.appraisal.some((m) => /ít nhất 5/.test(m)));

	const noHead = fullCommittee().filter((m) => m.role !== 'head');
	assert.match(dossier.committeeIssues(noHead).drafting[0], /tổ trưởng/);

	const oneReviewer = fullCommittee().filter((m) => m.full_name !== 'Hoàng Phản Biện');
	const r1 = dossier.committeeIssues(oneReviewer).appraisal;
	assert.ok(r1.some((m) => /5 thành viên/.test(m)));
	assert.ok(r1.some((m) => /2 ủy viên phản biện/.test(m)));

	// Cùng người (theo tài khoản, hoặc theo tên không dấu khi không có tài khoản) ở cả hai ban
	const overlapUser = [...fullCommittee(), member('appraisal', 'member', 'Tên khác', 'U1')];
	assert.ok(dossier.committeeIssues(overlapUser).appraisal.some((m) => /độc lập/.test(m)));
	const overlapName = [...fullCommittee(), member('appraisal', 'member', 'LÊ VIẾT')];
	assert.ok(dossier.committeeIssues(overlapName).appraisal.some((m) => /Lê|LÊ/.test(m)));
});

test('Phụ lục III: danh mục kiểm tra — chương trình tự xây dựng đủ hồ sơ thì chỉ còn thiếu "Công khai"', () => {
	const p = {
		needs_summary: 'Khảo sát 2026: 80% điều dưỡng cần cập nhật',
		objectives: 'Cập nhật kỹ năng',
		theory_hours: 8,
		practice_hours: 4,
		lecturer_requirements: 'Thạc sĩ trở lên',
		assessment_method: 'Trắc nghiệm',
		completion_criteria: 'Đạt ≥ 5 điểm, dự ≥ 80%',
		target_audience: 'Điều dưỡng',
		source_type: 'internal',
		appraisal_date: '2026-11-01',
		appraisal_passed: true,
		appraisal_minutes_file_id: 'F1',
		issue_decision_no: '12/QĐ-BV',
		issue_decision_date: '2026-11-05',
		issue_decision_file_id: 'F2',
		published_at: null,
	};
	const items = dossier.checklist(p, fullCommittee(), 2);
	assert.deepEqual(
		items.filter((i) => !i.ok).map((i) => i.key),
		['published'],
	);
	assert.ok(
		!items.some((i) => i.key === 'consent'),
		'chương trình nội bộ không cần văn bản đồng ý',
	);

	// Thẩm định "không đạt" ⇒ thiếu mục biên bản
	const failed = dossier.checklist({ ...p, appraisal_passed: false }, fullCommittee(), 2);
	assert.equal(failed.find((i) => i.key === 'appraisal').ok, false);
	// Không có tài liệu ⇒ thiếu
	assert.equal(
		dossier.checklist(p, fullCommittee(), 0).find((i) => i.key === 'documents').ok,
		false,
	);
});

test('Điều 4 khoản 1 điểm g: chương trình của cơ sở khác cần văn bản đồng ý, không cần hội đồng', () => {
	const items = dossier.checklist(
		{
			source_type: 'external',
			source_org: 'Bệnh viện Bạch Mai',
			consent_doc_no: '99/BM',
			consent_date: '2026-10-01',
		},
		[],
		1,
	);
	const keys = items.map((i) => i.key);
	assert.ok(keys.includes('consent'));
	assert.ok(!keys.includes('drafting') && !keys.includes('appraisal_committee'));
	assert.equal(items.find((i) => i.key === 'consent').ok, false, 'thiếu bản scan văn bản');
	assert.match(items.find((i) => i.key === 'decision').label, /áp dụng/);
});

test('Cảnh báo mở lớp: đủ điều kiện thì không cảnh báo; thiếu từng điều kiện ra đúng mã', () => {
	const ok = {
		program_name: 'CT A',
		dossier_status: 'issued',
		published_at: '2026-11-10',
		notice_sent: true,
		start_date: '2026-12-10',
		plan_published_at: '2026-11-20',
		delivery_mode: 'in_person',
		professional_field_id: 'F1',
	};
	const f = { approvedFields: ['F1', 'F2'] };
	assert.deepEqual(compliance.warningsOf(ok, f), []);

	const codes = (r, ff = f) => compliance.warningsOf(r, ff).map((w) => w.code);
	assert.deepEqual(codes({ ...ok, dossier_status: 'draft' }), ['program_not_issued']);
	assert.deepEqual(codes({ ...ok, published_at: null }), ['program_not_published']);
	// Công tắc Hồ sơ chương trình TT 32 tắt ⇒ bỏ cảnh báo ban hành / công khai, cảnh báo khác giữ
	const off = { ...f, programDossier: false };
	assert.deepEqual(codes({ ...ok, dossier_status: 'draft', published_at: null }, off), []);
	assert.deepEqual(codes({ ...ok, dossier_status: 'draft', notice_sent: false }, off), [
		'notice_not_sent',
	]);
	assert.deepEqual(codes({ ...ok, notice_sent: false }), ['notice_not_sent']);
	assert.deepEqual(codes({ ...ok, plan_published_at: null }), ['plan_not_published']);
	// Công khai cùng ngày khai giảng là muộn (phải trước ngày tổ chức)
	assert.deepEqual(codes({ ...ok, plan_published_at: '2026-12-10' }), ['plan_published_late']);
	assert.deepEqual(codes({ ...ok, delivery_mode: null }), ['delivery_mode_missing']);
	assert.deepEqual(codes({ ...ok, professional_field_id: 'F9' }), ['field_out_of_scope']);
	// Chưa khai phạm vi chuyên môn cơ sở ⇒ không cảnh báo lĩnh vực
	assert.deepEqual(codes({ ...ok, professional_field_id: 'F9' }, { approvedFields: [] }), []);
});

test('Tiêu chuẩn giảng viên: thang trình độ khớp các lựa chọn của giao diện', () => {
	// DEGREE_OPTIONS của frontend (programDossierApi.ts) — mỗi lựa chọn phải nhận ra được
	const expected = {
		'Giáo sư': 5,
		'Phó giáo sư': 4,
		'Tiến sĩ': 3,
		'Bác sĩ chuyên khoa II': 3,
		'Thạc sĩ': 2,
		'Bác sĩ chuyên khoa I': 2,
		'Đại học': 1,
		'Cao đẳng': 0,
	};
	for (const [label, rank] of Object.entries(expected)) assert.equal(rankOf(label), rank, label);
	assert.equal(rankOf('ThS. BS'), 2);
	assert.equal(rankOf('BSCKII'), 3);
	assert.equal(rankOf(''), null);
	assert.equal(lecturerRank('Thạc sĩ', 'PGS'), 4, 'lấy bậc cao nhất của học vị / học hàm');
	assert.equal(lecturerRank(null, null), null);
});

test('Nhật ký trực tuyến: đọc thời lượng nhiều định dạng, gộp theo email', () => {
	const { toMinutes, aggregate } = onlineLog;
	assert.equal(toMinutes('65'), 65);
	assert.equal(toMinutes('65 phút'), 65);
	assert.equal(toMinutes('1 giờ 5 phút'), 65);
	assert.equal(toMinutes('1:05'), 1 + 5 / 60, 'm:ss');
	assert.equal(toMinutes('1:05:30'), 65.5, 'h:mm:ss');
	assert.equal(toMinutes('2h'), 120);
	assert.equal(toMinutes(''), null);
	assert.equal(toMinutes('abc'), null);

	const rows = aggregate([
		{ email: 'A@x.vn', name: 'An', minutes: '30' },
		{ email: 'a@x.vn ', name: '', minutes: '00:20:00' },
		{ email: 'khong-hop-le', name: 'X', minutes: '50' },
		{ email: 'b@x.vn', name: 'Bình', minutes: '' },
	]);
	assert.equal(rows.length, 2);
	assert.deepEqual(
		rows.find((r) => r.email === 'a@x.vn'),
		{ email: 'a@x.vn', name: 'An', minutes: 50 },
	);
	assert.equal(rows.find((r) => r.email === 'b@x.vn').minutes, null);
});

test('Gói hồ sơ khóa: đủ các sheet, điểm danh ghi rõ dòng từ nhật ký trực tuyến', async () => {
	const wb = courseDossier.buildWorkbook(
		{
			course: {
				id: 'C1',
				name: 'Khóa A',
				start_date: '2026-01-02',
				end_date: '2026-01-05',
				delivery_mode: 'blended',
			},
			programs: [
				{
					id: 'P',
					name: 'CT',
					dossier_status: 'issued',
					issue_decision_no: '12/QĐ',
					notice_sent_at: null,
				},
			],
			enrollments: [
				{ id: 'E1', full_name: 'Nguyễn A', gender: 'female' },
				{ id: 'E2', full_name: 'Trần B' },
			],
			sessions: [
				{ id: 'S1', session_date: '2026-01-02' },
				{ id: 'S2', session_date: '2026-01-03' },
			],
			attendance: [
				{ session_id: 'S1', enrollment_id: 'E1', status: 'present', method: 'online' },
				{ session_id: 'S2', enrollment_id: 'E1', status: 'late', method: 'qr' },
				{ session_id: 'S1', enrollment_id: 'E2', status: 'absent', method: 'manual' },
			],
		},
		[{ cert_no: 'CC1', full_name: 'Nguyễn A', content: 'CT', lessons: 12, credits: 12 }],
	);
	assert.deepEqual(
		wb.worksheets.map((w) => w.name),
		['Mục lục', 'Thông tin khóa', 'Học viên', 'Lịch học', 'Điểm danh', 'Giấy chứng nhận'],
	);
	const att = wb.getWorksheet('Điểm danh');
	assert.deepEqual(att.getRow(4).values.slice(1), [1, 'Nguyễn A', 'C (TT)', 'M']);
	assert.deepEqual(att.getRow(5).values.slice(1, 4), [2, 'Trần B', 'V']);
	const info = wb.getWorksheet('Thông tin khóa');
	const text = info.getSheetValues().flat().join(' ');
	assert.match(text, /Trực tiếp kết hợp trực tuyến/);
	assert.match(text, /chưa có thông báo cơ sở đã gửi/);
	const buf = await wb.xlsx.writeBuffer();
	assert.ok(buf.byteLength > 1000);
	const toc = wb.getWorksheet('Mục lục').getSheetValues().flat().join(' ');
	assert.match(toc, /Chưa có file nào được tải lên/);
	assert.match(text, /Đã ban hành/);
});

test('Gói hồ sơ khóa: công tắc Hồ sơ chương trình TT 32 tắt ⇒ không ghi trạng thái ban hành', () => {
	const sheetText = (programDossier, program) =>
		courseDossier
			.buildWorkbook(
				{
					course: { id: 'C1', name: 'Khóa A' },
					programs: [{ id: 'P', name: 'CT', notice_sent_at: null, ...program }],
					enrollments: [],
					sessions: [],
					attendance: [],
					programDossier,
				},
				[],
			)
			.getWorksheet('Thông tin khóa')
			.getSheetValues()
			.flat()
			.join(' ');
	const off = sheetText(false, { dossier_status: 'draft' });
	assert.doesNotMatch(off, /Đang xây dựng|chưa có quyết định ban hành/);
	assert.match(off, /chưa có thông báo cơ sở đã gửi; 0 tiết LT/);
	// Quyết định đã nhập từ trước vẫn ghi
	assert.match(
		sheetText(false, { dossier_status: 'issued', issue_decision_no: '12/QĐ' }),
		/QĐ 12\/QĐ/,
	);
	assert.match(
		sheetText(true, { dossier_status: 'draft' }),
		/Đang xây dựng; chưa có quyết định ban hành/,
	);
});

test('Gói hồ sơ khóa: tên file đính kèm trong ZIP không dấu, giữ đuôi', () => {
	assert.equal(
		courseDossier.zipSafe('Quyết định ban hành số 12.PDF'),
		'Quyet-dinh-ban-hanh-so-12.pdf',
	);
	assert.equal(courseDossier.zipSafe('../../etc/passwd'), 'etc-passwd');
	assert.equal(courseDossier.zipSafe(''), 'file');
});

test('Sổ giấy toàn viện: gộp đủ 3 nguồn, có cả số đã thu hồi của hội nghị và ghi nhận độc lập', () => {
	const s = register.UNION_SQL;
	assert.equal((s.match(/UNION ALL/g) || []).length, 4);
	// Giấy ghi nhận độc lập đã thu hồi lấy từ bảng lưu riêng — xóa / cấp lại dòng CME không mất số
	assert.match(s, /FROM cme_record_cert_revocations h/);
	assert.match(s, /FROM certificates cert/);
	assert.match(s, /FROM seminar_participants p/);
	assert.match(s, /FROM seminar_cme_revocations r/);
	assert.match(s, /FROM cme_records r[\s\S]*WHERE r\.cert_no IS NOT NULL/);
	// Chỉ khóa đào tạo liên tục / chuyển giao (giấy Phụ lục II)
	assert.match(s, /training_type_id IN \('TRNTP-DTLT', 'TRNTP-CTCV'\)/);
});

test('Nhật ký trực tuyến: file CSV có BOM, dấu ;, gộp dòng cùng email', async () => {
	const { parseLog } = require('../../src/modules/training/courses/onlineAttendanceLog');
	const csv =
		'\uFEFFHọ và tên;Email;Thời lượng (phút)\nAn;a@x.vn;45\nAn;A@x.vn;10\nKhông email;;30\n';
	const rows = await parseLog(Buffer.from(csv, 'utf8'), 'zoom.csv');
	assert.deepEqual(rows, [{ email: 'a@x.vn', name: 'An', minutes: 55 }]);
	await assert.rejects(parseLog(Buffer.from('Tên,Phút\nAn,5\n'), 'x.csv'), /cột Email/);
});

test('Nhật ký trực tuyến: Teams UTF-16 nhiều mục, Zoom kèm dòng cuộc họp, tên có dấu phẩy trong ngoặc kép', async () => {
	const { parseLog } = require('../../src/modules/training/courses/onlineAttendanceLog');
	const teams = [
		'1. Summary',
		'Meeting title\tGiao ban',
		'2. Participants',
		'Name\tFirst Join\tLast Leave\tIn-Meeting Duration\tEmail',
		'Bình\t1/2/26\t1/2/26\t1h 10m\tb@x.vn',
		'3. In-Meeting Activities',
		'Name\tJoin Time\tLeave Time\tDuration\tEmail\tRole',
		'Bình\t1/2/26\t1/2/26\t40m 5s\tb@x.vn\tAttendee',
		'Bình\t1/2/26\t1/2/26\t30m\tb@x.vn\tAttendee',
	].join('\r\n');
	const utf16 = Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(teams, 'utf16le')]);
	assert.deepEqual(await parseLog(utf16, 'teams.csv'), [
		{ email: 'b@x.vn', name: 'Bình', minutes: 70 },
	]);

	const zoom = [
		'Meeting ID,Topic,Start Time,End Time,User Email,Duration (Minutes),Participants',
		'123,Giao ban,01/02/2026,01/02/2026,host@x.vn,90,2',
		'',
		'Name (Original Name),User Email,Join Time,Leave Time,Duration (Minutes),Guest',
		'"Trần, C",c@x.vn,x,y,50,No',
	].join('\n');
	assert.deepEqual(await parseLog(Buffer.from(zoom), 'zoom.csv'), [
		{ email: 'c@x.vn', name: 'Trần, C', minutes: 50 },
	]);
});
