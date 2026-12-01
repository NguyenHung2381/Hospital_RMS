/**
 * seminarTestQrService.js — QR chung của 1 đề kiểm tra hội nghị (migration 2027-01-13).
 *
 * Ban tổ chức chiếu QR mang link /hoi-nghi/kiem-tra/<seminar_tests.qr_token> lên màn hình.
 * Người dự quét → chọn Nội viện / Ngoại viện → nhập thông tin (xem enter()):
 *   - nội viện: họ tên + mã nhân viên ⇒ dòng của nhân viên đó trong danh sách;
 *   - ngoại viện: họ tên ⇒ trùng (bỏ dấu / hoa thường) người ngoại viện trong danh sách → hiện
 *     danh sách để xác nhận "là tôi" (kèm đơn vị) hoặc làm với tư cách khách;
 *   - không có trong danh sách → thêm người tham dự mới (joined_via_test = "chưa đăng ký" /
 *     khách, có mã vé như người tự đăng ký ⇒ muốn cấp CME phải được điểm danh và được ban tổ
 *     chức duyệt — guest_approved_at, xem CME_ELIGIBLE_SQL).
 * Xong được 1 mã lượt MỚI (seminar_test_qr_sessions.code, mỗi lần vào thay mã cũ) — trình duyệt giữ mã để làm tiếp
 * bài; KHÔNG trả vé cá nhân của người khớp tên (vé là QR điểm danh + xem CME).
 *
 * Không cần điểm danh mới làm được bài (người đang ngồi ở hội trường quét QR trên màn hình),
 * nhưng điểm danh vẫn là điều kiện cấp CME. Bài nộp kiểu này ghi via = 'qr'; chỉ tính điều
 * kiện CME khi đề bật qr_counts_for_cme (CME_ELIGIBLE_SQL) — QR chung chỉ hỏi họ tên nên ai
 * biết tên người khác cũng làm thay được.
 */
const crypto = require('crypto');
const { getPool, sql } = require('../../config/db');
const { httpError } = require('../../utils/httpError');
const { testState } = require('../../utils/seminarSchedule');
const { norm } = require('../../utils/vietnameseText');
const { add } = require('./seminarParticipantService');
const pub = require('./seminarPublicService');

const QR_OPTS = { via: 'qr', requireCheckIn: false };

// Đề theo qr_token (kèm hội nghị). Đề trống câu hỏi coi như không có.
const loadQrTest = async (token) => {
	const pool = await getPool();
	const row = (
		await pool.request().input('token', sql.VarChar(32), token).query(`
      SELECT t.id AS test_id, t.seminar_id, ${pub.SEMINAR_PUBLIC_COLS}
      FROM seminar_tests t JOIN seminars s ON s.id = t.seminar_id
      WHERE t.qr_token = @token AND t.test_questions IS NOT NULL`)
	).recordset[0];
	if (!row) throw httpError(404, 'Không tìm thấy bài kiểm tra — link không đúng.');
	return row;
};

// Dòng đề đã ghép (withHolder) để dùng testState / ticketTest. Chưa có người làm thì
// participant_id = null ⇒ không có bài làm.
const loadTestRow = async (seminar, testId, holder = {}) => {
	const [t] = await pub.loadParticipantTests(seminar.id, holder.participant_id ?? '', testId);
	if (!t) throw httpError(404, 'Không tìm thấy bài kiểm tra — link không đúng.');
	return pub.withHolder(t, {
		start_date: seminar.start_date,
		end_date: seminar.end_date,
		participant_id: holder.participant_id ?? null,
		ticket_code: holder.ticket_code ?? null,
		checked_in_at: holder.checked_in_at ?? null,
	});
};

const seminarInfo = (s) => ({
	title: s.title,
	location: s.location,
	start_date: s.start_date,
	end_date: s.end_date,
	start_time: s.start_time,
	end_time: s.end_time,
	date_text: s.date_text,
	grants_cme: s.grants_cme,
});

// Bài nộp qua QR chung có được tính điều kiện CME không (để trang làm bài báo trước)
const cmeCounted = (t) => !!(t.counts_for_cme && t.qr_counts_for_cme);

const assertQrOpen = (t) => {
	if (!t.qr_enabled) throw httpError(409, 'Ban tổ chức đã tắt làm bài qua mã QR chung của đề này.');
};

/** Trang nhập họ tên: thông tin đề + hội nghị (không có câu hỏi) */
const getQrTest = async (token) => {
	const seminar = await loadQrTest(token);
	const t = await loadTestRow(seminar, seminar.test_id);
	const now = Date.now();
	const v = pub.ticketTest(t, now, { requireCheckIn: false });
	return {
		seminar: seminarInfo(seminar),
		test: {
			title: v.title,
			enabled: !!t.qr_enabled,
			state: v.state,
			window: v.window,
			question_count: v.question_count,
			max_score: v.max_score,
			duration_minutes: v.duration_minutes,
			pass_score: v.pass_score,
			counts_for_cme: cmeCounted(t),
		},
	};
};

// Mã lượt của (đề, người). QR chung chỉ hỏi họ tên (+ mã NV): ai nhập trùng danh tính của người
// khác cũng tới được đây ⇒ KHÔNG trả lại mã lượt cũ (mở ra bài làm + kết quả của người kia).
// Mỗi lần vào cấp mã MỚI và thay mã cũ trong cùng 1 câu lệnh (ràng buộc (test_id,
// participant_id) giữ 1 dòng): thiết bị trước mất quyền ngay — người thật thấy bị "đá ra" thì
// biết có người dùng tên mình — còn người thật đổi máy vẫn vào lại làm tiếp được. Đã nộp bài
// thì enter() không cấp nữa, nên mã mới không thành đường xem điểm của người khác.
const sessionFor = async (testId, participantId) => {
	const pool = await getPool();
	const r = await pool
		.request()
		.input('code', sql.VarChar(32), crypto.randomBytes(16).toString('hex'))
		.input('tid', sql.VarChar(20), testId)
		.input('pid', sql.VarChar(24), participantId).query(`
      INSERT INTO seminar_test_qr_sessions (code, test_id, participant_id)
      VALUES (@code, @tid, @pid)
      ON CONFLICT (test_id, participant_id) DO UPDATE SET code = EXCLUDED.code
      RETURNING code`);
	return r.recordset[0]?.code;
};

const ALREADY_SUBMITTED =
	'Người này đã nộp bài kiểm tra qua mã QR chung. Cần xem lại kết quả, vui lòng liên hệ ban tổ chức.';

// Gợi ý đơn vị trong danh sách người trùng tên: chỉ chữ cái đầu mỗi từ + "•" (vd "Bệnh viện
// tỉnh" → "B•••• v•••• t••••") — đủ để người thật nhận ra mình, không đưa nguyên tên đơn vị /
// khoa của người đã đăng ký cho bất kỳ ai đoán được họ tên.
const maskHint = (s) => {
	const words = String(s ?? '')
		.trim()
		.split(/\s+/)
		.filter(Boolean);
	if (!words.length) return null;
	return words
		.map((w) => {
			const chars = [...w];
			return chars[0] + '•'.repeat(Math.min(chars.length - 1, 4));
		})
		.join(' ');
};

const GUEST_NOTE = 'Tự thêm khi làm bài kiểm tra qua mã QR chung';

// Dòng nội viện của nhân viên `u` trong danh sách: theo tài khoản; dòng BTC nhập Excel chưa
// gắn tài khoản thì theo mã NV, rồi theo họ tên (dòng nội viện chưa có mã NV).
const findInternal = (people, u) =>
	people.find((p) => p.user_id === u.id) ||
	people.find(
		(p) =>
			!p.user_id && p.staff_number != null && Number(p.staff_number) === Number(u.staff_number),
	) ||
	people.find(
		(p) =>
			!p.user_id &&
			p.staff_number == null &&
			p.source === 'internal' &&
			norm(p.full_name) === norm(u.full_name),
	);

// Người đã tự đăng ký và giữ vé QR cá nhân (mã 128-bit). QR chung chỉ hỏi họ tên (+ mã NV) —
// ai biết tên cũng nhập được ⇒ không cho kênh này gắn vào dòng của người có vé, kẻo bài nộp
// qua QR (via = 'qr') chiếm mất lượt làm bài duy nhất của họ trên vé. Dòng "tự thêm khi làm
// bài" (joined_via_test) cũng có mã vé nhưng chính là người dùng QR chung ⇒ không tính.
const holdsTicket = (p) => !!p.ticket_code && !p.joined_via_test;
const USE_YOUR_TICKET =
	'Bạn đã đăng ký và có mã QR riêng — vui lòng mở vé của mình để làm bài (mất vé thì quét lại QR đăng ký → "Xem lại mã QR đã đăng ký").';

const loadPeople = async (seminarId) => {
	const pool = await getPool();
	return (
		await pool.request().input('sid', sql.VarChar(20), seminarId).query(`
      SELECT id, user_id, staff_number, source, full_name, organization, department_raw, ticket_code,
             joined_via_test
      FROM seminar_participants WHERE seminar_id = @sid`)
	).recordset;
};

// Thêm người chưa có trong danh sách đăng ký. Có mã vé ⇒ là dòng "tự tạo": cấp CME phải
// điểm danh (SELF_CREATED_SQL). joined_via_test ⇒ màn quản lý hiện "Chưa đăng ký".
const addFromTest = (seminarId, person) =>
	add(
		seminarId,
		{
			...person,
			participation_type: 'attendee',
			ticket_code: crypto.randomBytes(16).toString('hex'),
			joined_via_test: true,
			notes: GUEST_NOTE,
		},
		null,
	);

/**
 * Nhập thông tin trên trang QR chung — tách nội viện / ngoại viện:
 *   - internal: họ tên + mã nhân viên (phải khớp hồ sơ nhân sự, như đăng ký công khai) ⇒ dòng
 *     của nhân viên đó trong danh sách; chưa có thì thêm từ hồ sơ (nội viện, "chưa đăng ký").
 *   - external: họ tên (+ đơn vị) ⇒ chỉ so với người NGOẠI VIỆN trong danh sách: trùng tên
 *     thì hỏi "là tôi"; không trùng ai mà tên trùng người nội viện ⇒ `internal_match` để trang
 *     gợi ý chọn Nội viện (vẫn làm khách được bằng as_guest); còn lại thêm khách ngoại viện.
 *   - người đã đăng ký có vé QR riêng (holdsTicket) không làm qua QR chung: nội viện ⇒ 409;
 *     ngoại viện không hiện trong `choices`, chỉ trùng tên họ ⇒ `ticket_holder` để trang nhắc
 *     mở vé (người khác trùng tên vẫn làm khách được bằng as_guest).
 * Kết quả kèm `registered`: lượt làm bài khớp người đã có trong danh sách đăng ký hay không.
 * `choices[].organization` là gợi ý đơn vị đã che (maskHint), không có khoa.
 * Người đó đã nộp bài qua QR chung ⇒ 409 (không cấp mã lượt — không xem được điểm của họ).
 * @param {string} token qr_token của đề
 * @param {{ source?: 'internal'|'external', full_name: string, staff_number?: string|number,
 *   organization?: string, participant_id?: string, as_guest?: boolean }} data
 * @returns {Promise<{ attempt_code: string, registered: boolean }
 *   | { choices: { id: string, full_name: string, organization: string|null, guest: boolean }[] }
 *   | { internal_match: true } | { ticket_holder: true }>}
 */
const enter = async (token, data) => {
	const seminar = await loadQrTest(token);
	const t = await loadTestRow(seminar, seminar.test_id);
	assertQrOpen(t);
	const state = testState(t, Date.now());
	if (state === 'off') throw httpError(409, `Bài "${t.title}" chưa mở hoặc đã đóng.`);
	if (state === 'closed') throw httpError(409, 'Đã hết thời gian nhận bài kiểm tra.');

	const fullName = String(data.full_name ?? '')
		.trim()
		.replace(/\s+/g, ' ');
	const key = norm(fullName);
	if (!key) throw httpError(400, 'Vui lòng nhập họ tên.');
	const done = async (p) => {
		const mine = await loadTestRow(seminar, t.id, { participant_id: p.id });
		if (mine.test_submitted_at) throw httpError(409, ALREADY_SUBMITTED);
		return { attempt_code: await sessionFor(t.id, p.id), registered: !p.joined_via_test };
	};

	if (data.source === 'internal') {
		const staffNumber = String(data.staff_number ?? '').trim();
		if (!/^\d{1,9}$/.test(staffNumber))
			throw httpError(400, 'Vui lòng nhập mã nhân viên (chỉ gồm số).');
		const u = await pub.findStaff(fullName, staffNumber);
		const mine = findInternal(await loadPeople(seminar.id), u);
		if (mine && holdsTicket(mine)) throw httpError(409, USE_YOUR_TICKET);
		if (mine) return done(mine);
		try {
			return done(
				await addFromTest(seminar.id, {
					user_id: u.id,
					staff_number: u.staff_number,
					title_prefix: u.title_prefix,
					full_name: u.full_name.trim(),
					dob: u.date_of_birth,
					gender: u.gender,
					organization: pub.HOSPITAL,
					department_raw: u.department_name,
					qualification_raw: u.qualification,
					phone: u.phone_number,
					email: pub.realEmail(u.email),
					source: 'internal',
				}),
			);
		} catch (err) {
			// 2 lần bấm song song: lần sau vướng ràng buộc 1 tài khoản / hội nghị → dùng dòng vừa thêm
			const again = err.statusCode === 409 && findInternal(await loadPeople(seminar.id), u);
			if (again && holdsTicket(again)) throw httpError(409, USE_YOUR_TICKET);
			if (again) return done(again);
			throw err;
		}
	}

	const people = await loadPeople(seminar.id);
	const sameName = people.filter((p) => norm(p.full_name) === key);
	const external = sameName.filter((p) => p.source !== 'internal');
	// Người ngoại viện có vé riêng không bao giờ hiện để chọn "là tôi"
	const matches = external.filter((p) => !holdsTicket(p));

	if (data.participant_id) {
		// Chỉ được chọn trong số người ngoại viện trùng đúng họ tên vừa nhập
		const picked = matches.find((p) => p.id === data.participant_id);
		if (!picked) throw httpError(409, 'Lựa chọn không còn hợp lệ — vui lòng nhập lại họ tên.');
		return done(picked);
	}
	if (!data.as_guest) {
		if (matches.length)
			return {
				choices: matches.map((p) => ({
					id: p.id,
					full_name: p.full_name,
					organization: maskHint(p.organization),
					guest: !!p.joined_via_test,
				})),
			};
		// Trùng tên người ngoại viện đã có vé: báo dùng vé (vẫn làm khách được bằng as_guest)
		if (external.length) return { ticket_holder: true };
		if (sameName.length) return { internal_match: true };
	}
	return done(
		await addFromTest(seminar.id, {
			full_name: fullName,
			organization: String(data.organization ?? '').trim() || null,
			source: 'external',
		}),
	);
};

// Lượt làm bài theo mã lượt: người làm + hội nghị + dòng đề đã ghép
const loadAttempt = async (code) => {
	const pool = await getPool();
	const row = (
		await pool.request().input('code', sql.VarChar(32), code).query(`
      SELECT q.test_id, p.id AS participant_id, p.ticket_code, p.checked_in_at, p.title_prefix,
             p.full_name, p.organization, p.source, p.joined_via_test, p.guest_approved_at,
             ${pub.SEMINAR_PUBLIC_COLS}
      FROM seminar_test_qr_sessions q
      JOIN seminar_participants p ON p.id = q.participant_id
      JOIN seminars s ON s.id = p.seminar_id
      WHERE q.code = @code`)
	).recordset[0];
	if (!row) throw httpError(404, 'Lượt làm bài không tồn tại — vui lòng quét lại mã QR.');
	const t = await loadTestRow(row, row.test_id, row);
	return { row, t };
};

const getAttempt = async (code) => {
	const { row, t } = await loadAttempt(code);
	return {
		title_prefix: row.title_prefix,
		full_name: row.full_name,
		organization: row.organization,
		source: row.source,
		// Khớp người đã có trong danh sách đăng ký (false = hệ thống tự thêm khi vào làm bài)
		registered: !row.joined_via_test,
		checked_in: !!row.checked_in_at,
		// Khách (tự thêm) đã được ban tổ chức duyệt — chưa duyệt thì chưa được cấp CME
		approved: !row.joined_via_test || !!row.guest_approved_at,
		seminar: seminarInfo(row),
		qr_enabled: !!t.qr_enabled,
		counts_for_cme: cmeCounted(t),
		test: pub.ticketTest(t, Date.now(), { requireCheckIn: false }),
	};
};

// Mã lượt cấp trước khi có chặn người có vé (hoặc người đó đăng ký sau khi đã vào QR chung)
// vẫn không được bắt đầu tính giờ / nộp bài thay vé
const assertNoTicket = (row) => {
	if (holdsTicket(row)) throw httpError(409, USE_YOUR_TICKET);
};

const startAttempt = async (code) => {
	const { row, t } = await loadAttempt(code);
	assertNoTicket(row);
	assertQrOpen(t);
	await pub.beginAttempt(t, QR_OPTS);
	return getAttempt(code);
};

const submitAttempt = async (code, answers) => {
	const { row, t } = await loadAttempt(code);
	assertNoTicket(row);
	assertQrOpen(t);
	return pub.finishAttempt(t, answers, QR_OPTS);
};

module.exports = {
	getQrTest,
	enter,
	getAttempt,
	startAttempt,
	submitAttempt,
	maskHint,
	GUEST_NOTE,
	ALREADY_SUBMITTED,
};
