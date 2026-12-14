/**
 * seminarTestQrService.js — QR chung của 1 đề kiểm tra hội nghị (migration 2027-01-13).
 *
 * Ban tổ chức chiếu QR mang link /hoi-nghi/kiem-tra/<seminar_tests.qr_token> lên màn hình.
 * Người dự quét → chọn Nội viện / Ngoại viện → nhập thông tin (xem enter()):
 *   - nội viện: họ tên + mã nhân viên ⇒ dòng của nhân viên đó trong danh sách;
 *   - ngoại viện: họ tên ⇒ trùng (bỏ dấu / hoa thường) người ngoại viện trong danh sách → hiện
 *     danh sách để xác nhận "là tôi" (kèm đơn vị) hoặc làm với tư cách khách;
 *   - không có trong danh sách → KHÔNG làm được bài: trả `not_registered`, trang chỉ sang link
 *     đăng ký hội nghị (seminars.public_token). Đăng ký xong người đó có vé QR riêng và làm bài
 *     trên vé. Dòng "tự thêm khi làm bài" (joined_via_test) tạo trước quy định này vẫn vào được.
 * Xong được 1 mã lượt MỚI (seminar_test_qr_sessions.code, mỗi lần vào thay mã cũ) — trình duyệt giữ mã để làm tiếp
 * bài; KHÔNG trả vé cá nhân của người khớp tên (vé là QR điểm danh + xem CME).
 *
 * Hai công tắc của đề (migration 2027-03-14), mặc định tắt:
 *   - qr_allow_ticket_holders: người đã tự đăng ký (có vé QR riêng) cũng vào bằng họ tên như
 *     người BTC nhập danh sách; tắt thì họ được nhắc mở vé (holdsTicket / ticketBlocked);
 *   - qr_require_check_in: chỉ người đã được điểm danh mới vào / bắt đầu / nộp bài; tắt thì
 *     đã đăng ký là làm được (người đang ngồi ở hội trường quét QR trên màn hình).
 * Điểm danh dù sao vẫn là điều kiện cấp CME. Bài nộp kiểu này ghi via = 'qr'; chỉ tính điều
 * kiện CME khi đề bật qr_counts_for_cme (CME_ELIGIBLE_SQL) — QR chung chỉ hỏi họ tên nên ai
 * biết tên người khác cũng làm thay được.
 */
const crypto = require('crypto');
const { getPool, sql } = require('../../config/db');
const { httpError } = require('../../utils/httpError');
const { testState } = require('../../utils/seminarSchedule');
const { norm } = require('../../utils/vietnameseText');
const pub = require('./seminarPublicService');

// Cách làm bài qua QR chung của đề `t` (dòng đề có qr_require_check_in)
const qrOpts = (t) => ({ via: 'qr', requireCheckIn: !!t.qr_require_check_in });

// Đề theo qr_token (kèm hội nghị). Đề trống câu hỏi coi như không có.
const loadQrTest = async (token) => {
	const pool = await getPool();
	const row = (
		await pool.request().input('token', sql.VarChar(32), token).query(`
      SELECT t.id AS test_id, t.seminar_id, ${pub.SEMINAR_PUBLIC_COLS}, s.public_token,
             ${pub.REG_OPEN_SQL} AS registration_open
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
		// Trang nhập tên báo trước điều kiện vào làm bài
		require_check_in: !!t.qr_require_check_in,
		seminar: seminarInfo(seminar),
		// Token trang đăng ký (/hoi-nghi/<token>) — chưa đăng ký thì phải đăng ký trước khi làm bài.
		// null khi hội nghị không nhận đăng ký nữa (đã qua / không do viện tổ chức).
		register_token: (seminar.registration_open && seminar.public_token) || null,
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
	'Người này đã nộp bài kiểm tra này. Cần xem lại kết quả, vui lòng liên hệ ban tổ chức.';
const NOT_CHECKED_IN =
	'Bạn chưa được điểm danh — vui lòng gặp ban tổ chức để điểm danh rồi quét lại mã QR làm bài.';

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
// ai biết tên cũng nhập được ⇒ mặc định không cho kênh này gắn vào dòng của người có vé. Đề
// bật qr_allow_ticket_holders thì BTC chấp nhận rủi ro đó (bài nộp qua QR trên vé vẫn được
// làm lại — ghi đè dòng via = 'qr'). Dòng "tự thêm khi làm bài" (joined_via_test) cũng có mã
// vé nhưng chính là người dùng QR chung ⇒ không tính.
const holdsTicket = (p) => !!p.ticket_code && !p.joined_via_test;
const ticketBlocked = (t, p) => holdsTicket(p) && !t.qr_allow_ticket_holders;
const USE_YOUR_TICKET =
	'Bạn đã đăng ký và có mã QR riêng — vui lòng mở vé của mình để làm bài (mất vé thì quét lại QR đăng ký → "Xem lại mã QR đã đăng ký").';

const loadPeople = async (seminarId) => {
	const pool = await getPool();
	return (
		await pool.request().input('sid', sql.VarChar(20), seminarId).query(`
      SELECT id, user_id, staff_number, source, full_name, organization, department_raw, ticket_code,
             checked_in_at, joined_via_test
      FROM seminar_participants WHERE seminar_id = @sid`)
	).recordset;
};

// Chưa có trong danh sách đăng ký ⇒ phải đăng ký hội nghị trước (không tự thêm khách nữa)
const NOT_REGISTERED = /** @type {{ not_registered: true }} */ ({ not_registered: true });

/**
 * Nhập thông tin trên trang QR chung — tách nội viện / ngoại viện:
 *   - internal: họ tên + mã nhân viên (phải khớp hồ sơ nhân sự, như đăng ký công khai) ⇒ dòng
 *     của nhân viên đó trong danh sách; chưa có ⇒ `not_registered`.
 *   - external: họ tên ⇒ chỉ so với người NGOẠI VIỆN trong danh sách: trùng tên thì hỏi
 *     "là tôi"; không trùng ai mà tên trùng người nội viện ⇒ `internal_match` để trang gợi ý
 *     chọn Nội viện; "không phải tôi" (as_guest) hoặc không trùng ai ⇒ `not_registered`.
 *   - người đã đăng ký có vé QR riêng (holdsTicket) không làm qua QR chung, trừ khi đề bật
 *     qr_allow_ticket_holders: nội viện ⇒ 409; ngoại viện không hiện trong `choices`, chỉ trùng
 *     tên họ ⇒ `ticket_holder` để trang nhắc mở vé.
 *   - đề bật qr_require_check_in: người khớp mà chưa điểm danh ⇒ 409 NOT_CHECKED_IN.
 * Kết quả kèm `registered`: lượt làm bài khớp người đã có trong danh sách đăng ký hay không.
 * `choices[].organization` là gợi ý đơn vị đã che (maskHint), không có khoa.
 * Người đó đã nộp bài qua QR chung ⇒ 409 (không cấp mã lượt — không xem được điểm của họ).
 * @param {string} token qr_token của đề
 * @param {{ source?: 'internal'|'external', full_name: string, staff_number?: string|number,
 *   organization?: string, participant_id?: string, as_guest?: boolean }} data
 * @returns {Promise<{ attempt_code: string, registered: boolean }
 *   | { choices: { id: string, full_name: string, organization: string|null, guest: boolean }[] }
 *   | { internal_match: true } | { ticket_holder: true } | { not_registered: true }>}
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
		if (t.qr_require_check_in && !p.checked_in_at) throw httpError(409, NOT_CHECKED_IN);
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
		if (mine && ticketBlocked(t, mine)) throw httpError(409, USE_YOUR_TICKET);
		return mine ? done(mine) : NOT_REGISTERED;
	}

	const people = await loadPeople(seminar.id);
	const sameName = people.filter((p) => norm(p.full_name) === key);
	const external = sameName.filter((p) => p.source !== 'internal');
	// Người ngoại viện có vé riêng không hiện để chọn "là tôi" (trừ khi đề cho người có vé vào)
	const matches = external.filter((p) => !ticketBlocked(t, p));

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
		// Trùng tên người ngoại viện đã có vé: báo dùng vé ("không phải tôi" ⇒ phải đăng ký)
		if (external.length) return { ticket_holder: true };
		if (sameName.length) return { internal_match: true };
	}
	return NOT_REGISTERED;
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
		require_check_in: !!t.qr_require_check_in,
		test: pub.ticketTest(t, Date.now(), qrOpts(t)),
	};
};

// Mã lượt cấp trước khi có chặn người có vé (hoặc người đó đăng ký sau khi đã vào QR chung,
// hoặc BTC vừa tắt qr_allow_ticket_holders) không được bắt đầu tính giờ / nộp bài thay vé
const assertNoTicket = (t, row) => {
	if (ticketBlocked(t, row)) throw httpError(409, USE_YOUR_TICKET);
};
// Mã lượt cấp trước khi BTC bật qr_require_check_in. Báo bằng lời của QR chung — lời của
// beginAttempt / finishAttempt nói "đưa mã QR" (vé), người BTC nhập danh sách không có vé.
const assertCheckedIn = (t) => {
	if (t.qr_require_check_in && !t.checked_in_at) throw httpError(409, NOT_CHECKED_IN);
};

const startAttempt = async (code) => {
	const { row, t } = await loadAttempt(code);
	assertNoTicket(t, row);
	assertQrOpen(t);
	assertCheckedIn(t);
	await pub.beginAttempt(t, qrOpts(t));
	return getAttempt(code);
};

const submitAttempt = async (code, answers) => {
	const { row, t } = await loadAttempt(code);
	assertNoTicket(t, row);
	assertQrOpen(t);
	assertCheckedIn(t);
	return pub.finishAttempt(t, answers, qrOpts(t));
};

module.exports = {
	getQrTest,
	enter,
	getAttempt,
	startAttempt,
	submitAttempt,
	maskHint,
	ALREADY_SUBMITTED,
};
